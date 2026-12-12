# L'avancement mesuré : quantités ou case « faite » (note de conception, avant le code)

Statut : **note à relire** (front, mobile). Le tech lead a validé les cinq recommandations le 2026-12-07. Aucune ligne de code avant.
Décisions du PO et du tech lead, du 2026-12-07. Les points marqués **provisoire** peuvent encore changer.

Elle complète [22-edition-du-planning.md](22-edition-du-planning.md) et [24-planning-en-lecture.md](24-planning-en-lecture.md). Elle a son propre fichier, plutôt qu'une section de docs/22, parce qu'elle change le contrat, les droits et le mobile, et pas seulement l'écran d'édition.

## La décision

**La saisie manuelle d'un pourcentage disparaît.** Une tâche du bas avance de l'une de ces trois façons :

| Sorte | Ce qu'on saisit | Son avancement |
|---|---|---|
| **Mesurable** (enrobé, bordures, béton…) | des quantités, au jour (`quantity:record`, inchangé) | réalisé / prévu, calculé par l'API (`taskProgressFromQuantities`) |
| **À cocher** (installation, réception, nettoyage…) | une case « faite » (`progress:record`) | 0 ou 100 |
| **Contrôle** (`isControl`) | un contrôle accepté ou refusé, comme aujourd'hui | 0 ou 100, d'après le dernier contrôle |

**Les parents** gardent la moyenne pondérée par la durée (`averageProgress`, `durationPercent`). Rien ne change pour eux.

**La paie** ne change pas non plus. Le déclencheur `tg_worksite_tasks_completed_at` date la tâche quand son avancement atteint 100, d'où qu'il vienne. Cocher la date donc, rouvrir l'efface, et les mois clos restent figés (docs/21).

## Une tâche mesurable

- **Rattachée au bordereau.** C'est l'existant : `task_contract_items` (quantité prévue) et `quantity_entries` (métrés, corrections, file hors réseau, clé client).
- **Sans article** : une quantité **propre à la tâche**. Je propose de la ranger comme un article d'une nouvelle origine, `contract_item_origin = 'task'`, avec un prix unitaire de 0, une unité et une quantité prévue, et un seul lien vers sa tâche.
  - **Pourquoi** : les métrés, leurs corrections, leur file hors réseau et leurs droits sont réutilisés tels quels. Pas de seconde table de quantités.
  - **Le prix** : le calcul `taskProgressFromQuantities` pondère par la valeur quand un prix existe, et par la quantité sinon. Une tâche qui mêle un article chiffré et une quantité propre est pondérée par la valeur ; la quantité propre, à 0, n'y pèse alors rien. **Refus proposé** : une tâche a soit des articles du bordereau, soit une quantité propre, jamais les deux (409 `form.errors.taskMeasureMixed`).
  - **Ce qui ne la voit pas** : les écrans du bordereau, les décomptes (`measurement_statements`), le coût du chantier et l'export filtrent `origin <> 'task'`. Elle reste un outil de suivi, pas un article facturable. **Un test d'intégration** vérifie qu'un article d'origine `task` n'apparaît jamais dans le bordereau, le décompte, le coût ni l'export (demande du tech lead).
  - **Les routes** : `POST /worksite-tasks/:id/measure { unit, plannedQuantity }` crée la quantité propre, `PATCH` la modifie, et elles relèvent de `worksite:manage` sur le chantier de la tâche, le droit du planning (décision du tech lead, le 2026-12-08) : celui qui tient le planning pose la quantité sans voir le bordereau ni les prix. Refusée sur un contrôle ou un parent.

## Une tâche à cocher

**Les tables :**
- une table `task_completions`, en ajout seul, qui garde l'**historique** et pas seulement le dernier état :
  - `kind` (`done` ou `reopened`), `at`, `by_id`, `by_label` ;
  - `reason`, obligatoire pour `reopened` : 1 à `PROGRESS_REASON_MAX` = 500 caractères, après suppression des espaces aux bords ;
  - `client_id` et `request_digest`, pour `done` ;
- l'état courant est le dernier évènement. `worksite_tasks.progress` est écrit à 100 ou à 0 dans la même transaction, ce qui garde le planning, le coût et la paie tels qu'ils lisent aujourd'hui.

**Les routes :**
- **Cocher** : `POST /worksite-tasks/:id/done`, `{ clientId, basedOn }`, sous `progress:record`. Le client affiche une confirmation avant d'envoyer.
  - `basedOn` est **obligatoire** : c'est l'id du dernier évènement de la tâche, lu avec le planning (`completionId`), ou `null` si elle n'en a jamais eu. Un simple `previousDone: false` ne suffirait pas. Par exemple, une coche en file hors réseau arrive après qu'un conducteur a coché puis rouvert : elle trouverait `false`, passerait, et referait la tâche contre la décision de réouverture (relecture du mobile).
  - 201 la première fois ; 200 pour un rejeu sous la même clé et le même corps ; 409 `form.errors.clientIdTaken` si la même clé arrive avec un autre corps. Le rejeu est reconnu par la clé, avant toute autre vérification.
  - Un évènement a eu lieu depuis `basedOn` (cochée par un autre, ou rouverte) : 409 `progress.errors.doneChanged`, champ `basedOn`. Rien n'est écrit, et le client relit.
  - **Déjà faite**, et `basedOn` est justement ce `done` (le client la savait faite) : 200, sans nouvel évènement.
  - **Déjà faite par un évènement plus récent que `basedOn`** : 409 `doneChanged`, comme ci-dessus. Le téléphone dit « déjà marquée faite par {nom} ».
- **Décocher** (rouvrir) : `POST /worksite-tasks/:id/reopen`, `{ reason, basedOn }`, sous le nouveau droit **`progress:reopen`**. **En ligne seulement** : pas de clé client, et le mobile ne la met pas en file. Un `basedOn` qui n'est plus le dernier évènement donne 409 `doneChanged`.
  - Pas faite : 409 `progress.errors.notDone`.
  - Un motif vide ou blanc : 400 `progress.errors.reasonRequired`, champ `reason`. Un motif trop long : 400 `progress.errors.reasonTooLong`, champ `reason`, avec `params: { max: 500 }`.
  - Elle peut être recochée ensuite. L'historique garde chaque passage.
- **Les refus communs** :
  - sur une tâche mesurable : 400 `progress.errors.measured` ;
  - sur un contrôle : 400 `planning.errors.controlByCheck` (existant) ;
  - sur un parent : 400 ;
  - sur un chantier terminé : 409 `form.errors.worksiteCompleted`.

- **L'historique** : `GET /worksite-tasks/:id/completions` renvoie `ICompletionEvent[]`, du plus récent au plus ancien : `{ id, kind: 'done' | 'reopened', at, byLabel, reason }`, où `reason` vaut `null` pour un `done`. **Un intervenant extérieur** reçoit seulement `{ id, kind, at }` : ce qui s'est passé et quand, ni qui ni pourquoi. Le plan omet de même `doneByLabel` pour lui et garde `doneAt` (décision provisoire du 2026-12-12). Le nom de la personne qui a fait un contrôle reste montré : un contrôle est une preuve.
  - Il passe sous le droit qui protège déjà le détail de la tâche : `worksite:read` sur son chantier (`@WorksiteOf('worksiteTask')`). Toute personne qui voit la tâche voit qui l'a cochée ou rouverte, et pourquoi.
  - **Qui voit le motif** : les mêmes. Un motif de réouverture est une information de chantier, pas de paie. Le fil d'activité, lui, ne le montre pas (voir plus bas).
  - Le web s'en sert pour le détail « fait par… / rouvert par… » voulu par le PO.

## Les contrôles : un mécanisme à part (recommandation)

Je recommande de **garder les contrôles à part**, et non d'en faire une tâche à cocher :
- un contrôle porte un **résultat** (accepté ou refusé), un commentaire et des photos. Un refus est une information, ce n'est pas « pas encore fait » ;
- il a sa file hors réseau (#353), son historique et ses droits ;
- la paie et le fil d'activité le lisent déjà ;
- en faire une case ferait perdre le refus, ou bien ajouterait à la case un troisième état qui n'est pas le sien.

Une ligne de contrôle reste donc à 0 ou 100 d'après son dernier contrôle. La case « faite » y est refusée.

## La reprise de l'existant (migration)

- **Une tâche du bas sans quantités et à 100 %** devient « faite » : un évènement `done` daté de son `completed_at`, avec `by_id` et `by_label` nuls. Le contrat expose alors `byLabel: null` (et `doneByLabel: null` avec un `doneAt`), et c'est le client qui l'écrit « Reprise » dans la langue de la personne : jamais un mot en français venu de l'API (relecture du front sur la #396).
- **Une tâche du bas sans quantités, à 0 %** : rien à faire. Elle est simplement « à faire ».
- **Une tâche du bas sans quantités, entre 1 et 99 %** garde sa valeur **en lecture seule**. Une colonne `worksite_tasks.requalify boolean NOT NULL DEFAULT false` la marque « à requalifier ». La marque s'efface quand on la rattache à des quantités ou qu'on la coche.
- **Une tâche mesurable** : rien ne change.
- **Les contrôles** : rien ne change.

## Les droits

| Droit | Qui l'a (profils de base) | Pour |
|---|---|---|
| `progress:record` (existant) | conducteur, chef d'équipe, admin | cocher |
| `progress:reopen` (**nouveau**) | conducteur, admin, **pas le chef d'équipe** | rouvrir, avec un motif |
| `quantity:record` (existant) | inchangé | les métrés |
| `worksite:manage` (existant) | inchangé | la quantité propre (le lien au bordereau reste sous `contract:manage`) |

**Ce que fait la migration :**
- elle donne `progress:reopen` au profil de base du conducteur ;
- l'admin l'a implicitement ;
- les profils personnalisés ne le reçoivent pas : l'admin le leur ajoute dans Paramétrage. **Provisoire**, validé par le tech lead. Le Paramétrage le signale à l'admin : la liste des profils porte une ligne « nouveau droit disponible » sur chaque profil personnalisé qui a `progress:record` sans `progress:reopen`.

Celui qui a coché ne peut décocher que s'il a ce droit.

## Le contrat (`packages/shared`)

```ts
interface IWorksiteTask {
  // …existant, `progress` reste calculé par l'API
  /** Mesurable : prévu, réalisé et unité. `null` pour une tâche à cocher, un contrôle ou un parent. */
  measure: { planned: number; done: number; unit: string } | null;
  /** À cocher, faite : quand et par qui (dernier `done` non suivi d'un `reopened`). */
  doneAt: string | null;
  doneByLabel: string | null;
  /** Le dernier évènement de la case (`done` ou `reopened`), `null` sans aucun : le `basedOn` à renvoyer. */
  completionId: string | null;
  /**
   * D'où vient l'avancement, dit en toutes lettres : jamais déduit de `measure`.
   * - `quantities` : mesurable (bordereau ou quantité propre), même à unités mêlées (`measure` null) ;
   * - `done` : à cocher ;
   * - `control` : une ligne de contrôle, d'après son dernier contrôle ;
   * - `children` : un parent, la moyenne de ses lignes ;
   * - `requalify` : reprise, un pourcentage d'avant en lecture seule, à rattacher à des quantités ou à cocher.
   */
  progressBy: 'quantities' | 'done' | 'control' | 'children' | 'requalify';
}
```

- **Une tâche rattachée à plusieurs articles** :
  - si les unités sont les mêmes, `measure` les additionne ;
  - si elles diffèrent, `measure` vaut `null`, et l'avancement calculé suffit (le web affiche le pourcentage).
- **`progressBy`** est la seule source de vérité pour l'écran (relecture du front et du tech lead). Une tâche mesurable à unités mêlées a `measure: null` mais `progressBy: 'quantities'` : elle ne ressemble jamais à une tâche à cocher. `progressFromQuantities` reste une version (`progressBy === 'quantities'`), puis il part. La colonne `requalify` n'est pas exposée telle quelle : elle donne `progressBy: 'requalify'`. J'ajoute `control` à la liste du tech lead, puisque les contrôles restent à part.
- **Nouveaux codes** : `progress.errors.doneChanged` (champ `basedOn`), `notDone`, `measured`, `manualRemoved`, `reasonRequired` et `reasonTooLong` (champ `reason`), plus `form.errors.taskMeasureMixed`.
- **Nouveaux types** : `ICompletionEvent`, `PROGRESS_REASON_MAX`, `TaskProgressBy`.
- **`Permission.PROGRESS_REOPEN`** s'ajoute au catalogue, dans la rubrique `planning`, et aux profils par défaut.

## Le fil d'activité (docs/26)

Deux sortes s'ajoutent : « {tâche} marquée faite » et « {tâche} rouverte ». Le motif de réouverture se voit dans l'historique de la tâche, mais pas dans le fil.

## Le mobile (réponses aux cinq points)

1. **La case « faite » hors réseau** :
   - cocher passe par la file, avec une clé client et `basedOn`, l'id du dernier évènement lu avec le planning (ta proposition, à la place de `previousDone`) ;
   - le renvoi répond 200 (rejeu) ou 201 ;
   - un conflit `progress.errors.doneChanged` est un refus final à montrer (« quelqu'un l'a changée entre-temps »), sur le modèle de `progressChanged` ;
   - décocher se fait en ligne seulement, sous `progress:reopen` (décision du PO, qui remplace ma proposition de `progress:record` pour les deux).
2. **L'avancement des tâches mesurables** reste calculé par l'API, et le téléphone ne calcule rien. Une quantité en attente sur le téléphone : le planning gardé affiche « en attente » à côté de la dernière valeur reçue.
3. **Les contrôles** restent à part (voir plus haut).
4. **Une ancienne version** qui envoie `PATCH /worksite-tasks/:id/progress` reçoit **410** avec `progress.errors.manualRemoved`, affiché comme une erreur finale : l'entrée sort de la file, et le message dit de mettre à jour l'application. D'accord avec ta proposition.
5. **La reprise** : 100 % devient « faite », et un pourcentage entre 1 et 99 est gardé en lecture seule, marqué « à requalifier ».

**Ce que ça casse côté mobile (#353)** : aucune perte de données. Le téléphone n'a jamais mis de pourcentage en file (correction du mobile) : la saisie du pourcentage s'y fait en ligne. Une ancienne version reçoit le 410 au moment où on saisit, et l'affiche comme une erreur finale. L'ordre des PR ci-dessous livre quand même la case « faite » **avant** le 410, pour que la version à jour ait de quoi la remplacer.

## L'ordre des PR (back)

1. **Contrat et migration** : `progress:reopen`, l'origine `task`, `task_completions`, `requalify`, et la reprise de l'existant. Une seule migration ouverte, après celle des consommations.
2. **Les routes** `done`, `reopen` et `completions`, et la lecture de `measure`, `doneAt`, `doneByLabel`, `completionId` et `progressBy`. `PATCH …/progress` reste servi.
3. **La quantité propre** (`POST`/`PATCH …/measure`), avec le refus du mélange.
4. **Après** les versions web et mobile qui savent cocher : `PATCH …/progress` passe à 410 `manualRemoved`.

## Ce que la note ne fait pas

- Elle ne recalcule pas les métrés existants.
- Elle ne fait pas d'un contrôle une case.
- Elle ne change pas la pondération des parents.
- La quantité propre n'est ni facturée, ni chiffrée.
