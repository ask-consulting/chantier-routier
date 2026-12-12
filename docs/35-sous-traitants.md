# Sous-traitants : travaux confiés, avancement constaté, dû et payé (note de conception)

Statut : **proposition du front, à valider par le tech lead, puis à relire par le back (API, base)
et la sécurité (droits).** Rien n'est codé.
Ce sont les points D12 de l'inventaire des écarts du MVP, docs/02 §3.10, et le poste
« sous-traitance » de docs/20.

## 1. Ce que le conducteur doit pouvoir faire

1. **Confier des travaux** à une entreprise : « les bordures du PK 2+000 au PK 4+500, à
   Société X, pour 85 000 dinars ».
2. **Constater l'avancement** de ces travaux, à une date, et savoir ce qui est donc **dû**.
3. Voir ce qui a été **payé**, et ce qui **reste dû**.
4. Voir la sous-traitance dans le **coût du chantier** à sa vraie valeur : ce qui a été fait, et pas
   seulement ce qui a été payé.

## 2. Ce qui existe

- **`suppliers`** est l'annuaire de l'entreprise : nom, matricule fiscal unique, téléphone,
  adresse. Il se lit sous `supplier:read` et se gère sous `supplier:manage`.
- **Une dépense de type `subcontracting`** est un paiement à un sous-traitant, saisi en texte libre
  (`expenses.supplier`). C'est aujourd'hui **le seul** chiffre du poste sous-traitance de docs/20
  (« ce poste ne montre que les paiements »).
- **Les commandes** (`purchase_orders`) se lisent sous `purchase:read`. Leurs prix sont retenus sans
  `budget:read` (`unitPrice`, `lineTotal`).
- **Le planning** : des lignes du bas, que le chantier pointe et mesure.

## 3. Décisions proposées

### 3.1 Un sous-traitant est un fournisseur

**Pas de nouvel annuaire.** Un sous-traitant est une fiche de `suppliers` : même matricule fiscal,
même unicité, mêmes droits. Rien ne le marque comme sous-traitant : il l'est dès qu'il a un contrat
de sous-traitance. Une entreprise qui vend du sable et pose aussi des bordures reste une seule
fiche.

### 3.2 Le contrat de sous-traitance

Un **contrat** (`subcontracts`) appartient à un chantier. Il porte :
- le fournisseur ;
- un intitulé (« Bordures PK 2+000 – 4+500 ») ;
- un **montant**, en millimes, hors taxes (§7) ;
- **les lignes du planning qu'il couvre**, une ou plusieurs lignes du bas, du même chantier.

Le montant est celui du contrat, saisi. **Il ne se calcule pas** depuis le bordereau : une
sous-traitance a son propre prix, différent de celui du marché. Un avenant change le montant avec
un motif, et reste tracé (§3.5).

Une ligne de planning peut être couverte par plusieurs contrats, par exemple deux sous-traitants
sur deux tronçons. Le coût se lit alors au contrat, et la ligne les liste.

### 3.3 L'avancement constaté

Le conducteur établit un **constat** : à une date, le contrat est fait à **N %**, en cumulé. Ce
sont les « situations » du sous-traitant, comme les attachements du marché (docs/02 §3.14), en plus
simple.
- **Le constat est figé**, comme un attachement visé. Une correction est un nouveau constat, qui
  fait foi parce qu'il est le dernier. Le pourcentage peut baisser, avec un motif obligatoire.
- **Le montant constaté** = `roundMinor`(montant du contrat × N / 100), l'arrondi de shared, comme
  pour la paie, calculé **une seule fois** et figé sur le constat. Un avenant ultérieur ne réécrit pas un constat passé.
- **L'avancement des lignes du planning n'en dépend pas.** Il garde sa source (quantités, case
  « fait », contrôle, docs/27). Le constat dit ce qui est dû au sous-traitant, pas où en est le
  chantier. Les deux sont montrés côte à côte, et l'écran signale un écart de plus de 20 points
  (« constaté 80 %, planning 45 % »), sans rien corriger.

### 3.4 Payé et dû

- **Un paiement reste une dépense** `subcontracting`, saisie comme aujourd'hui, avec un nouveau
  champ facultatif : le contrat qu'elle paie (`subcontract_id`). Rien ne change pour le mobile ni
  pour la saisie d'une dépense.
- **Un chantier clos accepte encore une dépense liée à un contrat** : un solde ou une retenue de
  garantie se paie souvent après la fin (décision provisoire).
- Pour un contrat :
  - **constaté** : le montant du dernier constat ;
  - **payé** : la somme des dépenses liées **non annulées** (`cancelled_at IS NULL`) ;
  - **retenue de garantie** : `roundMinor`(constaté × taux du contrat), le taux étant saisi au
    contrat, en points de base, **0 par défaut**. Aucun taux n'est proposé (§7) ;
  - **dû à date** : constaté − retenue − payé. Il peut être négatif : l'écran dit alors « payé
    d'avance » et ne l'arrondit jamais à 0 ;
  - **reste à engager** : montant du contrat − constaté.

### 3.5 Le coût du chantier (docs/20)

Le poste **sous-traitance** change de source, sans double compte :
- **pour un contrat**, le coût à date est **le constaté** (le travail fait), pas le payé. Ses
  paiements liés (`subcontract_id`) ne comptent plus au coût : ils l'auraient compté deux fois ;
- **une dépense `subcontracting` sans contrat** compte comme aujourd'hui, au payé. Rien de ce qui
  existe ne bouge pour un chantier sans contrat ;
- **l'engagé** (reste à engager) s'affiche à part, comme les commandes pas encore reçues ;
- **la prévision de fin** du poste est le montant du contrat (avenants compris), et non une
  extrapolation au rythme actuel : le prix est fixé.

**En attendant cette PR**, une dépense liée à un contrat compte au coût comme avant, au payé, et le
constaté n'y entre pas encore. `SUBCONTRACTS_READY` ne s'ouvre qu'avec elle.

C'est une PR à part, après l'API, dans `shared/costs` (`postOfExpense` et le calcul du poste).
**Le changement est vérifié sur le tableau de bord avec un chantier sans contrat : rien ne doit
bouger.** Un test de non-régression le prouve : sur le même chantier, avec ses dépenses
`subcontracting` sans contrat, le poste, le coût à date, l'engagé et la prévision de fin sont les
mêmes avant et après.

Deux autres cas du même test :
- **un paiement lié sans aucun constat** donne un coût de 0 au contrat, et « payé d'avance ».
  C'est voulu : rien n'est encore constaté ;
- **lier après coup une dépense déjà saisie** fait passer son montant du payé au constaté. Le
  coût du poste baisse de ce montant, jusqu'au prochain constat.

#### Conception du calcul

Aucune migration, aucune route nouvelle, aucun champ nouveau dans une réponse.

**Ce que le calcul reçoit** (`WorksiteFinanceInputs`) :
- les dépenses, **sans celles liées à un contrat** : l'API ne les lit pas pour le coût ;
- `subcontracts`, la liste des contrats du chantier : montant, dernier constaté, lignes couvertes ;
- `completed` : le chantier est terminé.

Les deux routes du coût lisent les contrats par la même fonction (`subcontractCosts`).

**Pour un contrat** :

| Valeur | Calcul |
|---|---|
| coût à date | le dernier constaté, retenue de garantie comprise ; 0 sans constat |
| engagé | prévision − constaté, jamais négatif |
| prévision | le montant du contrat, avenants compris, ou le constaté s'il est plus grand |

Une dépense liée ne compte nulle part au coût.

**La prévision de fin du chantier** n'extrapole que le reste :
- avec un avancement : (coût à date − constatés) × 100 / avancement, plus les montants des contrats ;
- à 0 % d'avancement : le budget, comme aujourd'hui, mais jamais moins que le coût hors contrats plus
  les montants des contrats. Sans budget, toujours aucune prévision ;
- sans contrat, la formule redonne exactement celle d'aujourd'hui.

**Un contrat arrêté avant la fin.** Un contrat n'a pas d'état « arrêté ». Un tel état viendra après le
MVP (décision provisoire du tech lead, 2026-12-12). D'ici là, l'utilisateur fait ceci :
- **du travail a été fait** : établir le dernier constat, puis un **avenant au montant constaté**, avec
  son motif. Le contrat n'engage plus rien et sa prévision est son constaté. L'API refuse un montant
  sous le constaté (`amountBelowCertified`) ;
- **rien n'a été écrit sur le contrat** (ni constat, ni avenant, ni paiement) : le supprimer. Il ne
  compte plus nulle part ;
- **rien n'a été fait, mais le contrat a été payé ou modifié** : il ne peut plus être supprimé. Un
  avenant le ramène à 0,001 DT, le montant minimum. **C'est un trou connu** : il reste dans la liste et
  engage un millime.

**Un chantier terminé** n'engage plus rien chez ses sous-traitants, et la prévision d'un contrat y est
son constaté : un avenant n'y est plus accepté, le reste ne serait donc jamais corrigé. Un chantier à
100 % mais pas encore terminé garde le reste à constater dans sa prévision, au-dessus du coût à date :
le travail est fait, le constat n'est pas encore établi.

**Par ligne du planning** : un contrat qui couvre **une seule** ligne compte sur elle, avec la même
prévision. Un contrat qui en couvre plusieurs va sur la ligne « non affecté », comme un engin affecté à
plusieurs tâches : rien ne dit comment le partager. Les lignes redonnent toujours le total du chantier.

**Deux calculs à changer ensemble.** `GET /worksites/:id/finances` (tableau de bord) et
`GET /worksites/:id/costs` (fiche du chantier, web et mobile) lisent chacun les dépenses. Un seul des
deux changé, un paiement lié compterait d'un côté et pas de l'autre. Dans le second, le constaté entre
dans `expensesCost` à la place des paiements liés : les postes affichés redonnent encore le total, et ni
le web ni le mobile n'ont à changer.

**« Dépenses » ne redonne plus la somme des dépenses affichées.** Dans `GET /worksites/:id/costs`,
`expensesCost` compte les dépenses sans contrat et le constaté des contrats. Le libellé doit le dire sur
le web et le mobile avant l'ouverture : « Dépenses et sous-traitance », avec l'aide « Les contrats
comptent au travail constaté, pas aux paiements ». Les mots en tounsi sont à convenir.

**Droits** : les deux routes demandent `worksite:read` et `budget:read` sur le chantier. Un intervenant
extérieur ne peut pas tenir `budget:read`, quel que soit son profil : il n'y lit rien. Un compte de
l'entreprise avec `budget:read` mais sans `purchase:read` lit le total du poste, comme pour les
commandes. S'il n'y a qu'un contrat, ou un seul sur une ligne du planning, son montant et son
constaté se lisent : c'est le sens de `budget:read`.

**Le compte des dépenses sans tâche** (`unassignedExpenses`) laisse de côté les dépenses liées : elles
ne manquent à aucune ligne.

**Tests** : le chantier sans contrat, identique avant et après sur les deux routes ; un paiement lié
sans constat ; une dépense liée après coup ; un avenant ; une ligne, puis plusieurs ; la vue de
direction, qui lit plusieurs chantiers à la fois ; un contrat d'un autre chantier ou d'une autre
entreprise, jamais compté.

### 3.6 Alertes (calculées, jamais stockées)

- **`subcontractOverpaid`** : le payé dépasse le constaté moins la retenue. On a payé du travail
  qui n'est pas constaté.
- **`subcontractOverrun`** : un constat dépasse 100 % alors qu'aucun avenant ne couvre le surplus.
  C'est refusé à la saisie (§5), donc cette alerte ne sert qu'aux données reprises. Je propose de
  **ne pas la créer** tant qu'aucune reprise n'existe.

Elles nomment le contrat et le fournisseur, jamais une personne. **Elles sont retenues sans
`budget:read`** (§4) : leur seule présence dirait qu'un montant dépasse un autre.

## 4. Droits

Le modèle est celui des commandes, qui sont aussi de l'argent engagé envers un tiers :

| Action | Droit (sur le chantier) |
|---|---|
| Lire les contrats, les constats (pourcentage) et les lignes couvertes | `purchase:read` |
| Lire les montants et les signaux qui en dérivent | en plus, `budget:read` **sur ce chantier**, sinon ils sont retenus |
| Lire les avenants | `purchase:read` **et** `budget:read` (`GET /subcontracts/:id/amendments`) |
| Créer un contrat, constater | `purchase:order` |
| Avenant (`PATCH { amount }`) | `purchase:order` **et** `budget:read`, sinon 403 |
| Lier un paiement à un contrat | celui de la dépense (`expense:record`), et le contrat lu sous `purchase:read` |

- **Pas de nouvelle permission.** La sécurité le confirme : pas de `subcontract:*`.
- **Les champs retenus, comme pour les commandes**, et non une route de montants à part. C'était
  la décision provisoire du tech lead, et la sécurité la retient à trois conditions :
  1. **Une liste blanche, jamais une suppression de clés.** La réponse sans `budget:read` est
     construite à partir des seuls champs permis ; on ne part pas de la réponse complète pour en
     ôter. Un test sérialise chaque route de lecture et d'écriture sans `budget:read`, puis avec
     `budget:read` **sur un autre chantier seulement**. Aucune de ces clés n'y apparaît :
     `amount`, `retentionRateBp`, `certified`, `retention`, `paid`, `due`, `previousAmount`, ni le
     montant d'un constat.
  2. **Les signaux dérivés sont retenus aussi** : le signe de `due` (« payé d'avance »),
     l'alerte `subcontractOverpaid` et les avenants. **Le pourcentage constaté reste visible** :
     c'est de l'avancement, pas de l'argent.
  3. **Pas de refus qui serve d'oracle.** Sans `budget:read`, un avenant est refusé en 403 avant
     toute comparaison. Sinon, `amountBelowCertified` permettrait de retrouver le constaté par
     dichotomie. Un constat écrit sans `budget:read` répond 201 sans montant.
- **Les données du tiers ne sortent pas** : jamais le `taxId`, le téléphone ni l'adresse du
  fournisseur dans `ISubcontract`, le fil d'activité ou un export. `supplierName` est lu à la
  lecture. Un export futur passera par `csvTextCell` et appliquera la même retenue.
- **Les intervenants extérieurs ne voient rien**, ni contrats ni montants. Ils n'ont jamais
  `purchase:read` (`external-access.spec.ts`), et le contrat d'un sous-traitant est un coût
  interne (docs/02 §3.17). **Un test HTTP par route** le vérifie : 403 ou 404.
- **Le chef de chantier** voit les contrats, les pourcentages et les lignes couvertes s'il a
  `purchase:read`, et jamais un montant sans `budget:read`.

## 5. Contrat de shared proposé

```ts
export interface ISubcontract {
  id: string;
  supplierId: string;
  /** Lu à la lecture. Jamais le matricule fiscal, le téléphone ni l'adresse du fournisseur. */
  supplierName: string;
  label: string;
  taskIds: string[];
  /** Retenus sans `budget:read` sur ce chantier : liste blanche, jamais une suppression de clés. */
  amount?: number;
  retentionRateBp?: number;
  certified?: number;   // constaté
  retention?: number;
  paid?: number;
  due?: number;         // peut être négatif : payé d'avance, retenu lui aussi
  /** Le dernier constat ; `null` s'il n'y en a pas. Le pourcentage reste visible. */
  lastStatement: { percent: number; on: string; byLabel: string | null } | null;
  version: number;
}

export interface ISubcontractStatement {
  id: string;
  /** 0 à 100, en cumulé. */
  percent: number;
  on: string;
  reason: string | null;
  /** Lu dans l'annuaire, comptes désactivés compris ; `null` : compte supprimé. Aucun identifiant de compte. */
  byLabel: string | null;
  /** Figé à la saisie ; retenu sans `budget:read`. */
  amount?: number;
}

/** `GET /subcontracts/:id/amendments`, sous `purchase:read` et `budget:read`. */
export interface ISubcontractAmendment {
  id: string;
  previousAmount: number;
  amount: number;
  reason: string;
  at: string;
  byLabel: string | null;
}

export const SUBCONTRACT_LABEL_MAX = 200;
export const SUBCONTRACT_REASON_MAX = 500;
export const SUBCONTRACT_RETENTION_MAX_BP = 10_000;
/** La borne du montant d'un contrat, en millimes : la même dans le DTO et dans le CHECK. */
export const SUBCONTRACT_AMOUNT_MAX = 1_000_000_000_000;
```

`label` et `reason` sont des `PlainText` (sans caractère de contrôle ni marque de direction, 400).
Le PATCH n'accepte pas `null` sur `amount` ni sur `taskIds`.

| Action | Route | Réponse |
|---|---|---|
| Lister | `GET /worksites/:worksiteId/subcontracts` | `ISubcontract[]` |
| Créer | `POST /worksites/:worksiteId/subcontracts { requestId, supplierId, label, amount, retentionRateBp, taskIds }` | 201 `{ id }`, idempotent par `requestId` |
| Avenant, intitulé, lignes | `PATCH /subcontracts/:id { version, amount?, amendmentReason?, label?, taskIds? }` | 204 ; `amount` exige `amendmentReason`, et `budget:read` |
| Constater | `POST /subcontracts/:id/statements { requestId, basedOn, percent, on, reason? }` | 201 |
| Historique des constats | `GET /subcontracts/:id/statements` | `ISubcontractStatement[]`, le plus récent d'abord |
| Avenants | `GET /subcontracts/:id/amendments` | `ISubcontractAmendment[]`, sous `budget:read` |
| Supprimer un contrat sans rien | `DELETE /subcontracts/:id` | 204 ; 409 `subcontractInUse` s'il a un constat, un avenant ou un paiement |
| Payer | `POST /worksites/:id/expenses { …, type: 'subcontracting', subcontractId? }` (existe) | inchangé |

**Chaque route `/subcontracts/:id` passe par `@WorksiteOf('subcontract')`**, avec une entrée
`subcontract` dans `PrismaWorksiteLocator` sous `TENANT_PRISMA`. Un contrat inconnu, d'une autre
entreprise ou d'un chantier hors de portée reçoit **la même réponse**, comme `/worksite-tasks/:id`.
Tests : inconnu, A/B et X/Y, dont un PATCH avec des `taskIds` d'un autre chantier.

**Une création rejouée** (contrat ou constat) suit cet ordre, comme une déclaration HSE :
1. le droit, par le garde ; un rejeu sans le droit reçoit la même réponse qu'un premier envoi
   sans le droit ;
2. `request_id` : le même auteur, sur le même chantier (et pour un constat, le même contrat),
   avec **le même contenu**, reçoit 200 et la ligne gardée, `replayed: true` ; sinon 409
   `requestIdTaken`, sans id. Un montant corrigé puis renvoyé sous la même clé est donc refusé,
   jamais annoncé comme enregistré. Un contrat change ensuite (avenant, intitulé, lignes) :
   c'est l'empreinte de la demande (`request_digest`) qui est comparée, pas le contrat. Un
   constat ne change jamais : il est comparé à lui-même (pourcentage, jour, motif) ;
3. les règles du métier.

**Les courses, sous le verrou du contrat.** Un constat (`basedOn`), un avenant (`version`,
`amountBelowCertified`) et la suppression d'un contrat sans rien commencent par
`SELECT … FROM subcontracts … FOR UPDATE`, puis vérifient leurs conditions **dans la
transaction**. Sans ce verrou, deux constats basés sur le même dernier passeraient tous les deux,
et un avenant pourrait descendre sous un constat écrit en parallèle. Test d'intégration en
parallèle : un constat contre un avenant qui descend, jamais les deux.

**Refus** (`SUBCONTRACT_ERRORS`) :

| Code | Statut | Quand |
|---|---|---|
| `supplierUnknown` | 404 | à la création : fournisseur supprimé ou d'une autre entreprise |
| `taskNotLeaf` | 409 | une ligne couverte a des lignes en dessous |
| (404, comme une ligne inconnue) | 404 | une ligne d'un autre chantier ou d'une autre entreprise |
| `percentRange` | 400 | hors de 0 à 100 |
| `percentDownNeedsReason` | 400 | un constat plus bas que le dernier, sans motif |
| `statementChanged` | 409 | un autre constat entre-temps (`basedOn`) |
| `amendmentNeedsReason` | 400 | le montant changé sans motif |
| `amountBelowCertified` | 409 | un avenant qui descend sous le constaté, **seulement avec `budget:read`** (sinon 403 avant) |
| `amountRange` | 400 | hors de 1 à `SUBCONTRACT_AMOUNT_MAX` |
| `subcontractInUse` | 409 | supprimer un contrat qui a un constat, un avenant ou un paiement |
| `expenseSubcontractMismatch` | 400 | une dépense liée dont le type n'est pas `subcontracting`, à l'écriture comme au changement de type, **refusé avant d'écrire** (le CHECK donnerait un 500) |
| (404, comme un id inconnu) | 404 | un `subcontractId` inconnu, d'une autre entreprise ou d'un autre chantier sur une dépense ; une violation de FK donne la même chose, jamais un 500 |
| `worksiteCompleted` (existe) | 409 | chantier terminé |
| `stale` (existe) | 409 | `version` dépassée |

## 6. Base (une migration, côté back, à son tour)

**Aucun nom de personne n'est recopié**, ni dans les tables figées ni ailleurs : les auteurs sont
des identifiants, en `ON DELETE SET NULL`, et le nom se lit dans l'annuaire, comme pour le fil
d'activité (#592), la validation des lignes (#593) et l'export de la paie (docs/34). La
conservation prévoit l'anonymisation trois ans après la fin d'utilisation, et la suppression d'un
compte sur demande sous 30 jours.

```sql
-- la FK composée vers un fournisseur en a besoin
CREATE UNIQUE INDEX uq_suppliers_id_organization_id ON suppliers (id, organization_id);

CREATE TABLE subcontracts (
  id                 uuid NOT NULL,
  organization_id    uuid NOT NULL,
  worksite_id        uuid NOT NULL,
  supplier_id        uuid NOT NULL,
  label              text NOT NULL,
  amount             bigint NOT NULL,
  retention_rate_bp  integer NOT NULL DEFAULT 0,
  version            integer NOT NULL DEFAULT 1,
  request_id         uuid NOT NULL,
  request_digest     text NOT NULL, -- l'empreinte de la demande, jamais modifiée ensuite
  created_by_id      uuid NULL,
  created_at         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP(3) NOT NULL,
  CONSTRAINT pk_subcontracts PRIMARY KEY (id),
  CONSTRAINT fk_subcontracts_worksites FOREIGN KEY (worksite_id) REFERENCES worksites (id) ON DELETE RESTRICT,
  CONSTRAINT fk_subcontracts_suppliers FOREIGN KEY (supplier_id, organization_id)
    REFERENCES suppliers (id, organization_id) ON DELETE RESTRICT,
  CONSTRAINT fk_subcontracts_created_by FOREIGN KEY (created_by_id)
    REFERENCES identity.app_users (id) ON DELETE SET NULL,
  CONSTRAINT ck_subcontracts_amount CHECK (amount BETWEEN 1 AND 1000000000000),
  CONSTRAINT ck_subcontracts_retention CHECK (retention_rate_bp BETWEEN 0 AND 10000),
  CONSTRAINT ck_subcontracts_label CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
  CONSTRAINT ck_subcontracts_request_digest CHECK (request_digest ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX uq_subcontracts_id_organization_id_worksite_id ON subcontracts (id, organization_id, worksite_id);
CREATE UNIQUE INDEX uq_subcontracts_organization_id_request_id ON subcontracts (organization_id, request_id);

CREATE TABLE subcontract_tasks (
  subcontract_id   uuid NOT NULL,
  task_id          uuid NOT NULL,
  organization_id  uuid NOT NULL,
  worksite_id      uuid NOT NULL,
  CONSTRAINT pk_subcontract_tasks PRIMARY KEY (subcontract_id, task_id),
  CONSTRAINT fk_subcontract_tasks_subcontracts FOREIGN KEY (subcontract_id, organization_id, worksite_id)
    REFERENCES subcontracts (id, organization_id, worksite_id) ON DELETE CASCADE,
  CONSTRAINT fk_subcontract_tasks_worksite_tasks FOREIGN KEY (task_id, organization_id, worksite_id)
    REFERENCES worksite_tasks (id, organization_id, worksite_id) ON DELETE RESTRICT
);

CREATE TABLE subcontract_statements (
  id                uuid NOT NULL,
  organization_id   uuid NOT NULL,
  worksite_id       uuid NOT NULL,
  subcontract_id    uuid NOT NULL,
  percent           integer NOT NULL,
  amount            bigint NOT NULL,
  stated_on         date NOT NULL,
  reason            text NULL,
  by_id             uuid NULL,
  request_id        uuid NOT NULL,
  received_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_subcontract_statements PRIMARY KEY (id),
  CONSTRAINT fk_subcontract_statements_subcontracts FOREIGN KEY (subcontract_id, organization_id, worksite_id)
    REFERENCES subcontracts (id, organization_id, worksite_id) ON DELETE RESTRICT,
  CONSTRAINT fk_subcontract_statements_by FOREIGN KEY (by_id)
    REFERENCES identity.app_users (id) ON DELETE SET NULL,
  CONSTRAINT ck_subcontract_statements_percent CHECK (percent BETWEEN 0 AND 100),
  CONSTRAINT ck_subcontract_statements_amount CHECK (amount >= 0),
  CONSTRAINT ck_subcontract_statements_reason CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 1 AND 500)
);
CREATE INDEX ix_subcontract_statements_subcontract_id_received_at ON subcontract_statements (subcontract_id, received_at);
CREATE UNIQUE INDEX uq_subcontract_statements_organization_id_request_id ON subcontract_statements (organization_id, request_id);

CREATE TABLE subcontract_amendments (
  id                uuid NOT NULL,
  organization_id   uuid NOT NULL,
  worksite_id       uuid NOT NULL,
  subcontract_id    uuid NOT NULL,
  previous_amount   bigint NOT NULL,
  amount            bigint NOT NULL,
  reason            text NOT NULL,
  by_id             uuid NULL,
  -- Nullable tant que la création d'un avenant n'a pas de requestId dans shared.
  -- Elle passe en NOT NULL dans la migration qui l'y introduit (tech lead).
  request_id        uuid NULL,
  at                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_subcontract_amendments PRIMARY KEY (id),
  CONSTRAINT fk_subcontract_amendments_subcontracts FOREIGN KEY (subcontract_id, organization_id, worksite_id)
    REFERENCES subcontracts (id, organization_id, worksite_id) ON DELETE RESTRICT,
  CONSTRAINT fk_subcontract_amendments_by FOREIGN KEY (by_id)
    REFERENCES identity.app_users (id) ON DELETE SET NULL,
  CONSTRAINT ck_subcontract_amendments_amount CHECK (amount BETWEEN 1 AND 1000000000000 AND previous_amount > 0),
  CONSTRAINT ck_subcontract_amendments_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500)
);
CREATE INDEX ix_subcontract_amendments_subcontract_id_at ON subcontract_amendments (subcontract_id, at);
CREATE UNIQUE INDEX uq_subcontract_amendments_organization_id_request_id ON subcontract_amendments (organization_id, request_id);

ALTER TABLE expenses ADD COLUMN subcontract_id uuid NULL;
ALTER TABLE expenses ADD CONSTRAINT fk_expenses_subcontracts FOREIGN KEY (subcontract_id, organization_id, worksite_id)
  REFERENCES subcontracts (id, organization_id, worksite_id) ON DELETE RESTRICT;
ALTER TABLE expenses ADD CONSTRAINT ck_expenses_subcontract_type
  CHECK (subcontract_id IS NULL OR type = 'subcontracting');
```

- **Les deux tables figées** (`subcontract_statements`, `subcontract_amendments`) ont chacune un
  déclencheur `BEFORE UPDATE OR DELETE`, sur le modèle de `payroll_line_validation_frozen` (#593).
  Il refuse tout, avec deux exceptions :
  - la purge (`purging_organization`) ;
  - la seule mise à `NULL` de `by_id`, quand toutes les autres colonnes restent
    `IS NOT DISTINCT FROM` leur ancienne valeur : c'est ce que fait `ON DELETE SET NULL`.

  Tests d'intégration :
  - un UPDATE et un DELETE sont refusés ;
  - **supprimer le compte de l'auteur** laisse le constat et l'avenant relus par HTTP avec
    `byLabel: null` ;
  - **contrôle négatif** : une mise à NULL de `by_id` qui change aussi `percent` ou `amount` est
    refusée.
- **Les FK composées garantissent le même chantier** pour une ligne couverte, un constat, un
  avenant et une dépense liée, comme `control_checks` et `task_links` (docs/33).
- **Un fournisseur supprimé** l'est logiquement (`deleted_at`) : la FK reste en RESTRICT, un
  contrat garde le nom d'un fournisseur supprimé, et seule la création refuse `supplierUnknown`.
- **Une ligne couverte ne se supprime pas** (RESTRICT) : elle porte un engagement envers un tiers.
  La suppression du planning (docs/22) dit `taskHasRecords`, et la liste des faits s'allonge des
  contrats.
- **Un contrat ne se supprime pas** dès qu'il a un constat, un avenant ou un paiement (RESTRICT,
  et 409 `subcontractInUse` avant d'écrire). Un contrat sans rien se supprime, sous le verrou.
- **La purge de la démonstration** suit l'ordre des RESTRICT : les dépenses liées, puis les
  constats, puis les avenants, puis `subcontract_tasks`, et enfin `subcontracts`. Un test de la
  purge le couvre.
- **La migration passe sur l'existant** : des tables neuves, un index unique sur `suppliers` (vrai
  puisque `id` est déjà unique), et une colonne de `expenses` nullable dont le CHECK est vrai à
  `NULL`.
- Tout passe sous `TENANT_PRISMA` (les conditions de docs/33 §8, 1 et 2). Les commentaires de la
  migration n'ont pas de point-virgule. Les bornes des CHECK reprennent les constantes de shared,
  ce que le test d'intégration vérifie.

## 7. Questions pour le PO et l'expert-comptable

| Question | Pour | Décision provisoire |
|---|---|---|
| Montant HT ou TTC ? TVA sur la sous-traitance ? | expert-comptable | HT, sans TVA dans l'application |
| Retenue à la source sur les paiements aux sous-traitants : taux, qui la déclare ? | expert-comptable | hors de l'application ; aucun taux dans le code |
| Retenue de garantie : usage courant, taux, libération à la réception ? | PO | saisie au contrat, 0 par défaut ; libération plus tard |
| Avance de démarrage au sous-traitant, remboursée sur les situations ? | PO | un paiement lié comme un autre ; « payé d'avance » s'affiche |
| Constat en quantités (mètres de bordure) plutôt qu'en pourcentage ? | PO, conducteurs | pourcentage au MVP ; quantités plus tard, sur le modèle des attachements |
| Le sous-traitant visé ou invité comme intervenant ? | PO | non : jamais un accès aux coûts |
| Courriers (mise en demeure, constat de défaut, docs/02 §3.18) | PO | hors de cette note |

## 8. Découpage proposé

1. **shared** : types, codes de refus, `statementAmount`, `subcontractBalance` (constaté, retenue,
   payé, dû, engagé), le poste dans `shared/costs`, avec leurs tests.
2. **API** (après la migration de C8, une seule ouverte à la fois) :
   - routes et locator ;
   - les constats et leur déclencheur ;
   - `expenses.subcontract_id` ;
   - tests A/B et X/Y, montants retenus sans `budget:read`, relecture par HTTP, contrôle des
     courses (`basedOn`, `version`).
3. **Web**, derrière `SUBCONTRACTS_READY` :
   - une section « Sous-traitance » du chantier (rail, sous `purchase:read`) ;
   - la liste des contrats, avec constaté, payé et dû ;
   - un contrat : constats, avenants, paiements liés, lignes couvertes et leur avancement ;
   - « Constater » ;
   - le choix du contrat dans la saisie d'une dépense `subcontracting`.
4. **Coût du chantier** : le poste sous-traitance au constaté, dans une PR à part.
5. **Mobile** : rien au MVP. Le choix du contrat dans une dépense pourra suivre.
