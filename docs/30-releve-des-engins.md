# 30 — Le relevé du jour des engins

Note de conception, **sans code**. Brouillon du mobile, le 9 décembre 2026, à la demande du tech lead. **À relire par le back**, qui écrira le contrat et l'API. Les points marqués **proposé** attendent sa relecture, ceux marqués **question PO** attendent le PO.

## 1. Le besoin

`docs/02` §3.9 met en priorité, pour la route et le terrassement, où les engins et le gasoil sont le premier poste de coût :

- le relevé de l'horomètre, les heures de marche et de panne ;
- le gasoil délivré par engin, la consommation en litres par heure, et l'écart signalé.

Aujourd'hui, on sait **quel engin est sur quel chantier et quels jours** (`IEquipmentAssignment`, sans double réservation, avec les jours passés verrouillés). On ne sait pas **ce qu'il a fait**. Le chef de chantier le sait le soir, sur place, souvent sans réseau : « la niveleuse a tourné 7 h, 1 h de panne, horomètre 4 512, 120 L de gasoil ».

## 2. Ce qu'est un relevé

- **Un relevé par engin et par jour** : un engin affecté au chantier ce jour-là a au plus un relevé ce jour-là.
- **Ce qu'il porte** :
  - `meterReading` : l'horomètre du soir, en heures, une décimale. Nullable, car un petit engin n'a pas toujours d'horomètre ;
  - `runningHours` : les heures de marche, deux décimales ;
  - `breakdownHours` : les heures de panne, deux décimales ;
  - `fuelLiters` : le gasoil délivré à l'engin ce jour-là, en litres, une décimale. Nullable : pas de plein, pas de valeur ;
  - `note` : une ligne libre (« flexible hydraulique changé »), facultative.
- **Le jour** : aujourd'hui sur l'horloge du chantier (Africa/Tunis), ou l'un des 7 jours passés au plus, la durée de vie d'une saisie hors réseau. Jamais un jour à venir. Un seul jour d'avance (téléphone en avance juste après minuit) est ramené au jour de Tunis, comme pour le journal (docs/19).
- **Aucun prix, aucun montant** : ni dans la saisie, ni dans la réponse, ni sur le téléphone. Le coût du gasoil et le rendement viendront plus tard, côté web, sous `budget:read`.

## 3. Les bornes (refusées par l'API, vérifiées d'avance par le téléphone)

| Règle | Refus | Pourquoi |
|---|---|---|
| `runningHours + breakdownHours ≤ 24` | 400 `hoursOverDay`, champ `runningHours` | Un jour n'a que 24 heures. |
| `runningHours`, `breakdownHours` ≥ 0, au quart d'heure près au plus (`× 4` entier) **proposé** | 400 `form.errors.*` du DTO | Personne ne relève à la minute. |
| L'horomètre **ne recule jamais** : `meterReading` ≥ le dernier relevé de cet engin **avant** ce jour, **sur tous les chantiers**, et ≤ le premier relevé **après** ce jour, s'il y en a un | 400 `meterBackwards`, `params: { previous, on }` ou `{ next, on }` | Un horomètre ne se remet pas à zéro. Un engin passe d'un chantier à l'autre, et son compteur le suit. |
| L'horomètre n'avance pas de plus de 24 h depuis le relevé précédent, ramené au nombre de jours écoulés : `meterReading − previous ≤ 24 × jours` | 400 `meterJump`, `params: { previous, on }` | Une faute de frappe (45 120 au lieu de 4 512) se voit tout de suite. |
| `fuelLiters` entre 0 et 2 000 **proposé** | 400 `form.errors.*` | La plus grande cuve d'engin du parc. |
| L'engin est **affecté à ce chantier ce jour-là** | 409 `notAssigned` | Le relevé suit l'affectation. Sans elle, il n'y a pas d'engin sur le chantier. |

Le **changement d'horomètre** (compteur remplacé, remis à zéro) est le seul cas où un horomètre recule. **Proposé** : il ne se saisit pas sur le téléphone. Il se déclare sur la fiche de l'engin, côté web, sous `equipment:manage`, avec la nouvelle valeur de départ. Les bornes repartent de là.

L'écart entre les heures de marche et la différence d'horomètre n'est **pas un refus** : on le signale plus tard, sur le web (§8). Sur le terrain, le chef écrit ce qu'il voit.

## 4. Qui peut saisir : un droit nouveau, `equipment:log`

**Proposé** : un droit **par chantier**, `equipment:log`, donné par défaut au **chef de chantier** (`UserRole.FOREMAN`), au **conducteur de travaux** et à l'**admin**.

- **Pourquoi pas un droit existant** :
  - `equipment:read` et `equipment:manage` portent sur **le parc de l'entreprise** : la fiche, le mode d'acquisition, et l'argent sous `budget:read`. Le chef qui relève les heures d'une niveleuse n'a pas à gérer le parc, ni à voir ses prix ;
  - `quantity:record` et `consumption:record` disent ce qui est **produit** et ce qui part **dans l'ouvrage**. Les heures d'un engin sont autre chose, et une entreprise peut confier le relevé à un pointeur d'engins sans lui confier le métré ;
  - c'est la même logique que `consumption:record` (docs/25 §3).
- **Lire** les relevés d'un chantier : `worksite:read`. Ce sont des grandeurs physiques, comme l'avancement et les consommations (docs/20).
- **Voir la liste des engins du jour** d'un chantier, avec leur désignation et leur numéro de parc seulement, **sans prix** : `equipment:log` sur ce chantier suffit, sans `equipment:read`.
- **Zone commune** : le droit s'ajoute à `Permission`, au catalogue des droits (rubrique « Engins », avec son libellé en fr et en ar) et aux rôles. Le back porte ce changement, et le front est prévenu, puisque l'écran des profils le liste.

## 5. Le contrat proposé (à confirmer par le back)

| Route | Droit | Rôle |
|---|---|---|
| `GET /worksites/:id/equipment-day?date=YYYY-MM-DD` | `equipment:log` ou `worksite:read` sur le chantier | Les engins affectés ce jour-là, chacun avec son relevé s'il existe et son **dernier horomètre connu avant ce jour** (pour les bornes hors réseau). Sans prix. |
| `POST /equipment-logs` | `equipment:log` sur le chantier | Crée le relevé du jour. **Idempotente par `clientId`** : le même corps renvoyé donne 200 et le même relevé. |
| `PATCH /equipment-logs/:id` | `equipment:log` sur le chantier | Corrige un relevé, **en ligne seulement**, avec `expectedUpdatedAt`. Un relevé changé entre-temps donne 409 `form.errors.stale`. |
| `GET /worksites/:id/equipment-logs?from&to` | `worksite:read` | Les relevés d'une période, pour le web (§8). |

```ts
// packages/shared — proposé
export interface IEquipmentDayMachine {
  equipmentId: string;
  designation: string;
  fleetNumber: string | null;
  /** Ce que l'horomètre disait au dernier relevé avant ce jour, tous chantiers confondus ; null sans relevé ni horomètre. */
  lastMeter: { reading: number; on: string } | null;
  log: IEquipmentLog | null;
}

export interface ICreateEquipmentLog {
  /** UUID v4 : la clé de la file du téléphone. */
  clientId: string;
  worksiteId: string;
  equipmentId: string;
  /** YYYY-MM-DD, le jour du chantier. */
  date: string;
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  fuelLiters: number | null;
  note: string | null;
}

export interface IEquipmentLog extends Omit<ICreateEquipmentLog, 'clientId'> {
  id: string;
  /** Qui l'a relevé : « Prénom N. », jamais l'identifiant. */
  byLabel: string;
  /** Le jour a été ramené à celui de Tunis : l'horloge du téléphone était en avance. */
  clockAdjusted: boolean;
  updatedAt: string;
}

export const EQUIPMENT_LOG_ERRORS = {
  hoursOverDay: 'equipmentLog.errors.hoursOverDay',
  meterBackwards: 'equipmentLog.errors.meterBackwards',
  meterJump: 'equipmentLog.errors.meterJump',
  notAssigned: 'equipmentLog.errors.notAssigned',
  /** 409 : cet engin a déjà son relevé ce jour-là, sous une autre clé. `params: { byLabel }`. */
  alreadyLogged: 'equipmentLog.errors.alreadyLogged',
  /** 409 : la clé a déjà servi pour un autre corps. */
  clientIdTaken: 'equipmentLog.errors.clientIdTaken',
  dayInFuture: 'equipmentLog.errors.dayInFuture',
  dayTooOld: 'equipmentLog.errors.dayTooOld',
} as const;
```

**Proposé**, pour l'idempotence : comme les consommations (docs/25 §4), « même corps » se juge sur une empreinte du corps envoyé. Une clé reprise pour un autre corps donne 409 `clientIdTaken`. Un deuxième relevé du même engin le même jour sous une autre clé donne 409 `alreadyLogged`, avec qui l'a fait. On ne fusionne pas deux relevés : le premier arrivé tient, et l'autre se corrige en ligne.

## 6. Le téléphone

- **Où** : sur la fiche du chantier, une entrée « Engins du jour », sous `equipment:log` sur ce chantier. Elle ouvre la liste des engins affectés ce jour-là, chacun avec son état : « à relever », « relevé », « en attente d'envoi » ou « refusé ».
- **La saisie**, pour un engin :
  - les champs dans l'ordre du terrain : horomètre du soir, heures de marche, heures de panne, gasoil ;
  - le dernier horomètre connu est rappelé (« hier : 4 505,5 h ») ;
  - les bornes du §3 sont vérifiées avant l'envoi, avec le même message que le refus de l'API : le chef corrige sur place, au lieu de découvrir un refus le lendemain ;
  - le jour : aujourd'hui par défaut, ou l'un des 7 jours passés.
- **Hors réseau** :
  - une file `equipmentLogs` sur `useWriteQueue`, avec clé client, renvois espacés et refus finals, comme les quantités et les consommations ;
  - `describe` (« Relevé d'engin » : la désignation, le jour, les heures) : la file entre donc dans « Envois en attente » et dans le bandeau hors réseau (#505) sans travail de plus ;
  - gardée par compte, 7 jours au plus, effacée en quittant le compte ;
  - un second relevé du même engin et du même jour, saisi alors que le premier est encore dans la file : il prend **une nouvelle clé**, et l'entrée précédente est retirée de la file sans requête. Une clé n'est jamais reprise pour un autre corps.
- **Refus**, tous finals sur le téléphone : `hoursOverDay`, `meterBackwards`, `meterJump`, `notAssigned`, `alreadyLogged` (« déjà relevé par {nom} »), `clientIdTaken`, `dayInFuture`, `dayTooOld`, et 403/404. Pas de réponse ou 5xx : renvoi sous la même clé.
- **Ce que le téléphone garde** (lecture stricte par clés exactes) :
  - les engins du jour d'un chantier : `equipmentId`, `designation`, `fleetNumber`, `lastMeter`, et le relevé s'il existe (sans `byLabel`) ;
  - **jamais** de prix, de coût par jour, de mode d'acquisition ni de fournisseur.
- **Correction** : en ligne seulement, sur un relevé déjà parti, avec `expectedUpdatedAt`.
- **Accessibilité, arabe et RTL** :
  - chaque valeur avec son unité forme un seul morceau de gauche à droite, isolé par LRI/PDI (« 7,5 h », « 120 L »), comme les quantités ;
  - la désignation est isolée ;
  - la ligne est lue d'un trait (« Niveleuse N12, 7 heures de marche, 1 heure de panne, 120 litres ») ;
  - le pluriel arabe des heures est en six formes ;
  - les textes sont en tounsi.

## 7. Les tests attendus côté mobile

- La liste du jour : seulement les engins affectés ce jour-là ; sans `equipment:log` sur ce chantier, ni entrée ni appel.
- Les bornes vérifiées d'avance : marche + panne > 24, horomètre qui recule, saut de plus de 24 h par jour. Chaque refus de l'API est dit avec ses mots.
- Hors réseau : la saisie entre dans la file, puis dans « Envois en attente » et dans le bandeau, part au retour du réseau sous la même clé, et 200 sur un renvoi.
- Ce qui est gardé : un champ en plus (un prix) et rien n'est affiché.
- Effacé à la déconnexion et au changement d'entreprise (en vérifiant d'abord que c'était gardé).
- Arabe et RTL.

## 8. Plus tard, côté web (hors de cette note)

- Le tableau des relevés d'un engin et d'un chantier, avec l'écart entre la marche relevée et la différence d'horomètre.
- La consommation en litres par heure, et l'écart signalé par rapport à la moyenne de l'engin.
- Le coût du gasoil et le rendement constaté (m³ par heure, tonnes par jour), sous `budget:read`.

## 9. Découpage proposé

1. **Contrat (shared)**, relu par le front et le mobile : `equipment:log`, `IEquipmentDayMachine`, `ICreateEquipmentLog`, `IEquipmentLog`, `EQUIPMENT_LOG_ERRORS`, et les bornes en fonctions pures (`hoursWithinDay`, `meterWithin`), utilisées par l'API **et** par le téléphone pour la vérification d'avance.
2. **API** : la migration (une seule ouverte à la fois), les quatre routes et les tests d'intégration.
3. **Mobile** : la liste du jour, la saisie, la file, puis la correction en ligne. Deux PR.
4. **Web** : la lecture (§8), plus tard.

## 10. Questions

- **Question PO** : le relevé est-il fait par le chef de chantier seulement, ou aussi par le chauffeur de l'engin ? Si c'est le chauffeur, il lui faut un compte et `equipment:log` sur le chantier, sans le reste.
- **Question PO** : un engin loué **avec chauffeur** et facturé à l'heure : son relevé est-il le même, ou faut-il distinguer les heures facturées ?
- **Question PO** : le gasoil vient-il d'une cuve du chantier (à suivre plus tard comme une matière) ou d'une station ? Cette note ne suit que ce qui est délivré à l'engin.
- **Pour le back** : le dernier horomètre « tous chantiers confondus » lit les relevés d'autres chantiers. Il faut seulement que la valeur soit renvoyée, sans le nom de l'autre chantier si le lecteur n'y a pas accès.
