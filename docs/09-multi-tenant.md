# 09 — Multi-tenant : comment l'isolation fonctionne

> Chaque organisation cliente est un **tenant**. Une donnée d'un tenant ne doit jamais
> être visible d'un autre. Ce document explique par quel mécanisme, où il s'applique,
> où il ne s'applique pas, et ce qu'il faut faire en écrivant un nouveau module.

## 1. Le modèle : une base, une colonne

Trois stratégies classiques existent — une base par client, un schéma par client, ou une
colonne discriminante. On a retenu la troisième : **une seule base, une colonne
`organizationId`**.

| | Pourquoi ce choix |
|---|---|
| Coût | Le free tier Supabase, c'est une base. Une base par client est hors budget. |
| Migrations | Une migration à appliquer, pas N. |
| Requêtes transverses | Les stats produit restent un simple `GROUP BY`. |
| Risque | Une erreur de filtre expose les données d'autrui — d'où tout ce qui suit. |

Le tenant lui-même vit dans `identity.organizations`. Toutes les autres tables le
référencent par un **UUID opaque**, sans clé étrangère traversant le contexte Identity
(voir `08-identity-module.md` §1).

## 2. D'où vient le `organizationId`

De nulle part d'autre que du **token d'accès vérifié**.

```
POST /auth/login  →  JWT signé contenant { sub, org, role, email }
                         │
     Authorization: Bearer <token>
                         │
                   JwtAuthGuard vérifie la signature
                         │
                   claims.org  →  le tenant de l'appelant
```

Le client ne choisit jamais son tenant : il n'y a **aucun paramètre** pour le désigner —
ni header, ni query, ni corps de requête. Un header `x-organization-id` a existé comme
bouchon avant l'authentification ; il a été supprimé, et il ne doit pas revenir.

Il n'apparaît d'ailleurs plus dans les contrôleurs de lecture : le filtre est appliqué
plus bas, dans la couche Prisma (§3). Seules les **créations** le nomment encore, parce
que l'agrégat lui-même porte la colonne :

```ts
@Post()
@RequirePermissions(Permission.WORKSITE_MANAGE)
async create(@CurrentUser('organizationId') organizationId: string, @Body() dto: CreateWorksiteDto) { … }
```

## 3. Une seule couche : le filtre automatique

Le cloisonnement est appliqué **au niveau Prisma**, par une extension de client. Les
handlers n'en portent aucune trace : ils ne reçoivent pas d'`organizationId`, ne le
comparent pas, ne le passent pas aux repositories.

```ts
async execute(query: GetWorksiteByIdQuery): Promise<Worksite> {
  const worksite = await this.repository.findById(query.id);
  if (!worksite) {
    throw new ResourceNotFoundException('Worksite', query.id);
  }
  return worksite;
}
```

Un chantier d'un autre tenant n'est pas *rejeté* : il n'est **pas trouvé**. Le 404 tombe
de lui-même.

> **404, jamais 403.** Un `403` sur une ressource d'un autre tenant confirmerait que
> l'id existe — donc qu'un concurrent est client. L'absence est la seule réponse qui
> n'apprend rien. Ici c'est gratuit : la ligne est réellement invisible.

**Une responsabilité, un endroit.** Une version antérieure doublait le filtre d'une
comparaison explicite dans chaque handler (`worksite.organizationId !== …`). Elle ne se
déclenchait jamais — l'extension avait déjà écarté la ligne — mais imposait de faire
transiter le tenant du contrôleur jusqu'au handler, soit une trentaine de références
pour un seul module. Supprimée : les handlers ne portent plus que des règles métier.

**Ce qui subsiste en écriture.** Un `Worksite` *porte* un `organizationId` : c'est une
donnée de l'agrégat, pas un filtre. La création le nomme donc encore
(`@CurrentUser('organizationId')` → `CreateWorksiteCommand`). L'extension l'écrase avec
la valeur du token de toute façon, si bien qu'une valeur erronée ne peut pas planter une
ligne dans une autre organisation.

**Le prix à payer, dit franchement.** Si quelqu'un injecte `PrismaService` au lieu de
`TENANT_PRISMA` dans un futur repository, plus rien en aval ne rattrape l'erreur. C'est
le rôle du nom du jeton d'injection, de la relecture, et de la check-list du §8.

## 4. La mécanique

`AsyncLocalStorage` (module natif Node, **aucune dépendance ajoutée**) porte le tenant
sur toute la durée de la requête :

```
TenantContextMiddleware   ouvre un contexte vide      ← avant les guards
   └── JwtAuthGuard       y publie claims.org         ← après vérification du token
        └── extension     lit le contexte, injecte    ← à chaque requête Prisma
```

Middleware et non interceptor : un interceptor tourne **après** les guards, le contexte
n'existerait pas encore quand le guard veut le remplir.

Les repositories consomment le client filtré :

```ts
constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}
```

Un jeton d'injection distinct de `PrismaService`, volontairement : lire
`@Inject(TENANT_PRISMA)` dit que les requêtes en dessous sont cloisonnées. Prendre
`PrismaService` à la place devient un choix visible en relecture. Les deux partagent le
**même pool de connexions** — `$extends` superpose un comportement, il n'ouvre pas une
seconde connexion, ce qui compte derrière un pooler free tier.

### Fichiers

| Rôle | Fichier |
|---|---|
| Contexte de requête | `app/shared/tenant/tenant-context.ts` |
| Ouverture du contexte | `app/shared/tenant/tenant-context.middleware.ts` |
| Extension | `app/shared/prisma/tenant.extension.ts` |
| Client + jeton | `app/shared/prisma/tenant-prisma.client.ts` |
| Interrupteur | `config/multi-tenant.config.ts` |

## 5. Activer / désactiver

Deux granularités, pour deux besoins différents.

### Dans le code — `disable()` / `enable()`

L'équivalent direct du `$em->getFilters()->disable('tenant')` de Doctrine, pour un
besoin ponctuel :

```ts
tenantContext.disable();
const toutesOrganisations = await prisma.worksite.findMany();
tenantContext.enable();
```

Pour la lecture transverse assumée : tâches de maintenance, outillage support,
statistiques produit.

**Portée : la requête en cours, et elle seule.** Le store étant créé par requête, un
`enable()` oublié — ou une exception entre les deux — laisse la suite de *cette*
requête non filtrée, sans jamais pouvoir affecter une autre. C'est ce qui rend la
paire impérative acceptable ici.

`isEnabled()` dit où on en est, si un code de bibliothèque doit s'en assurer.

Variante sûre quand le bloc peut lever :

```ts
const tout = await tenantContext.runUnscoped(() => prisma.worksite.findMany());
```

> Attention si tu réimplémentes ce genre de garde ailleurs : restaurer l'état dans un
> `finally` **ne marche pas** avec un callback asynchrone — le `finally` se déclenche
> au retour de la promesse, pas à sa résolution, et remet le filtre en plein vol.
> `runUnscoped` exécute donc le callback dans un store enfant, ce qui couvre toute la
> continuation asynchrone. Un test le vérifie.

### Pour tout le processus — `MULTI_TENANT_ENABLED=false`

Un cran au-dessus : un script de migration lancé en CLI, où il n'y a de toute façon
aucune requête HTTP ni aucun tenant. Actif par défaut — couper l'isolation doit être un
acte volontaire, jamais la conséquence d'une variable d'environnement absente.

Dans une API qui tourne, préfère toujours `disable()`/`enable()` : la fenêtre non
filtrée reste bornée à une requête au lieu de valoir pour tout le serveur.

## 6. Les limites, assumées

### Fail-open sans token

Pas d'appelant authentifié = pas de filtre. C'est ce qui fait fonctionner le login sans
second client Prisma : `findByEmail` s'exécute avant qu'aucun tenant ne soit connu.

La contrepartie : une route marquée `@Public()` **par erreur** lirait à travers les
tenants. Ce cas est journalisé en `WARN` (une fois par modèle + opération) plutôt que
passé sous silence :

```
[TenantExtension] Worksite.findMany ran with no tenant in context —
returning rows across every organization.
```

En fonctionnement normal on n'en voit que trois, toutes légitimes : `User.findUnique` et
`User.upsert` (login), `User.create` (register). **Toute autre occurrence est un bug.**
Basculer ce warning en exception est un changement d'une ligne, si la politique évolue.

### Relations imbriquées

Prisma interdit de muter `include` / `select` (ça changerait le type de retour), donc
les relations chargées par ce biais ne sont pas filtrées par l'extension. Sans danger
dans ce schéma : **tout chemin imbriqué descend d'une racine filtrée en suivant une clé
étrangère**. À revérifier si une relation venait un jour à traverser les tenants.

### Le cas `Timesheet`

Cette table n'a **pas** de colonne `organizationId` : c'est une décision de schéma, elle
dépend de `worksite`. L'extension ne la filtre donc pas. Un accès qui part d'un chantier
déjà filtré reste sûr.

En revanche, une requête **racine** sur cette table doit porter son filtre à la main. Exemple :
« tous les pointages en retard, tous chantiers confondus », pour le gérant :

```ts
prisma.timesheet.findMany({
  where: { present: false, worksite: { organizationId } },
})
```

`Expense` a suivi ce chemin avec le lot Dépenses. La migration `20261215090000_expenses_recorded`
ajoute `organization_id` : elle la remplit depuis le chantier, puis la rend `NOT NULL`. La table
entre ainsi dans le filtre automatique. Une dépense d'une autre entreprise est introuvable :
son id répond le même 404 qu'un id inconnu (`expenses-http.int.spec.ts`).

### Un compte désactivé : ce qui tient, ce qui reste

Chaque requête authentifiée relit l'état du compte (`JwtAuthGuard` → `ACCESS_GRANTS.standingOf`) :
un compte désactivé reçoit 401 à sa requête suivante, sur toute route qui n'est pas
`@Public()`. Cette lecture passe par un cache de 30 secondes, vidé par `changed()` à chaque
changement d'activation, d'accès ou de profil fait par l'API. Deux délais restent :

- **Le cache est propre à chaque instance.** Avec une seule instance de l'API, la coupure est
  immédiate. Avec plusieurs, `changed()` ne vide que celle qui a fait le changement : les
  autres suivent dans les 30 secondes. Le jour où il y aura plusieurs instances, l'invalidation
  devra voyager entre elles. Un changement fait hors de l'API (script, migration) suit le même
  délai.
- **Un lien signé reste valable jusqu'à son expiration.** Un fichier se lit par une URL signée
  qui vit quelques minutes (`GET /files/raw`, public par construction). Un lien obtenu avant la
  désactivation fonctionne jusqu'à sa fin ; on ne peut plus en obtenir de nouveau.
- **Seules les images sont nettoyées.** Une photo JPEG, PNG ou WebP perd à l'envoi ce que
  l'appareil y ajoute (EXIF dont la position, XMP, commentaires, vignettes). Les PDF, XLSX et
  CSV sont gardés tels quels : leurs métadonnées (auteur, logiciel) restent dans le fichier.

### Toujours un administrateur

« Administrateur » veut dire : un compte actif, qui a défini son mot de passe, et qui tient le
profil administrateur. Le rôle n'est plus consulté pour cela ; un administrateur invité qui n'a
pas encore accepté ne compte pas. Toute écriture qui peut en retirer un — désactiver, supprimer, changer
un rôle, changer les accès de quelqu'un — passe par `AccessSync.keepingAnAdministrator` : une
transaction qui prend un verrou consultatif propre à l'entreprise
(`pg_advisory_xact_lock(hashtext('administrators:' || organization_id))`), compte les
administrateurs actifs avant et après l'écriture, et annule tout si l'entreprise en avait et n'en
a plus. Deux écritures concurrentes passent donc l'une après l'autre, et la seconde compte ce
que la première a laissé.

Seul un administrateur gère un administrateur — le désactive, le réactive, le supprime, change
son rôle ou ses accès, relance ou annule son invitation — ou en fait un, par le rôle ou par le
profil, invitation comprise (`AccessSync.assertMayManage`). Personne d'autre qu'un administrateur
ne modifie un profil qu'il tient lui-même.

Ce qu'une personne fait sur son propre compte — se connecter, changer son mot de passe ou sa
langue — et le lien vers une fiche ouvrier qu'on efface s'écrivent colonne par colonne
(`UserRepositoryPort.update`) : ces écritures ne touchent jamais l'activation ni le rôle, et ne
peuvent donc pas remettre ce qu'un administrateur vient de changer.

### Les personnes, hors tenant

Depuis la 2a, une **personne** (`identity.people`) porte ce qui est à elle quelle que soit
l'entreprise : son e-mail, son mot de passe, son nom et sa langue. Un **compte**
(`identity.app_users`) est cette personne dans une entreprise : rôle, nature (salarié ou
intervenant), activation, accès. Aujourd'hui, chaque personne a exactement un compte. La 2b
permettra d'en avoir plusieurs.

`people` n'a pas d'`organizationId` : le filtre du tenant ne s'y applique pas. D'où trois règles :

- **Aucun module métier ne lit `people`.** Un nom passe par l'annuaire des comptes d'identity
  (`ACCOUNT_DIRECTORY`). Celui-ci part toujours d'un compte de l'entreprise de l'appelant, et ne
  rend de la personne que ce que ce compte justifie : un nom.
- **Une entreprise ne modifie pas une personne qu'une autre entreprise a aussi.** Le PATCH d'un
  compte par un administrateur ne change que le compte. Il renomme la personne seulement si
  elle n'a aucun autre compte, et sinon il répond 409. À l'invitation d'une personne qui existe
  déjà (2b), le nom saisi ne remplace pas le sien. L'e-mail et le mot de passe ne s'écrivent que
  par la personne elle-même.
- **Ce qui vaut pour la personne vaut pour tous ses comptes.** Un changement de mot de passe
  révoque les sessions de tous ses comptes. Une désactivation ne révoque que celles du compte
  concerné. Supprimer un compte supprime la personne seulement si c'était son dernier compte.

L'e-mail est unique sans tenir compte de la casse : la colonne est en `citext`, et l'adresse est
mise en minuscules à l'écriture.

### Ce que montre un droit : le bordereau et ses exceptions

À l'intérieur d'une entreprise, le filtre ne suffit plus : c'est la permission qui décide de ce
qu'un appel montre. Les articles du bordereau (numéro, libellé, unité, quantités) sont réservés
à `contract:read`. La vue linéaire exige en plus `worksite:read`. Un intervenant extérieur ne
détient ni l'un ni l'autre, et il ne lit pas le bordereau. Les prix et les montants restent en
plus derrière `budget:read`, même quand ils sont calculés.

**Exception : les attachements** (`measurement:read`). Un attachement montre le numéro, le
libellé et l'unité des articles qu'il retient, et seulement ceux-là. Il ne donne ni le reste du
bordereau, ni un prix, ni un montant. Le maître d'œuvre en a besoin pour viser, et ces lignes
reprennent le marché qu'il a lui-même. Avec `measurement:read` seul,
`GET /worksites/:id/contract-items` répond 403, tandis que `GET /measurement-statements/:id`
répond avec ses lignes (`measurement.controller.spec.ts`).

Viser un attachement (`measurement:sign`), c'est l'accepter au nom du client. Un salarié de
l'entreprise ne vise donc jamais, quel que soit son profil (403). Le visa hors ligne, c'est-à-dire
une signature donnée sur papier, est enregistré par un administrateur, avec le nom du signataire
et le motif. Il est journalisé, et il ne s'affiche jamais comme le visa du maître d'œuvre lui-même.

**Les dépenses.** `expense:read` montre toutes les dépenses du chantier, y compris les annulées,
avec leur motif. `expense:record` seul ne montre que les siennes (`GET …/expenses/mine`). Le
justificatif se lit avec `expense:read`, ou par la personne qui l'a envoyé. Pour tout autre
compte, il n'existe pas (404), car il porte un montant.

Sur le téléphone, **aucune donnée LUE de montant n'est gardée ; une saisie en attente, oui.** La
saisie en attente reste dans la file d'envoi. C'est la dépense que la personne vient d'entrer
elle-même. Elle disparaît à l'envoi, au bout de 7 jours au plus, ou avec le compte. « Mes
dépenses » se lit en ligne seulement.

## 7. Ce que ça ne fait pas

- **Le périmètre intra-tenant.** « L'ouvrier ne voit que ses propres pointages » n'est
  pas du multi-tenant : c'est une règle métier, à écrire dans le query handler. Une
  permission donne le verbe, le tenant donne l'organisation ; **ni l'un ni l'autre ne
  donne le périmètre**.
- **Le SQL brut.** `$queryRaw` et `$executeRaw` passent à côté de l'extension : chacun porte
  l'entreprise lui-même (le compteur des numéros de commande, le verrou des administrateurs).
  En ajouter un impose d'écrire le `WHERE` soi-même.
  Les seules exceptions voulues sont celles de la personne, qui est hors tenant (§ « Les
  personnes, hors tenant »). Elles se trouvent dans `IdentityPrismaService` et ne rendent que
  des identifiants : le verrou de la ligne `people`, les comptes d'une personne
  (`allAccountIdsOf`), la personne d'un compte (`personIdOfAccount`) et la personne d'une
  adresse (`personIdByEmail`). `accountChoicesOf` lit aussi hors tenant, pour la personne
  elle-même ; il rend le nom de l'entreprise et le rôle, et rien d'autre.
  « Mes appareils » lit et termine aussi hors tenant, pour la personne elle-même et sur
  ses seuls comptes (sous-requête « mêmes `person_id` » que le compte appelant) :
  `liveSessionsOfPerson` rend des champs choisis (l'identifiant de session, l'entreprise,
  les dates, et le user agent, qui ne sort de l'API que lu par la liste fermée de
  `deviceOf`), jamais l'empreinte du jeton ; `revokeSessionOfPerson` et
  `revokeOtherSessionsOfPerson` ne révoquent que des sessions de cette personne. La
  session d'une autre personne répond comme une session inconnue.
  `refresh_tokens` n'a pas d'`organization_id` : une session suit l'appareil d'une
  entreprise à l'autre, lors d'une bascule.
  Le compteur des codes d'invitation faux (#126), `identity.invitation_code_failures`,
  porte bien `organization_id` : sa clé est (entreprise, HMAC de l'adresse invitée),
  jamais l'adresse elle-même. Les essais d'une entreprise ne pèsent donc jamais sur
  l'invitation d'une autre. Son exception est d'un autre ordre : la table n'a aucune
  clé étrangère ni cascade vers le compte ou la personne, pour que supprimer un compte
  et réinviter son adresse ne remette rien à zéro. Le SQL brut qui la lit et l'écrit
  nomme l'entreprise.
  Toute autre requête brute nomme l'entreprise.
- **La défense en base.** Ce n'est pas du RLS Postgres : l'isolation est appliquée par
  l'application. Un accès direct à la base (psql, Studio) voit tout. Passer à RLS reste
  possible plus tard, au prix d'un rôle applicatif dédié et d'une transaction par
  requête.

## 8. Écrire un nouveau module

1. Le modèle Prisma porte `organizationId` + `@@index([organizationId])` → il est
   cloisonné automatiquement.
2. Le repository injecte `@Inject(TENANT_PRISMA)`, pas `PrismaService`.
3. Les lectures ne prennent **aucun** tenant : ni en paramètre de requête, ni depuis le
   token. Une création le prend via `@CurrentUser('organizationId')`, jamais autrement.
4. Les lectures par id se contentent de `if (!row) throw ResourceNotFound` : une ligne
   d'un autre tenant n'est pas trouvée, le `404` tombe tout seul.
5. `@Public()` uniquement si la route n'a vraiment besoin d'aucun appelant : elle
   tournera sans filtre.

Voir aussi `06-api-conventions-ddd-cqrs.md` §8 et la skill `create-cqrs-module`.

## 9. Vérifier que ça marche

Les tests unitaires du contexte (isolation entre requêtes concurrentes, `runUnscoped`,
dérivation depuis le schéma) sont dans
`app/shared/prisma/tenant.extension.spec.ts` :

```bash
pnpm --filter @chantia/api test
```

Le comportement d'injection a été vérifié en conditions réelles, en interrogeant le
client sans passer par les handlers — donc sans qu'aucun `organizationId` ne soit fourni
à la main :

| Scénario | Résultat |
|---|---|
| `findMany` en contexte tenant A | seulement les chantiers de A |
| `findUnique` sur l'id d'un chantier de B, en tant que A | `null` |
| `create` sans `organizationId` | estampillé tenant A |
| `create` visant explicitement B | forcé sur A |
| `updateMany({ where: {} })` | lignes de A uniquement, B intact |
| Sans contexte | tout, + `WARN` |
| `runUnscoped` | tout, sans warning |
