# 25 — Matériaux sur le chantier : la consommation par tâche

Note de conception, **sans code**. Relue par le back pour le contrat. **Validée par le tech lead le 7 décembre 2026**, ses décisions en §9. Le code mobile attend le contrat du back ; sa migration passe après les clés composites et E1.

## 1. Le besoin

`docs/02` §3.8 demande la **consommation prévue contre réelle, par tâche**, pour faire ressortir les pertes et les vols. Aujourd'hui, on sait :

- **ce qui est prévu** : `task_materials`, les besoins d'une tâche en une matière, dans l'unité de la matière (`ITaskMaterial`, `GET /worksites/:id/task-materials`, `worksite:read`, pas un intervenant extérieur (403, même décision provisoire qu'au §3), prix retirés sans `budget:read`) ;
- **ce qui est reçu** : les réceptions des commandes (`delivery:record`), additionnées par matière dans le bloc `materials` des grandeurs (`materialFigures`, docs/20). La surconsommation y compare le reçu du **chantier** à la somme des besoins.

Il manque **ce qui est consommé, et sur quelle tâche**. Le chef de chantier le sait le soir : « 12 t de grave sur la couche de base, 3 sacs de ciment sur les bordures ». C'est ce qu'il saisit sur le téléphone, hors réseau si besoin.

**Hors du périmètre de cette note** : le stock par chantier (reçu moins consommé), les transferts entre chantiers, les tickets de pesée, le tonnage théorique. Ils viendront ensuite et s'appuieront sur la consommation.

## 2. Ce qu'est une consommation

Une ligne, saisie par une personne, pour **une tâche du bas** d'un chantier, **une matière**, **une quantité** dans l'unité de la matière, et **un jour** (jour de Tunis).

- **La matière** vient du catalogue commun ou de celles de l'entreprise (`materialId`). Le téléphone propose d'abord celles **prévues sur la tâche** (`task_materials`), puis les autres, sous `material:read`. Une matière **non prévue** sur la tâche est acceptée si elle est du catalogue commun, ou à l'entreprise et **non archivée** (tech lead).
- **L'unité** est toujours celle de la matière, et n'est jamais saisie. Il n'y a pas de conversion, comme pour la surconsommation (docs/20 §183).
- **La quantité** est un nombre strictement positif, avec trois décimales au plus. Au plus `CONSUMPTION_QUANTITY_MAX = 1_000_000` (`shared`, back).
- **Le jour** est aujourd'hui, ou l'un des 7 jours passés au plus, comme la durée de vie d'une saisie hors réseau. Jamais un jour à venir.
- **Aucun prix, aucun montant** : ni dans la saisie, ni dans la réponse, ni sur le téléphone. Le coût viendra plus tard, côté web, sous `budget:read`, à partir des prix des besoins ou des achats.

## 3. Qui peut saisir : un droit nouveau, `consumption:record`

**Décidé** (tech lead) : un droit **par chantier**, `consumption:record`, donné par défaut au **chef de chantier** (`UserRole.FOREMAN`), au **conducteur de travaux** et à l'**admin**.

- **Pourquoi un droit à part** :
  - `delivery:record` dit ce qui **entre** sur le chantier (un magasinier peut l'avoir), alors que la consommation dit ce qui **part dans l'ouvrage** ;
  - `quantity:record` concerne le métré, les quantités d'ouvrage du contrat.

  Les mêler empêcherait de donner l'un sans l'autre.
- **Lire** les consommations d'un chantier : `worksite:read`, puisque ce sont des grandeurs physiques, comme l'avancement (docs/20). **Pas un intervenant extérieur** (décision provisoire du tech lead, 12 décembre 2026) : 403, comme pour l'équipe des tâches.
- **Zone commune** : le droit s'ajoute à `Permission`, au catalogue des droits (`permission-catalog.ts`, avec son libellé fr et ar) et aux rôles. Le back porte ce changement ; le front est prévenu, puisque l'écran des profils le liste.


## 4. Le contrat proposé (à confirmer par le back)

| Route | Droit | Rôle |
| --- | --- | --- |
| `POST /worksites/:id/material-consumptions` | `consumption:record` sur le chantier | Enregistre une consommation. **Idempotente par `clientId`** (UUID du téléphone) : un renvoi après une coupure ne double rien et rend la même ligne. |
| `GET /worksites/:id/material-consumptions?from=&to=&taskId=` | `worksite:read`, pas un intervenant extérieur | Les consommations du chantier sur une période (31 jours au plus), d'une seule tâche avec `taskId` (facultatif), les plus récentes d'abord, annulées comprises et marquées comme telles. |
| `POST /material-consumptions/:id/cancel` | `consumption:record` sur le chantier | Annule une consommation (§5). |
| `POST /material-consumptions/:id/replace` | `consumption:record` sur le chantier | Corrige : annule l'ancienne et crée la nouvelle **dans une seule transaction**, liées par `replacedById`. Corps : `IRecordConsumption`, idempotent par son `clientId`. |

```ts
// packages/shared — à écrire par le back
interface IRecordConsumption {
  clientId: string;      // UUID v4, la clé de la file du téléphone
  taskId: string;        // une ligne du bas
  materialId: string;    // catalogue ou matière de l'entreprise
  quantity: number;      // > 0, 3 décimales au plus, dans l'unité de la matière
  usedOn: string;        // YYYY-MM-DD, aujourd'hui ou 7 jours passés au plus
}

interface IMaterialConsumption {
  id: string;
  taskId: string;
  materialId: string;
  labels: Translations;  // le catalogue ; vide pour une matière de l'entreprise
  label: string | null;  // la matière de l'entreprise
  unit: MaterialUnit;
  quantity: number;
  usedOn: string;
  recordedByLabel: string;
  recordedAt: string;
  cancelledAt: string | null;
  cancelledByLabel: string | null;
  replacedById: string | null; // §5 : la correction qui la remplace
}
```

**Refus** (codes dans `CONSUMPTION_ERRORS`, `shared`), **tous définitifs** sur le téléphone, sauf indication contraire :

| Code | Quand |
| --- | --- |
| `notYours` (403/404) | Chantier ou tâche hors de portée. Même texte que les autres files : « Cette tâche n'existe plus, ou vous n'y avez plus accès. » |
| `taskHasChildren` (409) | La ligne est devenue parent (comme #332). Même chaîne que `PLAN_EDIT_ERRORS`. |
| `worksiteCompleted` (409) | Chantier terminé. Même chaîne que `PLAN_EDIT_ERRORS`. |
| `materialUnknown` (400) | Matière inconnue, ou matière de l'entreprise archivée. |
| `usedOnOutOfRange` (400) | Jour à venir, ou plus de 7 jours en arrière ; et aussi pour **annuler ou remplacer** une ligne dont le jour a plus de 7 jours. |
| `alreadyCancelled` (409) | Annulation ou correction d'une ligne déjà annulée ou remplacée. Pour une annulation, le téléphone la tient pour réussie ; pour un `replace`, ce **n'est pas** une réussite : refus en mots (« Cette saisie a déjà été corrigée ou annulée »). |

Une quantité hors bornes (≤ 0, plus de 3 décimales, au-delà du plafond) est refusée par le DTO, champ `quantity` (`form.errors.quantity.*`), sans code propre ; le téléphone l'empêche déjà à la saisie.

## 5. Corriger, annuler

**Rien ne se modifie, tout se trace**, comme les dépenses (« même annulées », docs/22) :

- **Annuler** : `cancelledAt` et `cancelledBy` sont posés : **qui annule et quand** reste tracé (tech lead). La ligne reste visible, barrée, dans la liste, et sort des totaux. Pas de motif obligatoire.
- **Corriger** (mauvaise quantité, mauvaise tâche) : **une seule route, `replace`, atomique** (tech lead). « Corriger » rouvre la saisie pré-remplie ; l'envoi est **une seule écriture** dans la file. L'ancienne ligne n'est jamais annulée sans que la nouvelle existe, ni l'inverse. Les deux sont liées par `replacedById`.
- **Qui** : toute personne qui a `consumption:record` sur le chantier, pas seulement l'auteur. Un chef remplacé doit pouvoir corriger son prédécesseur.
- **Jusqu’à quand** : 7 jours après `usedOn`, comme la saisie ; au-delà, `usedOnOutOfRange` (back). Au-delà, la correction se fait sur le web par qui a `budget:read` (plus tard, hors de cette note).
- **Un chantier terminé** : plus rien ne s'annule (`worksiteCompleted`).
- **La suppression d'une ligne du planning** : une consommation est un **fait enregistré**. Elle bloque la suppression (`taskHasRecords`, docs/22), et le test sentinelle de la #351 le verra par sa clé étrangère.

## 6. Le téléphone

- **Où** : sur l'écran d'avancement, chaque ligne du bas porte un bouton « Matériaux », sous `consumption:record`. Il ouvre la saisie pour cette tâche. Le planning hors réseau (#353) suffit pour choisir la tâche.
- **La saisie** :
  - la matière, en tête celles prévues sur la tâche, avec le besoin en quantité seulement (« prévu : 35 t ») ;
  - la quantité, au clavier numérique, avec l'unité affichée à côté (jamais saisie) ;
  - le jour, aujourd'hui par défaut, ou l'un des 7 jours passés.
- **Hors réseau** : une file `consumptions` sur `useWriteQueue`, avec `describe` (« Consommation » : la matière, la quantité et l'unité, la tâche, le jour). Elle entre donc dans « Envois en attente » sans travail de plus. Gardée par compte, 7 jours au plus, effacée en quittant le compte.
- **Ce que le téléphone garde** :
  - la liste des matières : identifiant, libellés, unité ;
  - les besoins de chaque tâche : en quantité seulement, **jamais `unitPrice` ni `plannedCost`**. Un lecteur strict refuse tout champ en plus, comme pour le planning (#347).
- **La liste du jour** sous la saisie : les consommations de la tâche, lues en ligne, avec « Annuler » et « Corriger ». Hors réseau, seulement celles de la file.
- **Accessibilité, arabe et RTL** :
  - la quantité et l'unité forment un seul morceau de gauche à droite (`⁦…⁩`), comme les montants du web ;
  - le nom de la matière est isolé ;
  - le pluriel arabe en six formes pour « n consommations » ;
  - la ligne est lue d'un trait (« Grave, 12 tonnes, Couche de base, aujourd'hui »), et le bloc lu est frère des boutons (#342).

## 7. Les grandeurs, plus tard

Une fois les consommations écrites, le bloc `materials` des grandeurs (docs/20) pourra comparer, **par tâche**, le consommé au prévu, et le **reçu** au **consommé** par chantier (le début du stock). L'alerte de surconsommation passerait du chantier à la tâche. C'est une note à part, côté back et web : celle-ci ne change pas les grandeurs.

## 8. Découpage proposé

1. **Back, PR 1**, après les clés composites et E1 : `shared`, avec le droit, `IRecordConsumption`, `IMaterialConsumption` et `CONSUMPTION_ERRORS` ; la migration ; les quatre routes ; l'idempotence ; le blocage de la suppression d'une ligne (`taskHasRecords`). Relue par le mobile.
2. **Mobile, PR 2** : la file hors réseau, la saisie et la liste du jour, derrière `CONSUMPTION_READY` tant que la PR 1 n'est pas sur dev.
   - Tests :
     - pas de prix gardé (contrôle négatif) ;
     - l'idempotence d'un renvoi ;
     - chaque refus en mots ;
     - « Corriger » est une seule écriture (`replace`), et un renvoi ne crée rien de plus ;
     - fr et ar.
3. **Web, plus tard** : la lecture par tâche et la correction au-delà de 7 jours.

## 9. Décisions (tech lead, 7 décembre 2026)

1. **Un droit nouveau, `consumption:record`**, donné au chef, au conducteur et à l'admin.
2. **Corriger = une seule route `replace`, atomique**, plutôt que deux écritures dans la file.
3. **Une matière non prévue sur la tâche est acceptée** si elle est du catalogue commun, ou à l'entreprise et non archivée. C'est justement ce qu'on veut voir : un oubli du planning, ou une perte.
4. **Pas de motif d'annulation obligatoire**, mais une trace de qui annule et quand.
5. **Ordre** : le code mobile attend le contrat du back ; la migration passe après les clés composites et E1.
6. **Précisions du back** (relecture de la #354) : plafond `CONSUMPTION_QUANTITY_MAX = 1_000_000`, refus de quantité par le DTO ; `taskHasChildren` et `worksiteCompleted` reprennent les chaînes de `PLAN_EDIT_ERRORS` ; `usedOnOutOfRange` aussi pour annuler ou remplacer au-delà de 7 jours ; `alreadyCancelled` sur un `replace` n'est pas une réussite ; filtre `?taskId=` sur le `GET`.
