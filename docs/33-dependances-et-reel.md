# Planning piloté : dépendances, jalons, dates réelles, retard qui se propage (note de conception)

Statut : **proposition du front, à valider par le tech lead, puis à relire par le back pour l'API.**
Rien n'est codé. Inventaire des écarts du MVP, points B3 et B4 ; docs/02 §3.3.

## 1. Ce que le conducteur doit pouvoir faire

1. Dire que « la couche de base ne commence que trois jours après la fin du compactage » : une
   **dépendance fin → début, avec un décalage**.
2. Poser des **jalons** : « réception de la couche de forme », « ordre de service de démarrage ».
3. Voir sur le Gantt, ligne par ligne, **le prévu et le réel** : quand la tâche a vraiment
   commencé, où elle en est, et quand elle finira au rythme actuel.
4. Voir **le retard d'une tâche se reporter sur celles qui en dépendent**, jusqu'à la fin du
   chantier, et savoir quelles tâches la commandent (chemin critique).

Ce que le planning ne fait jamais : **recaler tout seul les dates prévues.** Le prévu est
l'engagement, il ne bouge que par une action du conducteur. Le retard propagé est une
**prévision**, montrée à côté.

## 2. Ce qui existe

- `worksite_tasks` : trois niveaux, `planned_start`/`planned_end` (date), `progress`,
  `completed_at` (posé par trigger au passage à 100 %), `is_control`, `requalify`.
- `taskForecast` (shared, `costs/cost-rules.ts`) : fin prévue au rythme actuel, **partie de
  `plannedStart`**. Une tâche commencée avec dix jours de retard compte dix jours où personne n'y
  travaillait : son rythme paraît plus lent qu'il n'est, et sa fin est prévue **trop tard**.
  À l'inverse, une tâche commencée en avance paraît plus rapide, et sa fin est prévue trop tôt.
  C'est le premier défaut que les dates réelles corrigent.
- `isLate` et `isControlMissing` donnent les alertes `late` et `controlMissing` du tableau de
  bord (`IPlanFigures.alerts`), jamais affichées sur le planning lui-même.
- Le Gantt web montre le prévu et la fin contractuelle ; le mobile lit le planning (docs/24).

## 3. Décisions proposées

### 3.1 Dépendances

- **Une seule sorte au MVP : fin → début** (FS), avec un **décalage en jours calendaires**,
  négatif possible (chevauchement : « le bicouche commence 2 jours avant la fin de
  l'imprégnation »). Début → début et fin → fin viendront si le terrain les demande ; la
  colonne `kind` existe dès maintenant pour ne pas migrer la table plus tard.
- **Entre lignes du bas seulement** (celles qui n'ont pas d'enfants). Une phase n'a pas de
  durée à elle, elle prend celle de ses lignes ; la lier rendrait le calcul ambigu.
  Ajouter une ligne sous une ligne liée est refusé, 409 `taskHasLinks`, comme pour une ligne
  liée au bordereau qui doit rester du bas. L'écran le dit et propose d'ajouter à côté.
  **L'ajout d'une ligne sous une autre prend le même verrou du chantier** (`SELECT … FOR
  UPDATE`), puis vérifie `taskHasLinks` dans la transaction. Un test d'intégration lance les
  deux en parallèle (lier une ligne, lui ajouter un enfant) : jamais une phase liée à la fin.
- **Même chantier**, garanti par la clé (FK composées sur `(id, organization_id,
  worksite_id)`, comme `control_checks`).
- **Pas de cycle** : vérifié par l'API dans la transaction qui ajoute le lien, le planning du
  chantier verrouillé (`SELECT … FOR UPDATE` sur la ligne du chantier), avec la fonction
  pure de shared `linkMakesCycle`. La base ne sait pas le vérifier par un CHECK.
- **Jours calendaires, sans calendrier de travail** (décision provisoire). Le vendredi
  après-midi, les fêtes et les intempéries viendront avec le journal (§3.15) : un calendrier
  par chantier changera le calcul, pas le contrat.
- Supprimer une ligne supprime ses liens (`ON DELETE CASCADE`). La confirmation de
  suppression (docs/22) dit « et N liens ».

### 3.2 Jalons

- Une ligne du bas marquée `isMilestone` : **une date, pas de durée** (`plannedStart =
  plannedEnd`, ou les deux vides).
- Son avancement vient de la case « fait » (`progressBy: 'done'`, docs/27) : ni quantité, ni
  pourcentage. **Un jalon n'est pas un contrôle** : les deux à la fois sont refusés.
- Il se lie comme une tâche : « réception de la couche de forme » → « couche de base ».

### 3.3 Dates réelles

- **Calculées, jamais saisies au MVP.**
  - `actualStart` : le premier jour où la ligne a reçu un fait. C'est le plus tôt de quatre
    sources :
    - un pointage présent sur elle (`timesheets.date`, `present = true`) ;
    - une quantité (`quantity_entries.done_on`, par ses articles) ;
    - un contrôle (`control_checks.checked_at`) ;
    - une case « fait » (`task_completions.at`, `kind = 'done'`).

    Un pourcentage saisi avant (docs/27) n'a pas de date : il ne compte pas, ni la case
    « fait » reprise de lui, sans auteur. Une quantité corrigée à 0 ne compte pas non plus, ni
    un présent corrigé en absent : c'est le fait restant le plus ancien qui donne le jour.
  - `actualEnd` : le jour de `completed_at` (déjà posé par trigger), vide tant que la ligne
    n'est pas à 100 %. Une ligne retouchée après ses 100 % ne commence jamais après sa fin.
  - **Jour du chantier** : les horodatages (`control_checks.checked_at`,
    `task_completions.at`, `completed_at`) sont ramenés au jour d'Africa/Tunis, la référence
    de `siteToday`, avant d'être comparés aux jours. Test : un contrôle à 23 h 30 UTC compte pour le jour
    suivant à Tunis.
- **Un intervenant extérieur ne les reçoit pas** (décision provisoire du 2026-12-12, au PO de
  trancher) : `actualStart` et `actualEnd` sont `null` pour lui. Montrer à un maître d'ouvrage le
  départ réel de chaque ligne, à côté du prévu, est un choix commercial : facile à ouvrir plus
  tard, difficile à retirer. La fin prévue, l'avancement et les alertes restent calculés de la
  même façon pour tous.
  - Limite connue : la fin prévue par ligne et l'avancement laissent deviner à peu près le
    départ réel. Si le PO veut le garder interne, la fin prévue par ligne se décide avec.
- Lues dans la requête du planning, par **une requête groupée par source**
  (`MIN(date) … GROUP BY task_id`), jamais ligne par ligne.
  - **Chaque requête est bornée au chantier** (`WHERE organization_id = … AND worksite_id =
    …`), sur un index nommé au §5. Avant la migration, les contrôles et les cases « fait » se
    lisent par l'index de l'entreprise.
  - **Plusieurs chantiers lus ensemble** (vue direction) : pointages et quantités sont groupés
    aussi par chantier, et seuls ceux du chantier de la ligne comptent. La fin prévue y est la
    même que sur la page du chantier.
  - **Test de coût** par `work.steps`, sur un planning de 0, 1 puis N lignes : le nombre de
    lectures est le même (une par source, quatre au plus), quel que soit N. Sans chrono, sauf
    le garde-fou large de 2 000 ms.
- **`taskForecast` part de `actualStart`** quand il existe, de `plannedStart` sinon. C'est le
  correctif du défaut du §2. Il est livré dans une PR à part, avec ses tests de non-régression.

#### Ce qui bouge pour un chantier existant

Les chiffres touchés : `ITaskFigure.forecastEnd`, `IPlanFigures.forecastEnd`, les alertes
`late` du tableau de bord, la fin prévue du résumé financier (`finance-summary`), et
l'estimation des pénalités de retard (`latePenalty`, docs/28), qui part de cette fin.

| Ligne | Avant | Après |
|---|---|---|
| Pas commencée (avancement 0) | fin prévue | **inchangé** |
| Avancement sans aucun fait daté (pourcentage repris, docs/27) | part du début prévu | **inchangé** (pas de `actualStart`, repli sur `plannedStart`) |
| Commencée le jour prévu | part du début prévu | **inchangé** (même jour de départ) |
| Commencée en retard | part du début prévu : rythme sous-estimé, fin **trop tard** | **plus tôt** ; une alerte `late` peut tomber, les pénalités estimées baissent |
| Commencée en avance | part du début prévu : rythme surestimé, fin **trop tôt** | **plus tard** ; une alerte `late` peut apparaître, les pénalités estimées montent |
| Pas de début prévu, mais des faits | pas de prévision | une prévision, à partir du premier fait |

Tests de non-régression, dans shared :
- une tâche commencée à l'heure donne **exactement** la même `forecastEnd` qu'avant ;
- une tâche pas commencée, et une tâche sans fait daté, aussi ;
- une tâche commencée trois jours en retard finit **plus tôt** qu'avant, et une tâche commencée
  en avance **plus tard**, du nombre de jours que donne son rythme réel. Par exemple, une tâche
  prévue à partir du 1er et à 40 % le 10 était prévue pour le 25. Commencée le 4, elle l'est pour
  le 21 ; commencée le 26 novembre, pour le 2 janvier.

**Pénalités de retard** (`latePenalty`, docs/28) : elles partent de cette fin, donc elles suivent le
même sens. Elles **baissent** pour une tâche commencée en retard, dont le rythme réel est meilleur
qu'il ne paraissait, et **montent** pour une tâche commencée en avance. Un chantier qui a démarré
tard voit donc ses pénalités estimées diminuer à l'arrivée des dates réelles : ce n'est pas une
erreur, c'est l'ancienne estimation qui était trop pessimiste.
- Une date de début saisie à la main (« commencé avant l'application ») reste une question
  ouverte, §6.

### 3.4 Le retard qui se propage

Une fonction pure de shared, `expectedSchedule(tasks, links, today)`, la même pour l'API, le
web et le mobile. **Passe avant** sur les lignes du bas, dans l'ordre topologique :

- **Finie** : début et fin réels.
- **Commencée** : début réel ; fin = `taskForecast`, jamais avant aujourd'hui.
- **Pas commencée** : début attendu = le plus tard de
  - son début prévu,
  - aujourd'hui, si son début prévu est passé,
  - pour chaque prédécesseur, sa fin attendue + 1 + décalage.

  Sa **durée prévue est gardée**, et la fin attendue en découle.

Elle rend pour chaque ligne `expectedStart`, `expectedEnd` et `slipDays` (fin attendue moins
fin prévue, en jours ; jamais négatif au MVP). Les phases prennent le plus tôt et le plus tard
de leurs lignes, comme aujourd'hui. La fin attendue du chantier est la plus tardive.

**Passe arrière** pour la marge totale (`totalFloat`) de chaque ligne du bas, contre la fin
attendue du chantier. Marge nulle : la ligne est **critique**, c'est elle qui commande la fin.

Lignes sans dates : hors du calcul ; leurs liens ne propagent rien. L'écran le dit, sans
inventer de date.

### 3.5 Alertes

Calculées, jamais stockées : aucune migration pour elles.

- `late` (existe) garde sa règle, mais avec la fin attendue.
- **`notStarted`** : début prévu passé, aucun fait sur la ligne (docs/02 : « tâche non
  commencée à sa date »).
- **`pushed`** : ligne pas commencée dont la fin attendue dépasse la fin prévue **à cause
  d'un prédécesseur**. Elle nomme ce prédécesseur (`causeTaskId`) : c'est l'« impact sur les
  tâches qui en dépendent ».

Toutes nomment une ligne de planning, jamais une personne (docs/26).

### 3.6 Le Gantt

- **Deux traits par ligne** : le prévu, fin et clair ; l'attendu en dessous, plein jusqu'à
  l'avancement, hachuré au-delà, rouge quand `slipDays > 0`. Avec le texte « +4 j » au bout,
  pour qui ne voit pas la couleur.
- **Jalon** : un losange à sa date, plein quand il est fait.
- **Liens** : des flèches de la fin du prédécesseur au début du successeur, en coude. En arabe,
  le temps va de gauche à droite comme en français, comme les plannings imprimés du chantier et
  le Gantt déjà en service : seul l'arbre des lignes passe à droite. Les flèches suivent l'axe du
  temps, donc vont aussi de gauche à droite. Le texte reste en arabe (la phrase, « +23 ن »).
- **Critique** : un liseré sur les lignes à marge nulle, et le filtre « Chemin critique ».
- **Lecteur d'écran** : chaque ligne dit « prévu du … au …, attendu au …, 4 jours de retard,
  après "Compactage" » ; les flèches ne sont pas lues, la phrase suffit.
- **Créer un lien** : dans le mode édition (docs/22), « Après… » sur une ligne du bas, qui
  ouvre une liste des lignes du bas du chantier. Il n'y a pas de glisser-déposer au MVP : il est
  inaccessible au clavier et peu fiable au doigt. Le décalage est un champ en jours.
- **Mobile** (docs/24, lecture) : « +4 j » et « après "Compactage" » sur la ligne ; pas
  d'édition des liens.

## 4. Contrat de shared proposé

### 4.1 Lecture

```ts
// worksite-plan.interface.ts
export interface IWorksiteTask {
  // … l'existant
  /** Optionnels tant que l'API ne les envoie pas, puis requis (même chemin que `progressBy`). */
  isMilestone?: boolean;
  /** Le premier jour d'un fait sur la ligne ; `null` : pas commencée. Calculé, jamais saisi. */
  actualStart?: string | null;
  /** Le jour où elle est passée à 100 % ; `null` : pas finie. */
  actualEnd?: string | null;
}

export enum TaskLinkKind { FINISH_START = 'finish_start' }

export interface ITaskLink {
  id: string;
  predecessorId: string;
  successorId: string;
  kind: TaskLinkKind;
  /** Jours calendaires, négatif = chevauchement. */
  lagDays: number;
}

export interface IWorksitePlan {
  tasks: IWorksiteTask[];
  /** Optionnel tant que l'API ne l'envoie pas. */
  links?: ITaskLink[];
}

export const TASK_LINK_LAG_MIN = -60;
export const TASK_LINK_LAG_MAX = 365;
```

### 4.2 Écriture (`worksite:manage` sur le chantier, comme l'édition du planning)

| Action | Route | Réponse |
|---|---|---|
| Lier | `POST /worksites/:worksiteId/plan/links { predecessorId, successorId, lagDays, kind? }` | 201 `{ id }` |
| Changer le décalage | `PATCH /task-links/:id { lagDays }` | 204 |
| Délier | `DELETE /task-links/:id` | 204 |
| Jalon | `POST …/plan/tasks { …, isMilestone? }` et `PATCH /worksite-tasks/:id { isMilestone }` | inchangé |

`IUpdateWorksiteTask` gagne `isMilestone?: boolean`. Un lien d'un autre chantier ou d'une autre
entreprise : 404, comme une ligne inconnue.

**Jamais un 500 sur une course.**
- **Ajout d'un lien** : l'API verrouille le chantier, puis relit les deux lignes **dans la
  transaction**. Une ligne absente donne 404, avant toute écriture.
- **Filet de sécurité** : une violation de clé étrangère (`23503`, Prisma `P2003`) est traduite
  en 404, et une violation de l'unicité de la paire (`23505`, `P2002`) en 409 `linkExists`.
- **Tests d'intégration** : deux requêtes en parallèle (supprimer la ligne, et la lier) ne
  donnent jamais de 500.

### 4.3 Refus, ajoutés à `PLAN_EDIT_ERRORS`

| Code | Statut | Quand |
|---|---|---|
| `linkSelf` | 400 | prédécesseur = successeur |
| `linkLagRange` | 400 | décalage hors bornes |
| `linkNotLeaf` | 409 | une des deux lignes a des lignes en dessous |
| `linkExists` | 409 | ce lien existe déjà |
| `linkCycle` | 409 | le lien fermerait une boucle ; `params.path` : les 20 premiers libellés de la boucle, et `params.truncated: true` au-delà, pour que l'écran dise « … » |
| `linkLimit` | 409 | le chantier a déjà 2 000 liens (§8, condition 7) |
| `taskHasLinks` | 409 | ajouter une ligne sous une ligne liée |
| `worksiteCompleted` (existe) | 409 | créer, modifier ou supprimer un lien, ou poser un jalon, sur un chantier terminé (`completed`). Même règle que l'édition du planning. « Archivé » n'existe pas. Un chantier `suspended` garde son planning modifiable, comme aujourd'hui |
| 404 (comme une ligne inconnue) | 404 | une des deux lignes supprimée entre la lecture et l'écriture, ou un lien déjà parti avec sa ligne (`PATCH`/`DELETE`) |
| `milestoneHasDuration` | 400 | jalon avec deux dates différentes |
| `milestoneIsControl` | 409 | jalon et contrôle à la fois |
| `milestoneMeasured` | 409 | jalon avec quantité ou articles du bordereau |

### 4.4 Chiffres

- `ITaskFigure` gagne `expectedStart`, `expectedEnd`, `slipDays`, `totalFloat` et `critical`.
  `forecastEnd` reste, égal à `expectedEnd`, pour les applications installées.
- `FigureAlertKind` gagne `notStarted` et `pushed` ; `IFigureAlert` gagne
  `causeTaskId: string | null`.
- **Ces champs arrivent avec la lecture des liens dans l'API, pas avant** : sans les liens,
  `expectedEnd` serait faux. Le web et le mobile énumèrent toutes les sortes d'alerte : les deux
  nouvelles se conviennent avec eux avant d'être poussées.
- **Un intervenant extérieur ne reçoit pas `expectedStart` d'une ligne commencée** : c'est son
  départ réel, qu'il ne reçoit pas (§3.3). Le champ est `null` pour lui, et un test le vérifie.

### 4.5 Fonctions pures de shared, testées dans shared

- `linkMakesCycle` ;
- `expectedSchedule` ;
- `taskForecast` modifiée (départ de `actualStart`).

## 5. Ce que la base porte (migration unique, côté back)

```sql
CREATE TABLE task_links (
  id               uuid NOT NULL,
  organization_id  uuid NOT NULL,
  worksite_id      uuid NOT NULL,
  predecessor_id   uuid NOT NULL,
  successor_id     uuid NOT NULL,
  kind             text NOT NULL DEFAULT 'finish_start',
  lag_days         integer NOT NULL DEFAULT 0,
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_task_links PRIMARY KEY (id),
  CONSTRAINT fk_task_links_predecessor FOREIGN KEY (predecessor_id, organization_id, worksite_id)
    REFERENCES worksite_tasks (id, organization_id, worksite_id) ON DELETE CASCADE,
  CONSTRAINT fk_task_links_successor FOREIGN KEY (successor_id, organization_id, worksite_id)
    REFERENCES worksite_tasks (id, organization_id, worksite_id) ON DELETE CASCADE,
  CONSTRAINT ck_task_links_not_self CHECK (predecessor_id <> successor_id),
  CONSTRAINT ck_task_links_kind CHECK (kind IN ('finish_start')),
  CONSTRAINT ck_task_links_lag CHECK (lag_days BETWEEN -60 AND 365)
);
CREATE UNIQUE INDEX uq_task_links_pair ON task_links (predecessor_id, successor_id);
CREATE INDEX ix_task_links_successor ON task_links (successor_id);
CREATE INDEX ix_task_links_worksite ON task_links (organization_id, worksite_id);

ALTER TABLE worksite_tasks ADD COLUMN is_milestone boolean NOT NULL DEFAULT false;
ALTER TABLE worksite_tasks ADD CONSTRAINT ck_worksite_tasks_milestone_one_day
  CHECK (NOT is_milestone OR planned_start IS NOT DISTINCT FROM planned_end);
ALTER TABLE worksite_tasks ADD CONSTRAINT ck_worksite_tasks_milestone_not_control
  CHECK (NOT (is_milestone AND is_control));
```

- Les commentaires de la migration n'ont **pas de point-virgule** : le script de dérive découpe
  dessus.
- Les bornes du décalage et la liste des `kind` du CHECK **reprennent les constantes de
  shared** : le test d'intégration le vérifie.
- L'unicité de la paire, le cycle et la règle « ligne du bas » sont vérifiés par l'API. La
  base porte l'unicité, le même chantier et le « pas soi-même ».
- **Pas de colonne pour les dates réelles**, calculées à la lecture (§3.3). Si le test de coût
  montre un problème, une colonne `actual_start` tenue par trigger, comme `completed_at`,
  viendra dans une seconde migration.
- Pas de RLS nouvelle : le chemin `TENANT_PRISMA` des autres tables du planning.

### Index des lectures des dates réelles

| Source | Filtre | Index |
|---|---|---|
| `timesheets` | `worksite_id`, `present` | existant : `ix_timesheets_worksite_id_date` |
| `quantity_entries` | `worksite_id` | existant : `ix_quantity_entries_worksite_id_done_on` |
| `control_checks` | `worksite_id` | **nouveau** : `ix_control_checks_worksite_id_checked_at (worksite_id, checked_at)`. L'actuel `ix_control_checks_task_id_received_at` part de la ligne, pas du chantier |
| `task_completions` | `worksite_id`, `kind` | **nouveau** : `ix_task_completions_worksite_id (worksite_id)`. L'actuel part de `(task_id, seq)` |

Les deux index nouveaux vont dans la même migration que `task_links`.

### La migration passe sur les lignes existantes

`is_milestone` est ajouté `NOT NULL DEFAULT false` : toutes les lignes actuelles valent
`false`. Les deux CHECK sont de la forme `NOT is_milestone OR …` et `NOT (is_milestone AND
…)` : vrais pour toute ligne à `false`, quels que soient ses dates et son `is_control`. Ils
passent donc sur une base existante. Le back le prouve quand même, comme après la #593 :
- **rejouer la migration** sur une copie d'une base d'avant, qui contient des lignes datées,
  non datées, des contrôles, et une ligne aux deux dates différentes ;
- **démarrer l'image de production** dessus.

`task_links` est une table neuve, vide : ses CHECK ne portent sur rien d'existant.

## 6. Questions ouvertes, avec la décision provisoire

| Question | Décision provisoire |
|---|---|
| Calendrier de travail (vendredi, fêtes, intempéries) | Jours calendaires ; calendrier par chantier plus tard, avec le journal. |
| Début réel saisi à la main | Non au MVP ; une ligne commencée avant l'application prend son premier fait. |
| Recaler le prévu sur l'attendu | Non, jamais automatique. Une action « Recaler le planning » viendra après, avec une trace. |
| Début → début, fin → fin | Plus tard ; `kind` prévu dans la table. |
| Liens vers une phase | Non : lignes du bas seulement. |
| Activité (docs/26) pour un lien ajouté | Non au MVP : ajouter une sorte demande une migration du CHECK des événements. |

## 7. Découpage proposé

1. **shared** (back ou front, à convenir) : types optionnels, codes de refus, `linkMakesCycle`,
   `expectedSchedule`, `taskForecast` sur `actualStart`, avec leurs tests.
2. **API** : migration, routes des liens, `isMilestone`, `links` et dates réelles dans
   `GET …/plan`, chiffres et alertes. Les tests d'intégration relisent par HTTP, et un test de
   coût compte les lectures.
3. **Web**, derrière `PLAN_LINKS_READY` :
   - Gantt prévu/attendu, losanges, flèches, critique ;
   - « Après… » et le décalage dans le mode édition ;
   - jalon ;
   - alertes sur le planning.
4. **Mobile** : « +N j » et « après … » dans la lecture du planning.
5. Les champs passent de optionnels à requis quand l'API est déployée.

### Tests prévus

- **shared**, `expectedSchedule` :
  - une chaîne de trois lignes ;
  - un décalage négatif ;
  - deux prédécesseurs, le plus tardif commande ;
  - une ligne finie qui ne bouge plus ;
  - une ligne sans dates ignorée ;
  - la marge et le chemin critique.
- **shared**, `linkMakesCycle` : direct, à trois, et un faux positif évité.
- **API** :
  - un lien entre deux chantiers refusé par la clé ;
  - le CHECK `not_self` ;
  - le cycle, 409 avec son chemin ;
  - une ligne liée qui reçoit un enfant, 409 ;
  - la suppression d'une ligne emporte ses liens ;
  - les dates réelles relues par HTTP après un pointage.
- **Web** :
  - la phrase du lecteur d'écran ;
  - le refus de cycle dit avec les libellés ;
  - « +4 j » rendu en arabe, avec ses six formes du pluriel ;
  - les contrôles négatifs de chaque garde.

## 8. Conditions de l'API

Posées par la sécurité (1 à 7) et le back (8 à 10) sur a343ae84. Elles s'ajoutent à ce qui
précède.

1. **Routes des liens** : `/task-links/:id` passe par `@WorksiteOf('taskLink')`, avec une
   entrée `taskLink` dans `PrismaWorksiteLocator` sous `TENANT_PRISMA`, et
   `@RequirePermissions(WORKSITE_MANAGE)`. **Même réponse** pour un lien inconnu, d'une autre
   entreprise ou d'un chantier hors de portée, comme `/worksite-tasks/:id`. Tests A/B
   (entreprises) et X/Y (chantiers).
2. **Ce qui vient du corps** : jamais `organization_id` ni `worksite_id`. Ils viennent du jeton
   et de la route. Toutes les écritures passent par `TENANT_PRISMA`.
3. **Lectures des dates réelles** :
   - les quatre sources passent par un `groupBy` sur `TENANT_PRISMA`, bornées au chantier de la
     route. **Aucun SQL brut** ;
   - un horodatage est ramené au jour de Tunis **après** le minimum : un instant plus tardif ne
     tombe jamais un jour plus tôt, donc le jour du premier est le premier jour.

   Test A/B : un pointage de B sur un id de ligne de A ne donne aucune date à A.
4. **`actualStart` et `actualEnd` ne portent qu'une date** : ni la source, ni une personne.
   Test HTTP avec `worksite:read` seul : aucune autre clé n'apparaît sur la ligne. Avec un
   intervenant extérieur : les deux sont `null` (§3.3).
5. **`causeTaskId`** désigne toujours une ligne du chantier lu. Testé une fois.
6. **`linkCycle`** : `params.path` est borné aux 20 premiers libellés, avec `params.truncated:
   true` au-delà. À l'écran, chaque libellé est isolé (FSI/PDI) et la suite se dit « … ».
7. **Plafond de 2 000 liens par chantier**, 409 `linkLimit`. Le compte se fait dans la même
   transaction, sous le même verrou du chantier que le cycle : deux ajouts en parallèle ne
   passent jamais à 2 001. Le plafond borne aussi `linkMakesCycle`, qui parcourt au plus 2 000
   arêtes. Le parcours est compté dans `work.steps`.
8. **Lien et enfant en parallèle** : même verrou, `taskHasLinks` vérifié dans la transaction
   (§3.1), avec son test d'intégration.
9. **Jour du chantier** pour les horodatages (§3.3), avec le test à 23 h 30 UTC.
10. **Pour le code** :
    - la migration suit les conventions du dépôt : `TIMESTAMP(3)`, `pk_task_links`, un `id`
      sans défaut en base ;
    - un `PATCH` de dates ou de `is_control` sur un jalon est refusé par l'API avant d'écrire
      (`milestoneHasDuration`, `milestoneIsControl`), jamais par le CHECK, qui donnerait un 500.
