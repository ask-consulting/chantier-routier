# 30 — Le relevé du jour des engins

Note de conception, **sans code**. Brouillon du mobile, le 9 décembre 2026, à la demande du tech lead. **Relu par le back le 10 décembre 2026** : ses décisions sont intégrées. Il écrira le contrat shared et l'API, une fois la note fusionnée. Les points marqués **proposé** attendent sa relecture, ceux marqués **question PO** attendent le PO. **Le §11 (coût du gasoil, option « tout compris ») est proposé par le back le 12 décembre 2026**, après les réponses du PO du 11 décembre, et attend la validation du tech lead avant tout code.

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
| L'horomètre **ne recule jamais**, entre **ses deux voisins** : `previous ≤ meterReading ≤ next`, où `previous` est le dernier relevé non nul de cet engin **avant** ce jour et `next` le premier **après**, **sur tous les chantiers** | 400 `meterBackwards`, `params: { previous, on }` ou `{ next, on }` | Un horomètre ne se remet pas à zéro. Un engin passe d'un chantier à l'autre, et son compteur le suit. Un relevé saisi pour un jour passé tombe entre deux autres. |
| L'horomètre ne saute pas plus de 24 h par jour écoulé, **des deux côtés** : `meterReading − previous ≤ 24 × jours` et `next − meterReading ≤ 24 × jours` | 400 `meterJump`, `params: { previous, on }` ou `{ next, on }` | Une faute de frappe (45 120 au lieu de 4 512) se voit tout de suite. |
| `fuelLiters` entre 0 et 2 000 **proposé** | 400 `form.errors.*` | La plus grande cuve d'engin du parc. |
| L'engin est **affecté à ce chantier ce jour-là** | 409 `notAssigned` | Le relevé suit l'affectation. Sans elle, il n'y a pas d'engin sur le chantier. |

`meterReading` à null : aucune borne d'horomètre pour ce relevé.

**Le `PATCH` revérifie toutes ces bornes** : corriger un horomètre peut casser le relevé du lendemain.

**Corriger ou supprimer un vieux relevé** (décision provisoire du tech lead, 12 décembre 2026). La limite de 7 jours (`dayTooOld`, §2) vaut pour la **création** seulement : elle vient de la file du téléphone, alors qu'une correction se fait en ligne. Une erreur vue en fin de mois doit pouvoir se corriger.
- **Un motif** est obligatoire dès que le relevé a plus de 7 jours, parce que la correction change un coût déjà lu. Plus récent, il est facultatif. C'est un texte simple de 500 caractères au plus. Refus : 400 `reasonRequired` et `reasonTooLong`, champ `reason`. La même fonction de shared (`logChangeNeedsReason`) compte les jours pour l'écran et pour l'API.
- **Une trace** est gardée à chaque correction et à chaque suppression : les anciennes valeurs, l'auteur, la date et le motif. La table est figée, sans aucun nom : `by_id` est nullable, en `ON DELETE SET NULL`. Deux exceptions seulement : la purge de la démonstration et l'auteur mis à NULL.
- **Supprimer un relevé de plus de 7 jours est sans retour** : il ne peut plus être refait. L'écran le dit, et propose de corriger.

**Une décision par engin à la fois** (back) : deux chantiers peuvent relever le même engin au même moment. L'API lit les voisins et écrit dans **une même transaction, verrouillée par engin** (`pg_advisory_xact_lock` sur l'id de l'engin), pour le `POST`, le `PATCH` et le `DELETE`. Sans ce verrou, deux relevés concurrents passent chacun la borne de l'autre.

Le **changement d'horomètre** (compteur remplacé, remis à zéro) est le seul cas où un horomètre recule. **Décidé** (back) : il ne se saisit pas sur le téléphone. Il se déclare côté web, sous `equipment:manage`, comme un relevé de remise à zéro daté, qui sert de nouveau « précédent ». Ce sera une PR à part. D'ici là, un horomètre remplacé bloque la saisie de cet engin, et `meterBackwards` le dit.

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
| `GET /worksites/:id/equipment-day?date=YYYY-MM-DD` | `equipment:log` ou `worksite:read` sur le chantier | Les engins affectés ce jour-là, chacun avec son relevé s'il existe, son **dernier horomètre avant ce jour** et son **premier après** (`previousMeter`, `nextMeter` : les deux bornes, vérifiées hors réseau). Sans prix. |
| `POST /equipment-logs` | `equipment:log` sur le chantier | Crée le relevé du jour. **Idempotente par `clientId`** : le même corps renvoyé donne 200 et le même relevé. |
| `PATCH /equipment-logs/:id` | `equipment:log` sur le chantier | Corrige les quatre valeurs et la note, **en ligne seulement**, avec `expectedUpdatedAt`. Ni l'engin, ni le jour, ni le chantier ne changent. Un relevé changé entre-temps donne 409 `form.errors.stale`. Un `reason` au-delà de 7 jours (§3). |
| `DELETE /equipment-logs/:id` | `equipment:log` sur le chantier | Supprime un relevé, **en ligne seulement**, avec `expectedUpdatedAt`. Un relevé fait sous le mauvais jour se supprime, puis se refait, dans les 7 jours. Un `reason` au-delà (§3). |
| `GET /worksites/:id/equipment-logs?from&to` | `worksite:read` | Les relevés d'une période, pour le web (§8), sur 92 jours au plus (400 au-delà). |

Un engin d'une autre entreprise, ou un chantier sans droit, donne 404, jamais 403.

```ts
// packages/shared — proposé
export interface IEquipmentDayMachine {
  equipmentId: string;
  designation: string;
  fleetNumber: string | null;
  /** Le dernier relevé d'horomètre non nul avant ce jour, tous chantiers confondus : la valeur et le jour seulement, ni le chantier ni qui l'a relevé. null s'il n'y en a pas. */
  previousMeter: { reading: number; on: string } | null;
  /** Le premier relevé d'horomètre non nul après ce jour, lu de la même façon : la borne haute d'un jour passé. null s'il n'y en a pas. */
  nextMeter: { reading: number; on: string } | null;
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

**Décidé** (back), pour l'idempotence et l'unicité :

- **`clientId` est unique par entreprise**, `@@unique([organizationId, clientId])`, et pas dans toute la base : la clé d'une autre entreprise ne répond jamais 409.
- « Même corps » se juge sur l'empreinte du corps **reçu**, avant que le jour soit ramené à Tunis, comme pour les consommations (docs/25 §4). Une clé reprise pour un autre corps donne 409 `clientIdTaken`.
- **`@@unique([equipmentId, date])` en base décide de `alreadyLogged`**, et non une lecture préalable. Deux relevés du même engin et du même jour sous deux clés, même simultanés : l'un passe, l'autre reçoit 409 `alreadyLogged`, avec qui l'a fait.
- On ne fusionne pas deux relevés : le premier arrivé tient, et l'autre se corrige en ligne.
- Codes de champ : `dayInFuture` et `dayTooOld` sur `date`, `hoursOverDay` sur `runningHours`.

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
  - les engins du jour d'un chantier : `equipmentId`, `designation`, `fleetNumber`, `previousMeter`, `nextMeter`, et le relevé s'il existe (sans `byLabel`) ;
  - **jamais** de prix, de coût par jour, de mode d'acquisition ni de fournisseur.
- **Correction et suppression** : en ligne seulement, sur un relevé déjà parti, avec `expectedUpdatedAt`. Pour un mauvais jour, on supprime puis on refait.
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

- ~~Question PO~~ **Réglé (PO, 11 décembre 2026)** : le carnet est rempli par le **chef de chantier**. Il n'y a pas de compte chauffeur, et `equipment:log` reste le droit du chef.
- ~~Question PO~~ **Réglé (PO, 11 décembre 2026)** : un engin loué porte une option **« tout compris »**. Si elle est à oui, la location couvre tout (chauffeur, gasoil) et le carnet ne sert qu'au suivi des heures. Si elle est à non, le gasoil et les charges de l'engin s'ajoutent à son coût. Voir §11.
- ~~Question PO~~ **Réglé (PO, 11 décembre 2026)** : le gasoil vient **des deux sources**, la cuve du chantier et la station, et **chaque plein note sa source**. Voir §11.
- ~~Pour le back~~ **Réglé** : les horomètres voisins (`previousMeter`, `nextMeter`) « tous chantiers confondus » sont lus par le client de l'entreprise, hors de tout filtre par chantier, et seule la projection `{ reading, on }` en sort, pour chacun des deux.

## 11. Le coût du gasoil et l'option « tout compris » (proposé par le back, le 12 décembre 2026, à valider par le tech lead avant tout code)

### 11.1 La règle : le carnet répartit, il n'ajoute pas

Le coût du chantier compte l'argent **une fois, quand il est payé** (docs/20) :

- **le gasoil de la cuve** arrive par une **livraison** sur bon de commande, au prix de la ligne de commande (poste « Matières » de docs/20) ;
- **le gasoil pris à la station** est payé par une **dépense** de type `fuel` (poste « Engins » de docs/20).

Les litres du carnet ne sont donc **jamais un coût de plus**. Ils **répartissent** entre les engins un argent déjà compté. Le total du chantier est le même avec ou sans carnet. Un test le vérifie : la somme des postes, avec la répartition, égale la somme sans elle, à la millime près.

Ce que le carnet change, c'est **la ligne** où ce gasoil apparaît. Le gasoil donné à un engin passe de la cuve (ou des dépenses) vers **cet engin**, sous `budget:read`, sur le web. Le téléphone ne voit toujours aucun prix (§2).

### 11.2 Chaque plein note sa source

Le relevé du jour porte **deux quantités** au lieu d'une, chacune facultative, en litres avec une décimale :

- `tankLiters` : le gasoil pris **à la cuve du chantier** ;
- `stationLiters` : le gasoil pris **à la station**.

Chaque quantité suit la borne d'aujourd'hui (`fuelWithin` : de 0 à `fuelMax`, une décimale), et **leur somme aussi**. Un jour où l'engin a reçu les deux est un seul relevé, sans deuxième ligne.

**Aucun relevé n'est encore en base** : l'API du carnet n'est pas écrite (le contrat shared et l'écran du téléphone le sont). Le contrat change donc **avant** l'API, et la table naît avec ses deux colonnes. `fuelLiters` disparaît du contrat.

**Le téléphone** : deux champs, « cuve » et « station », dans l'ordre du terrain, à la place du champ gasoil (`apps/mobile/src/features/equipment-day`). Le changement du contrat passe par une zone commune, et le mobile est prévenu avant.

**Aucun relevé n'est non plus dans une file de téléphone** : le carnet est fermé sur tous les builds (`EQUIPMENT_DAY_READY`). Le contrat, la file et l'écran changent donc ensemble, avant l'ouverture, sans transition.

**Le refus de la somme** : `fuelOverDay`, sur `stationLiters`, avec `params: { max }`. La somme est comparée en dixièmes de litre (`fuelSourcesWithin`), comme l'horomètre.

### 11.3 La valeur d'un litre de cuve : le prix moyen pondéré des livraisons du chantier

**Proposé** : un litre pris à la cuve vaut le **prix moyen pondéré** de tout le gasoil **livré au chantier jusqu'à ce jour inclus** :

```
prix d'un litre de cuve le jour J =
  Σ (litres reçus × prix unitaire de la ligne de commande), livraisons du chantier jusqu'à J
  ÷ Σ litres reçus, mêmes livraisons
```

- **Une cuve par chantier** (proposé). C'est le cas courant, et on n'ajoute aucune table « cuve ».
- **Le gasoil est la matière marquée comme carburant au catalogue.** Il faut un marqueur sur la matière, et une seule matière carburant par entreprise (proposé). Son unité doit être le litre, sinon le chantier ne peut pas être valorisé, et c'est dit.
- **Pourquoi la moyenne pondérée, et pas le premier entré, premier sorti** : la cuve mélange les livraisons. On ne sait pas de quel camion vient le litre, et la moyenne est la règle comptable usuelle d'un stock mélangé. Elle se calcule à la lecture avec ce qui est déjà en base (livraisons × lignes de commande), sans table de coût (docs/20, règle 5).
- **Aucun double compte**, puisque le coût de la cuve est déjà dans les matières :
  - **engin** : ses litres de cuve × le prix du jour ;
  - **ligne « gasoil de la cuve »** : ce qui a été livré, moins ce qui a été donné aux engins ; c'est le gasoil **encore en cuve, ou perdu**.
  - **Total** : il ne bouge pas.
- **Ce qui se montre, sans être caché** :
  - un litre donné avant toute livraison (la cuve remplie hors application, ou une livraison pas encore saisie) n'a **pas de prix**. Il est compté en litres non valorisés, jamais à 0 DT ;
  - plus de litres donnés que de litres livrés, c'est une alerte « la cuve a donné plus qu'elle n'a reçu » ;
  - l'écart restant en cuve est montré en litres, pour comparer au jaugeage du chef.

### 11.4 Le gasoil de la station

- **L'argent** est celui de la dépense de type `fuel`.
- **Proposé** : une dépense de type `fuel` (et `repair`) peut nommer **l'engin** qu'elle paie (`equipmentId`, facultatif, un engin affecté au chantier ce jour-là). Une dépense qui nomme un engin passe sur la ligne de cet engin. Celle qui n'en nomme pas reste au chantier, sous « gasoil non attribué ».
- **Les litres** sont ceux du carnet (`stationLiters`). Ils servent à la consommation en litres par heure. Ils ne valorisent rien : la dépense dit déjà ce qu'elle a coûté.
- Les litres de station sans dépense attribuée à l'engin, sur la période, se montrent comme un trou : du gasoil pris sans dépense saisie.

### 11.5 L'option « tout compris »

- **Où** : sur l'**affectation** de l'engin au chantier (`equipment_assignments.all_inclusive`), pas sur la fiche du parc. Le même engin loué peut l'être avec chauffeur et gasoil sur un chantier, et sans ailleurs.
- **Quand** :
  - elle est **obligatoire** pour un engin **loué** (location courte ou longue durée) ;
  - elle est **sans objet** (null) pour un engin acheté ou en crédit-bail, dont le gasoil est toujours à l'entreprise ;
  - les affectations d'avant restent à null et sont listées comme « option à régler ».
- **Oui, tout compris** :
  - le coût de l'engin est **sa location seule** ;
  - le carnet sert au suivi des heures et des litres ;
  - du gasoil de cuve, ou une dépense, donnés à un engin tout compris **ne s'ajoutent pas** à son coût. Ils restent dans leur poste (matières ou dépenses), avec une **alerte** : « gasoil donné à un engin dont la location couvre le gasoil ». C'est de l'argent de l'entreprise payé deux fois, et c'est à montrer, pas à cacher.
- **Non** : le coût de l'engin est sa location, plus son gasoil de cuve (§11.3), plus les dépenses qui le nomment (§11.4, gasoil et réparations).
- **Le droit** : l'option est réglée avec l'affectation, sous `equipment:manage`. Elle se lit sous `budget:read`, comme le tarif. Le téléphone ne la voit pas.

### 11.6 Ce qui change dans le code, en PR séparées (après validation)

1. **Contrat (shared)**, relu par le front et le mobile :
   - `tankLiters` et `stationLiters`, et le refus de leur somme (`fuelOverDay`) ;
   - la borne de leur somme ;
   - `allInclusive` sur l'affectation ;
   - `equipmentId` sur une dépense `fuel` ou `repair` ;
   - le marqueur « carburant » d'une matière ;
   - le calcul du prix moyen pondéré et de la répartition, en fonctions pures, avec le test d'invariance du total.
2. **API**, une migration à la fois :
   - la table du carnet (§5) avec ses deux colonnes de gasoil, puis l'option de l'affectation ;
   - la dépense qui nomme un engin ;
   - la lecture du coût par engin sous `budget:read`.
3. **Mobile** : les deux champs du relevé.
4. **Web** : l'option à l'affectation, la ligne des engins, les alertes.

### 11.7 Questions

- **Pour le tech lead** :
  - une cuve par chantier, et une matière carburant par entreprise : est-ce assez pour le MVP ?
  - plusieurs cuves (une cuve centrale qui alimente plusieurs chantiers) demanderaient un transfert entre chantiers ; c'est hors de cette note.
- **Question PO** : quand du gasoil de cuve est donné à un engin tout compris, est-ce une erreur à corriger, ou un arrangement à garder (le loueur rembourse) ? La note le montre en alerte, sans le compter dans le coût de l'engin.

## 12. Les écrans du web (front, 12 décembre 2026 ; contrat convenu avec le back le même jour)

Note courte, **sans code**. Tout est derrière un drapeau fermé, `EQUIPMENT_LOGS_READY`, ouvert quand les routes sont servies.

### 12.1 Écran 1 : les relevés du chantier

Page « Carnet d'engins » dans le menu du chantier, sous `worksite:read`. **Aucun montant, et rien qui en dépende.**

- **La période** : un mois à la fois, le mois en cours par défaut, avec précédent et suivant (31 jours au plus, sous la limite de 92).
- **Par engin**, un résumé, puis ses jours en détail :
  - résumé : heures de marche, heures de panne, litres de cuve, litres de station, consommation en litres par heure ;
  - par jour : horomètre, marche, panne, cuve, station, note, qui l'a relevé.
- **Les trous se montrent** : un jour passé où l'engin est affecté sans relevé dit « pas de relevé ». Un jour sans affectation reste vide. Une valeur absente (horomètre non lu, pas de plein) est un tiret, jamais 0.
- **Horomètre et marche** : l'écart est la différence entre deux relevés d'horomètre qui se suivent, moins les heures de marche de **tous les jours entre les deux**. S'il manque un relevé un de ces jours (oublié, ou passé sur un autre chantier), il n'y a pas d'écart à donner. C'est une information, pas une erreur.
- **Litres par heure** : litres (cuve et station) ÷ heures de marche, sur la période. Sans heure de marche, pas de chiffre.

**Lecture seule dans un premier temps.** Corriger ou supprimer un relevé (§12.7) vient dans une PR à part. Le changement d'horomètre (§3) aussi.

### 12.2 Écran 2 : ce que coûtent les engins

Une partie à part de la même page, par sa propre route, demandée **sous `budget:read` sur ce chantier seulement**. Le droit retiré, elle quitte l'écran et le cache (`useForgetWhenDenied`).

- **Par engin** : location ou amortissement, gasoil de cuve, dépenses qui le nomment (gasoil, réparations), total.
- **Hors engin** : gasoil encore en cuve ou perdu, dépenses `fuel` sans engin.
- **Les trous et les alertes** (§11.3 à §11.5), en mots, au-dessus du tableau :
  - litres de cuve sans prix ;
  - la cuve a donné plus qu'elle n'a reçu ;
  - litres de station sans dépense ;
  - option « tout compris » à régler ;
  - **gasoil de cuve donné à un engin tout compris** : autorisé, avec l'alerte (décision provisoire). Le coût de l'engin reste sa location.

**Décision provisoire (tech lead, 12 décembre 2026)** : cette dernière alerte ne se montre **que sous `budget:read`**. L'option fait partie des conditions de location, et elle ne se lit que là. L'écran 1 et le téléphone n'en disent rien.

### 12.3 Écran 3 : l'option à l'affectation

Dans le formulaire d'affectation, sous `equipment:manage`, une question pour un engin **loué** seulement : « La location comprend-elle le gasoil et les réparations ? » Oui ou non, **sans réponse cochée d'avance**.

Une personne qui a `equipment:manage` sans `budget:read` la règle à la création, mais ne la relit pas. En modifiant l'affectation, le formulaire dit « option déjà réglée ou non : vous ne pouvez pas la voir », et n'envoie le champ que si elle répond de nouveau.

### 12.4 Écran 4 : l'engin d'une dépense

Dans la saisie d'une dépense `fuel` ou `repair`, un choix facultatif « Engin », parmi ceux affectés au chantier le jour de la dépense. Changer le jour ou le type vide ce choix. La liste des dépenses dit l'engin payé.

**`equipmentId` n'est pas envoyé** tant que l'API ne le prend pas : le champ a son propre drapeau, `EXPENSE_EQUIPMENT_READY`.

**À tenir par l'API avant d'ouvrir ce drapeau, sur le web et le téléphone** (tech lead, 12 décembre 2026) :

1. **L'engin fait partie de ce que nomme une clé.** `equipmentId` entre dans la comparaison des renvois (`RecordedExpense`, `sameExpense`, `askedExpense`). La même clé avec un autre engin, ou sans engin, est un conflit (409), jamais un renvoi identique.
2. **L'engin se vérifie après la recherche par clé**, comme `workerId`. Un renvoi identique répond donc 200, même si l'affectation a été changée ou supprimée depuis le premier envoi.
3. **Un seul refus** : 400 `invalid` sur `equipmentId`, avec la même réponse pour un engin inconnu, d'une autre entreprise, d'un autre chantier ou non affecté ce jour-là. Un engin sur une dépense d'un autre type que `fuel` ou `repair` reçoit le même code.
4. **`GET /worksites/:id/expenses/equipment?on=` suit la même règle que l'écriture** : elle ne propose que les engins que l'écriture accepte ce jour-là.

Les tests, par HTTP, sur l'écriture **et** sur cette route :
- entre entreprises : l'engin d'une autre entreprise est refusé comme un id inconnu, et n'est jamais proposé ;
- entre chantiers : un engin de l'entreprise affecté ailleurs ce jour-là est refusé, et n'est pas proposé ;
- le premier et le dernier jour d'affectation sont acceptés, la veille et le lendemain refusés ;
- la même clé : identique (200), avec un autre engin (409), sans engin (409), et identique après la suppression de l'affectation (200).

**Un engin sorti du parc** reste permis pour un jour où il était affecté : la facture d'une réparation arrive souvent après son départ.

**Côté base** : une colonne `expenses.equipment_id`, facultative, avec sa clé composée vers l'engin de la même entreprise (ce qui demande un index unique `(id, organization_id)` sur `equipment`) et un CHECK sur le type. Aucune clé vers l'affectation : elle se supprime ou se raccourcit, et la dépense garde son engin. La migration ajoute seulement.

**Dans le coût** : jusqu'au carnet, une dépense qui nomme un engin compte dans les dépenses du chantier, comme avant. Le jour où la ligne par engin arrive (§11.4), elle y passe et quitte les dépenses : jamais les deux.

### 12.5 Ce qui manque au contrat shared (convenu avec le back)

| # | Manque | Pourquoi | Proposé |
|---|---|---|---|
| 1 | La réponse de `GET /worksites/:id/equipment-logs?from&to` | Elle n'a pas de type, et `IEquipmentLog` ne porte que `equipmentId`. Un lecteur sous `worksite:read` n'a pas forcément `equipment:read` pour nommer l'engin. | `IEquipmentLogPeriod { from, to, machines: { equipmentId, designation, fleetNumber, stays: { from, to }[], previousMeter, logs: IEquipmentLog[] }[] }`. `stays` distingue « pas de relevé » de « pas sur le chantier » ; `previousMeter` donne l'écart du premier jour. **Précisé** : `from` et `to` compris, 92 jours au plus ; `stays` ne porte que les affectations à ce chantier, coupées à la période ; un engin y figure s'il a été affecté pendant la période ou s'il a un relevé ; `previousMeter` est le dernier relevé avant `from`, tous chantiers confondus, la valeur et le jour seulement. |
| 2 | `byLabel` peut être `null` | Un compte supprimé n'a plus de nom : c'est déjà `string \| null` pour la HSE, la paie et les contrats. | `byLabel: string \| null`, le nom lu à la lecture. Dans le refus `alreadyLogged`, `params.byLabel` est alors absent : le texte existe aussi sans nom. |
| 3 | Les calculs de l'écran 1 | Le web et le téléphone doivent donner les mêmes chiffres. | Deux fonctions pures : litres par heure (`null` sans heure de marche) et écart d'horomètre (`null` s'il manque un relevé un des jours entre les deux, §12.1). |
| 4 | Le coût par engin | Aucun type ni route. | `GET /worksites/:id/equipment-costs?from&to`, sous `budget:read`, avec `IWorksiteEquipmentCosts` : les lignes, les restes et les alertes du §12.2. Les alertes sont des codes avec leurs paramètres, jamais des phrases. Le back fixe la forme avec l'API. |
| 5 | `allInclusive` sur l'affectation | Absent des trois types. | Lecture : `allInclusive?: boolean \| null`, omis sans `budget:read` de **toutes** les réponses, celle de l'écriture qui vient de le régler comprise ; `null` = à régler ou sans objet. Écriture : facultatif, absent = inchangé. Deux refus : `allInclusiveRequired` (engin loué) et `allInclusiveNotRented`. |
| 6 | Le nom de l'engin d'une dépense | `IExpense` ne porte que `equipmentId`. | `equipmentLabel?: string \| null`, lu à la lecture, comme `taskLabel` et `workerName`. |
| 7 | Le choix de l'engin d'une dépense | `equipment-day` répond sous `equipment:log` ou `worksite:read`, et la personne qui saisit peut n'avoir que `expense:record`. Une dépense peut aussi dater de plus de 7 jours. | `GET /worksites/:id/expenses/equipment?on=`, sous `expense:record` : `{ id, designation, fleetNumber }[]`, sur le modèle de `expenses/workers`. La même règle que l'écriture : les engins affectés à ce chantier ce jour-là. |
| 8 | Le marqueur « carburant » d'une matière | Prévu au §11.6, absent. | Sans lui, aucun litre de cuve n'a de prix. Il peut suivre l'écran 1, pas l'écran 2. |

**Ordre à respecter pour le 5** : le champ d'abord facultatif, puis le web l'envoie, puis l'API l'exige. Exigé tout de suite, il casserait l'affectation d'un engin loué.

### 12.6 Découpage

1. **Écran 1**, avec les points 1 à 3 du contrat. Il n'attend ni le marqueur ni l'option.
2. **Écran 4**, avec les points 6 et 7.
3. **Écran 3**, avec le point 5.
4. **Écran 2**, avec les points 4 et 8. Il vient en dernier, car il lit tout le reste.

### 12.7 Corriger ou supprimer un relevé (PR à part)

**Décision provisoire (tech lead, 12 décembre 2026)** : la limite de 7 jours vaut pour la **création** seulement. Sous `equipment:log`, un relevé plus ancien se corrige et se supprime. Le back écrit la règle au §3.

- **Un motif** est demandé dès que le relevé a plus de 7 jours, et facultatif avant. Une fonction de shared dit si un jour en demande un, pour que l'écran et l'API comptent pareil. Refus : `reasonRequired` et `reasonTooLong`, sur `reason`.
- **Supprimer un relevé de plus de 7 jours est sans retour**, puisqu'on ne peut plus le refaire. La confirmation le dit, et propose plutôt de corriger.
- L'API garde la trace de chaque correction et de chaque suppression. **Le web ne la montre pas** dans le MVP.

### 12.8 Hors du MVP

**Décision provisoire (tech lead, 12 décembre 2026)** : les relevés d'un engin **sur tous ses chantiers**, dans la fiche du parc. Ils demanderaient une route de plus et une règle sur les chantiers hors de portée.
