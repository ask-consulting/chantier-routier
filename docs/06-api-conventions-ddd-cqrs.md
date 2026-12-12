# 06 — Conventions de l'API (DDD / CQRS)

> L'API (`apps/api`) est une application **NestJS + Fastify + Prisma** structurée en
> **DDD / CQRS**, calquée sur les conventions du projet `cie-next`.
> **Règle absolue : tout le code est en anglais** (identifiants, commentaires, noms de
> fichiers). La documentation (ce dossier `docs/`) reste en français.

## 1. Pourquoi une API dédiée

Supabase reste la base **PostgreSQL managée + Auth + Storage**, mais la logique métier
(calcul de coûts, validation de pointage, exports, règles multi-tenant) vit dans une API
NestJS. Raison : ces calculs deviennent vite trop riches pour des Edge Functions, et on
veut les **tester unitairement** et les **partager** (les fonctions pures vivent dans
`packages/shared`, réutilisées par le mobile en hors-ligne).

## 2. Glossaire métier (FR → EN)

Le domaine est en français dans les specs, **en anglais dans le code** :

| Français | Anglais (code) |
|---|---|
| chantier | `Worksite` |
| ouvrier | `Worker` |
| pointage | `Timesheet` |
| dépense | `Expense` |
| poste de budget | `BudgetLine` |
| organisation (tenant) | `Organization` |
| coût main d'œuvre | `laborCost` |
| coût réel | `actualCost` |
| budget total | `totalBudget` |
| écart budgétaire | `variance` |
| taux horaire | `hourlyRate` |
| statut | `status` |

## 3. Structure d'un module (slice verticale)

Un module = un *bounded context*. Les 4 couches sont **toujours** présentes :

```
src/app/<module>/
├── application/
│   ├── commands/   <action>.command.ts   + <action>.handler.ts   (@CommandHandler)
│   └── queries/    get-<x>.query.ts       + get-<x>.handler.ts    (@QueryHandler)
├── domain/
│   ├── entities/   <aggregate>.entity.ts  (constructeur + static create())
│   └── ports/      <x>-repository.port.ts (interface + Symbol token)
├── infrastructure/
│   ├── mappers/    <x>.mapper.ts          (toDomain / toPersistence)
│   └── repositories/ <x>.repository.ts    (implémente le port, dépend de PrismaService)
├── presentation/
│   ├── controllers/ <x>.controller.ts     (injecte QueryBus + CommandBus)
│   └── dto/        create-<x>.dto.ts (class-validator) + <x>-response.dto.ts (fromDomain)
└── <module>.module.ts
```

## 4. Règles de dépendance (sens des flèches)

```
presentation ──► application ──► domain ◄── infrastructure
```

- **domain** ne dépend de rien (ni NestJS, ni Prisma). Entités = objets riches.
- **application** dépend du domaine (entités + **ports**), jamais de Prisma.
- **infrastructure** implémente les **ports** du domaine avec Prisma.
- **presentation** ne parle qu'au `CommandBus` / `QueryBus`, jamais aux repositories.
- L'injection d'un repository se fait **par `Symbol`** (`@Inject(XXX_REPOSITORY_PORT)`),
  câblé dans le `*.module.ts` via `{ provide: XXX_REPOSITORY_PORT, useClass: XxxRepository }`.

**Ces flèches sont vérifiées, pas seulement dessinées.** `apps/api/eslint.config.mjs`
les traduit en `no-restricted-imports` : un dossier n'est pas une frontière si rien
n'empêche de la traverser. `pnpm lint` échoue sur un import de `domain` vers
`infrastructure`, sur `@prisma/client` au-dessus de la couche infrastructure, sur
`@nestjs/*` dans `domain`, et sur tout import de `identity/` depuis `app/`
(cf. `08-identity-module.md`).

**Aucune exception.** Il y en a eu une, le temps d'un commit :
`infrastructure/exceptions/` restait joignable depuis `application/`. La cause
n'était pas un mauvais rangement mais une confusion de nature — ces classes
héritaient de `HttpException` et portaient leur code de statut, donc c'étaient des
réponses HTTP, et aucune couche ne pouvait les accueillir légalement.

Elles sont redevenues des erreurs de domaine (`DomainException`, un simple `Error`
qui porte un `kind` sémantique), et la traduction en HTTP se fait une seule fois,
dans `DomainExceptionFilter`, côté présentation. Deux effets : un handler se teste
sans framework, et le jour où un second transport apparaît, les codes de statut ne
voyagent pas avec le domaine.

Un cas mérite d'être lu : `RegistrationClosedException` répond 404 alors qu'elle
veut dire « interdit » — ne pas annoncer que l'inscription existe. C'est une
décision de présentation, elle vit donc dans la table de correspondance et non
dans la classe qui lève l'erreur.

## 5. Commands vs Queries

- **Command** = écriture (create/update/delete). Retourne l'entité (ou void).
- **Query** = lecture. Ne modifie jamais l'état.
- Chaque command/query est une classe *plain* (le `constructor` porte les données) et un
  handler séparé (`@CommandHandler` / `@QueryHandler`).

## 6. Calculs métier partagés

Les calculs **purs et testables** vivent dans `packages/shared` (`@chantia/shared`), pas
dans l'API. L'API les **appelle** depuis un query handler ; le mobile les **réutilise**
pour recalculer hors-ligne. Exemple : `calculateActualCost()` dans
`packages/shared/src/costs/worksite-costs.ts`, appelé par `GetWorksiteCostsHandler`.

## 7. Erreurs

- Validation d'entrée → `ValidationException` (renvoyée par le `ValidationPipe` global,
  format `{ field, code, message }`).
- Ressource absente → `ResourceNotFoundException` (HTTP 404), levée dans les handlers.

Un champ refusé est nommé par son chemin : dans un objet, `pay.effectiveFrom` ; dans une liste,
avec le numéro de la ligne à partir de 0, `lines.1.quantity`. Son code ne porte que le dernier nom, `form.errors.quantity.max`. Une
réponse liste 50 erreurs au plus.

## 8. Multi-tenant et autorisation

Chaque ligne métier porte un `organizationId`, qui vient **du token d'accès vérifié**,
jamais de la requête (le header `x-organization-id` était un bouchon, il a été supprimé).

Mais il n'apparaît **pas** dans les handlers : une extension Prisma l'injecte dans toute
requête visant une table qui porte la colonne, dès lors que l'appelant est authentifié.
Les repositories consomment le client filtré via `@Inject(TENANT_PRISMA)`.

```ts
// Lecture — aucun tenant nulle part : le filtre est appliqué en dessous.
async execute(query: GetWorksiteByIdQuery): Promise<Worksite> {
  const worksite = await this.repository.findById(query.id);
  if (!worksite) throw new ResourceNotFoundException('Worksite', query.id);
  return worksite;
}

// Création — le tenant est nommé, parce que l'agrégat porte la colonne.
async create(@CurrentUser('organizationId') organizationId: string, @Body() dto: CreateWorksiteDto) { … }
```

Trois règles à appliquer dans **tout** nouveau module :

- Le repository injecte `TENANT_PRISMA`, pas `PrismaService`.
- Une route se garde par la **capacité** qu'elle exige (`@RequirePermissions`), pas par
  la liste des rôles qui la détiennent. La matrice vit dans `@chantia/shared`.
- Une permission donne le **verbe**, pas le **périmètre** : le tenant est pris en charge
  par l'extension, mais restreindre les lignes à l'appelant lui-même (« ses » pointages)
  reste le travail du query handler. Une ressource introuvable renvoie `404`, pas `403`.

Détail complet : `09-multi-tenant.md`.

## 8 ter. Une création envoyée deux fois

Une réponse perdue fait renvoyer la même création. La règle, pour toute nouvelle création :

- le client choisit une clé (`clientId` ou `requestId`), une fois par saisie ;
- même clé, même auteur, même chantier, **même contenu** : 200 et ce qui est déjà enregistré ;
- tout autre usage de la clé : 409, sans id, et rien n'est écrit. Un contenu corrigé puis renvoyé
  n'est jamais annoncé comme enregistré ;
- la clé est regardée après les droits et avant les règles du métier.

Le contenu est comparé par son empreinte (`digestOf`), gardée dans une colonne `request_digest`.
Une seule exception, la commande : son id vient de la clé (`keyedId`) et son contenu ne change
jamais, elle est donc comparée à elle-même.

**Pas encore de clé** : l'ouvrier (une colonne, à son tour dans la file des migrations), puis les
phases et les tâches ajoutées à la main. **Après le MVP** : le fournisseur, l'engin, le client et
le plan de l'entreprise. En attendant, le §8 quater les couvre en partie.

## 8 quater. Une requête que le navigateur renvoie seul

Quand une connexion casse sans réponse, un navigateur (et Android) peut renvoyer la même requête :
un seul appui arrive plusieurs fois. Une création qui a sa clé ne s'en soucie pas. Celles qui n'en
ont pas encore portent `@RunOnce()` : l'ouvrier, le client, le fournisseur, l'engin, le plan de
l'entreprise et la ligne de planning ajoutée à la main. Un test fixe cette liste.

**Une route n'y entre que si un refus 4xx garantit que rien n'a été écrit** : après un 4xx, l'arrivée
suivante s'exécute.

Le client tire un UUID **par appel** et l'envoie dans l'en-tête `x-send-id`. Il garde le même
quand il rejoue lui-même l'appel, après un 401 par exemple. Sans en-tête, ou s'il n'est pas un UUID,
rien ne change.

La première arrivée s'exécute. Les suivantes attendent qu'elle finisse (15 secondes au plus), puis :

| La première a | Les suivantes reçoivent | Le client |
|---|---|---|
| réussi | 409 `request.errors.alreadyRecorded` | le traite comme une réussite, et relit la liste |
| été refusée (4xx) | leur tour, une par une | comme un premier envoi |
| échoué autrement (5xx), ou pas fini | 409 `request.errors.maybeRecorded` | relit la liste avant toute nouvelle saisie |
| un autre contenu ou une autre adresse | 409 `request.errors.keyReused` | tire un identifiant par appel |

L'API ne garde qu'une marque en mémoire, pendant 2 minutes : ni réponse, ni nom, ni contenu. La
session et les droits sont vérifiés à chaque arrivée, avant la marque. Au-delà de 50 marques par
compte ou de 5 000 en tout, la requête passe sans protection : un premier envoi n'est jamais refusé.

**Limites.** Un redémarrage de l'API efface les marques, et deux instances ne les partagent pas, y
compris pendant un déploiement. C'est un filet, pas une clé : un formulaire du web resté ouvert renvoie
le même contenu sous le même identifiant, et relit la liste avant tout nouvel envoi qui suit une réponse
perdue.

## 8 bis. Nommage en base

La base parle `snake_case` (tables au pluriel, colonnes, contraintes préfixées
`pk_`/`fk_`/`uq_`/`ix_`), le code parle `camelCase` ; Prisma fait le pont via `@@map` et
`@map`. Voir `10-conventions-base-de-donnees.md`, avec la check-list du nouveau modèle
et la marche à suivre pour renommer sans perdre de données.

## 9. Générer un nouveau module

Utiliser la skill Claude Code **`create-cqrs-module`** (voir
`.claude/skills/create-cqrs-module/`) qui génère la slice verticale complète à partir du
nom d'entité et des champs. Voir le module `worksite` comme référence vivante.

## 10. Commandes utiles

```bash
pnpm --filter @chantia/api dev            # API en watch (prisma generate + nest start)
pnpm --filter @chantia/api prisma:migrate # créer/appliquer une migration
pnpm --filter @chantia/api typecheck
pnpm --filter @chantia/shared test        # tests des calculs métier
```
