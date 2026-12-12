# Coût du chantier, prévisions, alertes (note d'écrans, avant contrat)

> Statut : **proposition**, à relire par le back, le mobile et le tech lead. Références : `02` §3.11 et `05` L6.
>
> Cette note part des écrans. Pour chaque chiffre affiché, elle dit d'où il vient dans ce qui existe déjà, ce qui manque, et qui a le droit de le voir. Le back écrira ensuite la partie contrat de l'API (types, routes, refus) à partir d'elle, comme pour `19`.
>
> Sortie du lot (`05` L6) : « le coût d'un chantier réel correspond à ce que l'entreprise a payé, à l'écart près de ce qui n'a pas été saisi ». La note en tire une règle : chaque écran montre aussi **ce qui n'a pas été saisi**.

## Principes

1. **Un coût est une somme de ce qui a été saisi, au prix du moment.** Le pointage garde le taux du jour, une affectation d'engin garde son tarif, une commande garde son prix unitaire. Rien n'est recalculé aux prix d'aujourd'hui (`03` §5, et le calcul actuel `calculateActualCost`).
2. **Les montants sont des entiers**, dans la plus petite unité de la devise (`packages/shared/src/money`). Les pourcentages sont calculés à l'affichage.
3. **Les calculs purs vont dans `packages/shared`** (`costs/`), réutilisés par l'API et, plus tard, par le mobile.
4. **Un trou de saisie se montre, il ne se cache pas.** Un jour sans taux, un engin sans prix ou une journée non validée sont des nombres affichés à côté du coût, jamais un coût à 0 présenté comme juste. Le calcul actuel le fait déjà pour deux cas (`unratedDays`, `unpricedAssignments`).
5. **Calculé à la lecture** dans cette étape. Il n'y a ni table de coûts ni table d'alertes : on évite ainsi deux vérités. Si la vue direction devient lente, on mettra un cache plus tard (question 9).

## Les postes de coût et leur source

| Poste | Source qui existe | Règle | Ce qui manque |
| --- | --- | --- | --- |
| **Main-d'œuvre** | `timesheets` (présent, heures, mode de paie, taux figé), par tâche via `task_id` | `dayCost` de chaque jour, déjà dans `calculateLaborCost` | Des jours sans tâche (absents, ou plusieurs tâches et aucune choisie) : comptés au chantier, sur une ligne « non affecté ». Les jours non validés sont comptés, et leur nombre est affiché. |
| | `expenses` de type `labor` | une main-d'œuvre payée hors pointage (journaliers) : comptée ici | — |
| | `expenses` de type `advance` | une **avance sur salaire** est déjà dans le pointage : **exclue** du coût, sinon elle compte deux fois (question 2) | — |
| **Matières** | `deliveries` × `purchase_order_lines.unit_price` | quantité **reçue** × prix de la ligne de commande. Ce qui est commandé et pas encore reçu est un **engagement**, affiché à part. Une commande annulée ne compte pas. | **Pas dans le coût actuel** : aujourd'hui, une matière achetée sur bon de commande ne coûte rien au chantier. C'est le premier écart à combler. Les commandes n'ont pas de tâche : les matières sont au chantier, pas à la tâche (question 4). |
| | `expenses` de type `materials` | un achat sans bon de commande (caisse, carte) | Le risque de double compte (bon de commande **et** dépense pour le même achat) est traité à la question 3. |
| **Engins** | `equipment_assignments.cost`, tâches via `task_equipment` | le coût figé à l'affectation (`calculateEquipmentCost`) | Aujourd'hui, toute la période réservée est comptée, jours à venir compris. Pour un « coût à date », il faut séparer le **consommé** (jours passés) de l'**engagé** (question 5). |
| | `expenses` de type `fuel`, `rental`, `repair`, `equipment` | gasoil, location ponctuelle, réparation | En attendant L7 (gasoil par engin), ces dépenses sont au chantier, ou à la tâche si la dépense en a une. |
| **Sous-traitance** | `expenses` de type `subcontracting` | ce qui a été payé | Le montant dû et les travaux confiés arrivent en L7. D'ici là, ce poste ne montre que les paiements. |
| **Divers** | `expenses` de type `other` | — | — |

Une **dépense annulée** ne compte pas, comme aujourd'hui. Une dépense dont la tâche a été retirée du planning va sur la ligne « non affecté ».

## Ce que la note ajoute aux sources : le budget et la valeur produite

- **Budget du chantier** : aujourd'hui, un seul nombre (`worksites.total_budget`), sans postes ni tâches.
- **Budget par tâche** : **manque**. Il existe seulement les besoins en matières d'une tâche (`task_materials` : quantité × prix unitaire facultatif), soit un budget « matières » partiel. Décision provisoire à la question 1.
- **Valeur produite** (ce que le travail fait rapporte) : **existe**. Ce sont les quantités faites (`quantity_entries`, moins les corrections) × prix unitaire du bordereau (`contract_items.unit_price`), par tâche via `task_contract_items`. Elle donne la **marge à date** (valeur produite − coût à date).
- **Montant du marché** : Σ `contract_quantity` × `unit_price` des articles du bordereau (hors articles supprimés). Il donne la **marge attendue** (montant du marché − coût prévu en fin de chantier).

## Les écrans

### 1. Tableau de bord du chantier (remplace l'écran « Coûts » actuel)

Sous `budget:read` sur ce chantier.

- **Coût à date**, par poste (cinq cartes) et en total, contre le budget : montant, écart, et part consommée.
- **Engagé, pas encore coûté** : commandes non reçues, et jours d'engins à venir. Ces montants sont à part, jamais additionnés au coût à date.
- **Marge à date** et **marge attendue**, si le chantier a un bordereau. Sinon, ces deux cartes ne s'affichent pas : rien n'est affiché à 0.
- **Prévision de fin** : la date prévue contre la date du planning, et le coût prévu contre le budget (méthode à la question 6). Une prévision bâtie sur moins de 10 % d'avancement est marquée **« fragile »**.
- **Alertes du chantier**, les plus graves en premier (section Alertes).
- **Ce qui n'a pas été saisi** : jours sans taux, engins sans prix, jours non validés, dépenses et jours sans tâche. Chaque ligne mène à l'écran où le compléter.

### 2. Budget contre réel par tâche

Sous `budget:read` ; la saisie du budget sous `budget:manage`.

- L'arbre du planning (lots, tâches), avec par ligne : budget, coût à date, écart, avancement (`progress`), coût prévu en fin de tâche.
- Les postes se déplient par ligne. Les matières y figurent seulement par leur budget (`task_materials`), puisque leur coût réel est au chantier (question 4).
- Une ligne **« non affecté »** reprend le coût qui n'a pas de tâche.
- Un parent est la somme de ses enfants.
- Le budget d'une tâche se saisit ici (question 1).

### 3. Alertes

Pas de « centre d'alertes » à part dans cette étape. Chaque alerte est calculée à la lecture et montrée sur le tableau de bord du chantier ; la vue direction les compte.

| Alerte | Calcul | Qui la voit |
| --- | --- | --- |
| **Dépassement** | coût à date > budget, d'une tâche, d'un poste ou du chantier ; **pré-alerte à 90 %** | `budget:read`, route des montants |
| **Dérive** | part du budget consommée > avancement + 10 points (on dépense plus vite qu'on n'avance) | `budget:read`, route des montants |
| **Retard** | date de fin prévue > fin du planning ; ou tâche dont la fin du planning est passée sans être à 100 % | `worksite:read` (aucun montant) |
| **Surconsommation** | quantité reçue d'une matière sur le chantier > Σ des besoins des tâches (`task_materials`) pour cette matière | `purchase:read` sur le chantier, route des grandeurs, en quantité seulement |
| **Contrôle manquant** | tâche de contrôle (`is_control`) dont le début du planning est passé, sans avancement | `worksite:read` |
| **Contrôle refusé** | **manque** : aucun modèle ne porte un refus de contrôle aujourd'hui (question 8) | — |

Les seuils (90 %, 10 points) sont **fixes** dans cette étape, en constantes de `shared`. Les rendre paramétrables relève de `05` L6, plus tard (question 7).

« Le jour même » (`02` §3.11) : comme tout est calculé à la lecture, l'alerte apparaît dès que la saisie qui la déclenche est faite. Une **notification** (email, push) demandera une tâche quotidienne et un sujet de notification. Elle viendra dans une étape suivante (question 7).

### 4. Vue direction

Sous `budget:read`, **chantier par chantier** : la vue ne liste que les chantiers où la personne a ce droit, et ses totaux ne portent que sur eux. On ne voit jamais un total qui inclurait un chantier hors de sa portée.

- Une ligne par chantier en cours : budget, coût à date, part consommée contre avancement, marge attendue, date de fin prévue contre le planning, nombre d'alertes.
- Tri par défaut : **les chantiers les plus à risque d'abord** (dépassement, puis dérive, puis retard).
- En tête, les totaux des chantiers listés.
- Une ligne mène au tableau de bord du chantier.

Chemin web proposé : `/costs` pour le chantier courant ; la vue direction dans le menu principal, hors chantier (`/direction`).

**Sur le téléphone** (décision provisoire du tech lead, 12 décembre 2026) : la même vue, depuis le menu, sous le même droit et avec les mêmes règles de tri et de total.

- En ligne seulement : aucun montant gardé sur le téléphone. Sans réseau, l'écran le dit et ne montre pas d'ancien montant.
- Application quittée, écran fermé ou réseau perdu : les montants sortent de la mémoire. Au retour, les droits sont relus, puis les montants.
- Un chantier n'est montré que si la personne a `worksite:read` **et** `budget:read` dessus, comme dans l'API.
- Lecture seule, ni partage ni export. La capture d'écran n'est pas bloquée pour le MVP.

**La liste des applications récentes du téléphone** (décision provisoire du tech lead, 12 décembre 2026) : elle ne montre aucun écran de Chantia, dans toute l'application et pas seulement sur les montants.

- **Android 13 et plus** : le système n'en garde pas d'image (`setRecentsScreenshotEnabled(false)`, posé à la construction par `plugins/with-recents-cover.js`). La personne peut toujours faire une capture.
- **Avant Android 13** : rien n'est fait, et l'image de l'écran y reste visible. Le seul réglage possible interdirait aussi les captures.
- **iOS** : un cache uni couvre l'application dès qu'elle n'est plus active, et disparaît au retour (`AppCover`). Ce qui est dessous reste en place : rien de saisi n'est perdu.
- Les coûts d'un chantier sortent de la mémoire dès que leur écran se ferme, comme la vue direction.

## Les droits : qui voit les coûts et les salaires

- **Tout montant** (coût, budget, marge, prévision en argent, taux) est sous **`budget:read` sur le chantier**. C'est déjà la règle du bordereau (les prix) et du pointage (la paie n'est montrée qu'avec `budget:read`).
- **Deux points de lecture distincts côté API** (décision du tech lead, sur la position du mobile) :
  - **les grandeurs physiques**, sous `worksite:read` (et `purchase:read` pour les matières) : avancement, dates prévues, retards, contrôles manquants, quantités reçues contre besoins ;
  - **les montants**, sous `budget:read` : coûts, budgets, engagements, marges, prévision en argent, alertes financières.

  **Jamais une réponse unique avec des champs masqués selon le rôle.** Sans `budget:read`, la route des montants répond 403 ; celle des grandeurs ne contient aucun montant, pour personne.
- **Les alertes financières** (dépassement, pré-alerte, dérive, marge) ne vont **jamais**, ni à l'écran ni en notification, à qui n'a pas `budget:read` sur le chantier. Elles sont servies par la route des montants seulement.
- **Rien en dinars dans ce qui est gardé hors réseau**, sur aucun appareil : aucun montant de ces routes n'est écrit dans le stockage du téléphone ni du navigateur.
- **Le chef de chantier** n'a pas `budget:read` (`role-permissions.ts`) : il ne voit ni coûts ni salaires. Il voit les alertes sans argent : retard, contrôle manquant, et la surconsommation **en quantité** (« 42 t de grave reçues pour 35 t prévues »), jamais en dinars.
- **Les salaires** : un coût de main-d'œuvre par tâche révèle la paie d'un ouvrier seul sur sa tâche. Ce n'est pas une fuite nouvelle, puisque qui a `budget:read` voit déjà les taux du pointage. Mais l'écran n'affiche **jamais le détail par ouvrier** ; le pointage reste le seul endroit où on le voit.
- **Les intervenants extérieurs** : aucun accès aux coûts, même avec un profil qui contiendrait `budget:read` (même règle que le pointage, « always for an outside party »).
- **Le budget** se saisit sous **`budget:manage`** sur le chantier (déjà dans le catalogue).

## Questions ouvertes (décisions provisoires)

1. **Budget par tâche : quelle forme ?** Provisoirement : un montant **par tâche et par poste** (5 montants au plus), facultatif. La saisie est préremplie pour les matières à partir de `task_materials`, quand le prix unitaire y est.
   - Si au moins une tâche a un budget, le budget du chantier est la somme ; sinon, c'est `total_budget`, qui devient un budget « sans postes ».
   - **Sur une ligne basse seulement** (décision provisoire du tech lead, 2026-12-07) : un `PUT` sur une ligne qui a des enfants répond 400 `budgetOnParent`. Un parent est la somme de ses enfants ; le chantier, la somme des budgets saisis. Rien n'est compté deux fois.
   - **Une ligne qui reçoit des enfants après avoir eu un budget** : ce budget reste compté, une seule fois, et la ligne porte `budgetOnParent: true` pour que l'écran invite à le reporter sur les enfants.
   - **Au niveau d'une tâche, les matières sont hors du budget, de l'écart et de la prévision** : leur coût reste au chantier (question 4). Leur budget reste visible dans le poste matières de la tâche et compte au niveau du chantier.
   - L'import du budget depuis un tableur est pour plus tard.
2. **Les avances sur salaire** (`advance`) : provisoirement exclues du coût, car déjà payées dans le pointage. Elles restent visibles dans les dépenses.
3. **Double compte entre une dépense `materials` et une commande** : provisoirement, on compte les deux. Le formulaire de dépense dira « achat **sans** bon de commande », et une alerte « possible double compte » signale une dépense `materials` de même montant qu'une livraison du même jour (à valider : utile, ou trop de bruit ?).
4. **Les matières par tâche** : les commandes et les livraisons n'ont pas de tâche. Provisoirement, le coût matières reste **au chantier**. Par tâche, on montre seulement le budget matières. Affecter une livraison à une tâche (ou une sortie de stock) relève de L5b.
5. **Engins : coût à date ou engagement ?** Provisoirement : le coût à date compte les **jours passés** de chaque affectation, au prorata de son coût figé. Les jours à venir sont « engagés ». Le prorata se fait dans `shared`, sur le calendrier, comme `equipmentCostOverPeriod`. À confirmer par le back : la tarification au mois se prête-t-elle au prorata journalier ?
6. **Méthode de prévision** : provisoirement, **au rythme actuel**, tâche par tâche.
   - **Date** : début réel ou du planning + temps écoulé × 100 / avancement.
   - **Coût en fin de tâche** : coût à date / avancement × 100.
   - Une tâche sans avancement garde son budget et sa date du planning.
   - **Jamais sous le coût à date**, pour la tâche comme pour le chantier : à 0 %, la prévision est le budget, mais pas moins que ce qui est déjà dépensé.
   - Le chantier prend la date la plus tardive et la somme des coûts, plus la ligne « non affecté » telle quelle.
   - Sous 10 % d'avancement, la prévision est marquée « fragile ».
7. **Seuils et notifications** : seuils fixes (90 %, 10 points) dans cette étape. Pas de notification : l'alerte est vue à l'écran. Seuils par entreprise et notification quotidienne à l'étape suivante.
8. **Contrôle refusé** : aucun modèle ne le porte. Provisoirement, seule l'alerte « contrôle manquant ». Le refus suivra le modèle des contrôles (PV, réserves : `02` §3.15).
9. **Performance de la vue direction** : calculée à la lecture, avec une requête agrégée par source pour tous les chantiers listés (pas une requête par chantier). Un cache viendra seulement si une mesure le justifie.
10. **Le mobile** (décidé, sur la position du mobile) : **rien de financier sur le téléphone** dans cette étape. Le chef y voit des grandeurs physiques (retard, contrôle manquant, surconsommation en quantité), lues sur la route des grandeurs. Le conducteur est renvoyé au web pour les montants. **Révisé depuis** : les coûts d'un chantier et la vue direction se lisent sur le téléphone, en ligne seulement et sous `budget:read` (§4).

## Contrat de l'API

Écrit par le back à partir de cette note. Types : `packages/shared/src/interfaces/cost-report.interface.ts` ; énumérations : `enums/cost.enums.ts` ; règles pures : `costs/cost-rules.ts`.

### Deux lectures, jamais une réponse à champs masqués

| Route | Droit | Réponse |
| --- | --- | --- |
| `GET /worksites/:worksiteId/figures` | `worksite:read` | `IWorksiteFigures` : **aucun montant**, pour personne |
| `GET /worksites/:worksiteId/finances` | `worksite:read` + `budget:read` | `IWorksiteFinances` |
| `GET /worksites/:worksiteId/finances/tasks` | `worksite:read` + `budget:read` | `ITaskFinance[]`, la ligne « non affecté » comprise (`taskId: null`) |
| `PUT /worksite-tasks/:taskId/budget` | `budget:manage` | `ITaskBudgetUpdate` → `ITaskFinance` ; 409 `budgetChanged` si la version a changé |
| `GET /finances/worksites` | `budget:read` chantier par chantier | `IWorksiteFinanceSummary[]` : seulement les chantiers où la personne a ce droit, et rien d'autre dans les totaux |

- **La route des grandeurs** : un bloc par droit. Ses blocs :
  - `plan`, toujours présent, comme le planning lui-même (`GET /worksites/:id/plan` est sous `worksite:read`) : avancement, dates prévues, retards, contrôles manquants ;
  - `materials`, sous `purchase:read` sur le chantier : quantités reçues contre besoins, surconsommation. Ce qu'on a reçu, ce sont des achats ;
  - pourquoi pas `plan:read` ni `material:read` (décision provisoire du tech lead, 2026-12-07) : ce sont des permissions d'**entreprise**, celles des catalogues (bibliothèque de plans, catalogue de matières), pas des droits sur un chantier. Un chef sans accès aux catalogues aurait perdu les blocs ;
  - `gaps`, en nombres, **absent pour un intervenant extérieur** : ce qui reste à saisir ne regarde que l'entreprise (décision provisoire du tech lead) :
    - `unvalidatedDays` compte des **dates** : une journée de douze ouvriers non validée est **un** jour à valider ;
    - `unassignedDays` compte des **journées-ouvrier** travaillées sans tâche ;
    - `unassignedExpenses` compte les dépenses non annulées sans tâche (une tâche qui a des dépenses ne peut pas être supprimée).

  **Un bloc sans son droit est absent** de la réponse : ni `null`, ni vide. Un ouvrier qui n'a que `worksite:read` reçoit `plan` et `gaps`.
- **La route des montants** : sans `budget:read` sur le chantier, 403. Un intervenant extérieur reçoit 403, toujours, quel que soit son profil. Elle porte aussi les alertes financières (dépassement, pré-alerte, dérive), et nulle part ailleurs.
- **Ce que `budget:read` montre du planning** (décision provisoire, tech lead) : sur les lignes de la route des montants et de la vue direction, la personne voit le libellé et l'avancement de chaque tâche (`ITaskFinance`), ainsi que l'avancement, la fin du planning, la fin prévue et le risque de retard d'un chantier (`IWorksiteFinanceSummary`). **Rien d'autre du planning** sur ces routes : l'arbre complet, les contrôles et les alertes du bloc `plan` sont sur la route des grandeurs, sous `worksite:read`.
  - **Pourquoi** : la dérive compare la part du budget consommée à l'avancement, et la prévision en argent se calcule sur l'avancement. Les retirer laisserait des montants sans leur sens.
- **Refus communs** : un chantier hors de portée, ou d'une autre entreprise, répond 404, partout.
- **Aucun montant hors réseau** : rien de ces routes n'est gardé sur un appareil.
- **Aucun montant dans les grandeurs.** Un test de type échoue à la compilation si un champ de `IWorksiteFigures`, à n'importe quelle profondeur, contient `amount`, `cost`, `price`, `budget`, `margin`, `rate`, `value`, `pay`, `wage` ou `salary`. L'API ajoutera le même contrôle sur la réponse réelle en intégration (`moneyKeysIn`).

### Les règles, dans `shared/costs`

- **Postes** (`postOfExpense`) :
  - `labor` va à la main-d'œuvre ;
  - `materials` aux matières ;
  - `equipment`, `fuel`, `rental` et `repair` aux engins ;
  - `subcontracting` à la sous-traitance ;
  - `other` aux divers ;
  - `advance` n'est compté **nulle part** (question 2).
- **Engins à date** (`equipmentCostToDate`), réponse à la question 5 :
  - le coût d'une affectation est déjà calculé **jour par jour**, même au mois (`equipmentCostOverPeriod`) ;
  - le coût à date est donc ce même calcul jusqu'à aujourd'hui, sur la tarification figée sur l'affectation ;
  - l'engagé est le coût stocké moins le coût à date : les deux redonnent exactement le coût stocké.
- **Matières** : le coût vient des livraisons (#260). L'engagé (`purchasesCommitted`) est (commandé − reçu) × prix de la ligne, pour les commandes ni annulées ni soldées.
- **Prévision** (`taskForecast`), selon la question 6 :
  - la fin prévue est le début plus le temps écoulé × 100 / avancement ;
  - le coût prévu est le coût à date × 100 / avancement ;
  - sans avancement, la tâche garde sa fin du planning et son budget ;
  - sous `FRAGILE_PROGRESS` (10 %), la prévision est « fragile ».
- **Alertes sans argent** :
  - **retard** (`isLate`) : la fin prévue dépasse la fin du planning, ou la fin du planning est passée avant 100 % ;
  - **contrôle manquant** (`isControlMissing`) : début du planning passé, avancement nul ;
  - **surconsommation** (`overconsumption`) : comparée **dans une seule unité**, celle de la matière du catalogue. Si l'unité reçue diffère, la ligne est `comparable: false` et ne déclenche aucune alerte. Une matière reçue dans deux unités donne **une ligne par unité** (décision provisoire) : aucune conversion, et seule la ligne dans l'unité du catalogue est comparée aux besoins.
- **Alertes en argent** (`financeAlerts`) :
  - dépassement au-dessus du budget ;
  - pré-alerte à partir de `OVERRUN_WARNING_PERCENT` (90 %) ;
  - dérive au-delà de l'avancement + `DRIFT_POINTS` (10). Pas de dérive sur un poste, qui n'a pas d'avancement.

### Ce que le contrat change à la note

- **« Livraisons sans prix »** est retiré de « ce qui n'a pas été saisi » : le prix d'une ligne de commande est obligatoire.
- **Question 3, double compte** : on compte toujours les deux. L'alerte « même montant, même jour » n'est **pas** dans le contrat : une livraison n'a pas de total stocké, et une dépense paie souvent plusieurs livraisons. À la place, plus tard, un `purchase_order_id` facultatif sur une dépense l'exclura du coût.

## Découpage proposé

1. **Note** (celle-ci), relue, puis **contrat** par le back : types (les grandeurs d'un côté, les montants de l'autre, avec leurs alertes respectives), routes, refus, et les calculs purs de `shared/costs` (postes, prorata des engins, prévision, alertes), avec leurs tests. Un test de contrat vérifie qu'aucun type de la route des grandeurs ne porte de montant.
2. **API** :
   - les sources qui manquent au calcul : livraisons × prix, exclusion des avances, prorata des engins ;
   - le budget par tâche (table et routes) ;
   - les routes de lecture : chantier, tâches, direction.
3. **Web** : tableau de bord du chantier, puis budget contre réel par tâche, puis vue direction.
4. **Plus tard** : seuils par entreprise, notifications, matières par tâche (L5b), gasoil et sous-traitants (L7), écran mobile.
