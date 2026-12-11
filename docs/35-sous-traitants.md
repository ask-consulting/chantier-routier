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
- **Le montant constaté** = arrondi(montant du contrat × N / 100), calculé dans shared, **une
  seule fois**, et figé sur le constat. Un avenant ultérieur ne réécrit pas un constat passé.
- **L'avancement des lignes du planning n'en dépend pas.** Il garde sa source (quantités, case
  « fait », contrôle, docs/27). Le constat dit ce qui est dû au sous-traitant, pas où en est le
  chantier. Les deux sont montrés côte à côte, et l'écran signale un écart de plus de 20 points
  (« constaté 80 %, planning 45 % »), sans rien corriger.

### 3.4 Payé et dû

- **Un paiement reste une dépense** `subcontracting`, saisie comme aujourd'hui, avec un nouveau
  champ facultatif : le contrat qu'elle paie (`subcontract_id`). Rien ne change pour le mobile ni
  pour la saisie d'une dépense.
- Pour un contrat :
  - **constaté** : le montant du dernier constat ;
  - **retenue de garantie** : arrondi(constaté × taux du contrat), le taux étant saisi au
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

C'est une PR à part, après l'API, dans `shared/costs` (`postOfExpense` et le calcul du poste).
**Le changement est vérifié sur le tableau de bord avec un chantier sans contrat : rien ne doit
bouger.** Un test de non-régression le prouve : sur le même chantier, avec ses dépenses
`subcontracting` sans contrat, le poste, le coût à date, l'engagé et la prévision de fin sont les
mêmes avant et après.

### 3.6 Alertes (calculées, jamais stockées)

- **`subcontractOverpaid`** : le payé dépasse le constaté moins la retenue. On a payé du travail
  qui n'est pas constaté.
- **`subcontractOverrun`** : un constat dépasse 100 % alors qu'aucun avenant ne couvre le surplus.
  C'est refusé à la saisie (§5), donc cette alerte ne sert qu'aux données reprises. Je propose de
  **ne pas la créer** tant qu'aucune reprise n'existe.

Elles nomment le contrat et le fournisseur, jamais une personne.

## 4. Droits

Le modèle est celui des commandes, qui sont aussi de l'argent engagé envers un tiers :

| Action | Droit (sur le chantier) |
|---|---|
| Lire les contrats, les constats et les lignes couvertes | `purchase:read` |
| Lire les montants (contrat, constaté, retenue, payé, dû) | en plus, `budget:read`, sinon ils sont retenus, comme `unitPrice` d'une commande |
| Créer un contrat, un avenant, un constat | `purchase:order` |
| Lier un paiement à un contrat | celui de la dépense (`expense:record`), et le contrat lu sous `purchase:read` |

- **Pas de nouvelle permission.** Une permission `subcontract:*` serait une case de plus dans les
  profils, pour un métier qui est déjà celui des achats.
- **Les intervenants extérieurs ne voient rien**, ni contrats ni montants. Ils n'ont jamais
  `purchase:read` (`external-access.spec.ts`), et le contrat d'un sous-traitant est un coût
  interne (docs/02 §3.17).
- **Le chef de chantier** voit les contrats et les lignes couvertes s'il a `purchase:read`, et
  jamais un montant sans `budget:read`.
- **Champs retenus ou route à part** : docs/20 préfère « une route à part plutôt qu'un champ
  masqué selon le droit », mais les commandes retiennent déjà leurs prix champ par champ.
  **Décision provisoire du tech lead : les champs retenus, comme pour les commandes**, par
  cohérence avec ce qui existe. La sécurité tranche dans sa relecture ; si elle préfère une route
  `…/subcontracts/:id/amounts` sous `budget:read`, on suit son avis.

## 5. Contrat de shared proposé

```ts
export interface ISubcontract {
  id: string;
  supplierId: string;
  supplierName: string;
  label: string;
  taskIds: string[];
  /** Retenus sans `budget:read`, comme les prix d'une commande. */
  amount?: number;
  retentionRateBp?: number;
  certified?: number;   // constaté
  retention?: number;
  paid?: number;
  due?: number;         // peut être négatif : payé d'avance
  /** Le dernier constat ; `null` s'il n'y en a pas. */
  lastStatement: { percent: number; on: string; byLabel: string } | null;
  version: number;
}

export interface ISubcontractStatement {
  id: string;
  /** 0 à 100, en cumulé. */
  percent: number;
  on: string;
  reason: string | null;
  byLabel: string;
  /** Figé à la saisie ; retenu sans `budget:read`. */
  amount?: number;
}

export const SUBCONTRACT_LABEL_MAX = 200;
export const SUBCONTRACT_RETENTION_MAX_BP = 10_000;
```

| Action | Route | Réponse |
|---|---|---|
| Lister | `GET /worksites/:worksiteId/subcontracts` | `ISubcontract[]` |
| Créer | `POST /worksites/:worksiteId/subcontracts { requestId, supplierId, label, amount, retentionRateBp, taskIds }` | 201 `{ id }`, idempotent par `requestId` |
| Avenant, intitulé, lignes | `PATCH /subcontracts/:id { version, amount?, amendmentReason?, label?, taskIds? }` | 204 ; `amount` changé exige `amendmentReason` |
| Constater | `POST /subcontracts/:id/statements { requestId, basedOn, percent, on, reason? }` | 201 |
| Historique | `GET /subcontracts/:id/statements` | `ISubcontractStatement[]`, le plus récent d'abord |
| Payer | `POST /worksites/:id/expenses { …, type: 'subcontracting', subcontractId? }` (existe) | inchangé |

**Refus** (`SUBCONTRACT_ERRORS`) :

| Code | Statut | Quand |
|---|---|---|
| `supplierUnknown` | 404 | fournisseur supprimé ou d'une autre entreprise |
| `taskNotLeaf` | 409 | une ligne couverte a des lignes en dessous |
| `taskOtherWorksite` | 404 | comme une ligne inconnue |
| `percentRange` | 400 | hors de 0 à 100 |
| `percentDownNeedsReason` | 400 | un constat plus bas que le dernier, sans motif |
| `statementChanged` | 409 | un autre constat entre-temps (`basedOn`) |
| `amendmentNeedsReason` | 400 | le montant changé sans motif |
| `amountBelowCertified` | 409 | un avenant qui descend sous le constaté |
| `expenseSubcontractMismatch` | 400 | une dépense liée qui n'est pas `subcontracting`, ou d'un autre chantier |
| `worksiteCompleted` (existe) | 409 | chantier terminé |
| `stale` (existe) | 409 | `version` dépassée |

## 6. Base (une migration, côté back, à son tour)

```sql
CREATE TABLE subcontracts (
  id                 uuid NOT NULL,
  organization_id    uuid NOT NULL,
  worksite_id        uuid NOT NULL,
  supplier_id        uuid NOT NULL,
  label              text NOT NULL,
  amount             bigint NOT NULL,
  retention_rate_bp  integer NOT NULL DEFAULT 0,
  version            integer NOT NULL DEFAULT 1,
  client_id          uuid NULL,
  created_by_id      uuid NOT NULL,
  created_by_label   text NOT NULL,
  created_at         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP(3) NOT NULL,
  CONSTRAINT pk_subcontracts PRIMARY KEY (id),
  CONSTRAINT ck_subcontracts_amount CHECK (amount > 0),
  CONSTRAINT ck_subcontracts_retention CHECK (retention_rate_bp BETWEEN 0 AND 10000),
  CONSTRAINT ck_subcontracts_label CHECK (char_length(label) BETWEEN 1 AND 200)
);
-- uq (id, organization_id, worksite_id) pour les FK composées, uq (organization_id, client_id)
-- fk_subcontracts_worksites (worksite_id) RESTRICT, fk_subcontracts_suppliers (supplier_id, organization_id) RESTRICT

CREATE TABLE subcontract_tasks (
  subcontract_id   uuid NOT NULL,
  task_id          uuid NOT NULL,
  organization_id  uuid NOT NULL,
  worksite_id      uuid NOT NULL,
  CONSTRAINT pk_subcontract_tasks PRIMARY KEY (subcontract_id, task_id)
);
-- FK composées (… , organization_id, worksite_id) vers subcontracts (CASCADE) et worksite_tasks (RESTRICT)

CREATE TABLE subcontract_statements (
  id                uuid NOT NULL,
  organization_id   uuid NOT NULL,
  worksite_id       uuid NOT NULL,
  subcontract_id    uuid NOT NULL,
  percent           integer NOT NULL,
  amount            bigint NOT NULL,
  stated_on         date NOT NULL,
  reason            text NULL,
  by_id             uuid NOT NULL,
  by_label          text NOT NULL,
  client_id         uuid NULL,
  received_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_subcontract_statements PRIMARY KEY (id),
  CONSTRAINT ck_subcontract_statements_percent CHECK (percent BETWEEN 0 AND 100),
  CONSTRAINT ck_subcontract_statements_amount CHECK (amount >= 0)
);
-- FK composée vers subcontracts (RESTRICT) ; ix (subcontract_id, received_at)
-- tg_subcontract_statements_frozen : BEFORE UPDATE OR DELETE, refusé (purge de la démonstration seule)

CREATE TABLE subcontract_amendments (
  id, organization_id, subcontract_id, previous_amount bigint, amount bigint,
  reason text NOT NULL, by_id, by_label, at TIMESTAMP(3)
);
-- figée par le même déclencheur

ALTER TABLE expenses ADD COLUMN subcontract_id uuid NULL;
-- FK composée (subcontract_id, organization_id, worksite_id) vers subcontracts, RESTRICT
-- ck_expenses_subcontract_type : CHECK (subcontract_id IS NULL OR type = 'subcontracting')
```

- **Les FK composées garantissent le même chantier** pour une ligne couverte, un constat et une
  dépense liée, comme `control_checks` et `task_links` (docs/33).
- **Une ligne couverte ne se supprime pas** (RESTRICT) : elle porte un engagement envers un tiers.
  La suppression du planning (docs/22) dit `taskHasRecords`, et la liste des faits s'allonge des
  contrats.
- **Un contrat ne se supprime pas** une fois constaté ou payé : RESTRICT depuis les constats et les
  dépenses. Un contrat sans rien se supprime (§8, question).
- **La migration passe sur l'existant** : tables neuves, et une colonne de `expenses` nullable. Le
  CHECK est vrai pour toutes les lignes actuelles, à `NULL`.
- Tout passe sous `TENANT_PRISMA`, avec une entrée `subcontract` dans `PrismaWorksiteLocator`, et
  la même réponse pour un id inconnu, d'une autre entreprise ou hors de portée (les conditions de
  docs/33 §8, 1 et 2). Les commentaires de la migration n'ont pas de point-virgule, et les bornes
  des CHECK reprennent les constantes de shared.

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
