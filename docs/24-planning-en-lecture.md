# Planning en lecture sur le téléphone : note de conception

> Statut : **proposition**, à relire par le tech lead et le front avant le code (7 décembre 2026). Suite de l'inventaire mobile, point 2 de la file du tech lead. **Rien n'est éditable** : l'édition reste au web (`docs/22`).

## 1. Ce que le chef cherche le matin

Trois questions, dans cet ordre :
1. **Qu'est-ce qui est en retard ?**
2. **Qu'est-ce qui commence ou finit cette semaine ?**
3. **Où en est chaque phase ?**

## 2. Les routes : aucune nouvelle

- `GET /worksites/:id/plan` (`worksite:read`) donne l'arbre : phases, tâches et sous-tâches, avec `plannedStart`, `plannedEnd`, `progress`, `isControl` et `lastCheck`. Le téléphone l'appelle déjà pour l'avancement, mais seulement avec `progress:record`. Le planning en lecture n'exige que `worksite:read`.
- `GET /my-worksites/:id` donne déjà `delayDays`, `plannedProgress`, `health` et `nextSteps`, calculés côté serveur par `summarizePlan` (`packages/shared/src/planning/summary.ts`).
- **Le retard d'une ligne** se calcule sur le téléphone, avec la règle de `summarizePlan`, qui est **déjà dans `shared`** : une ligne du bas est en retard si `plannedEnd` est passé (au jour de Tunis) et que `progress < 100`, et ses jours de retard valent `planDays(plannedEnd, today) - 1`.
  - Cette règle est aujourd'hui écrite en ligne dans le `reduce` de `delayDays`. La PR 1 la sort en une fonction exportée, `lateDays(line, today)`, qui rend `0` pour une ligne à l'heure. **`summarizePlan` l'appelle elle-même**, donc le web, l'API et le téléphone disent le même retard.
  - **Zone commune** : `summary.spec.ts` reste inchangé, et ses appelants ne bougent pas : trois dans l'API (`worksite-team`, `task-budget`, `cost-figures`) et un dans `shared` (`costs/figures.ts`, couvert par les specs de `costs`). La fonction est exportée par `index.ts` : le web s'en servira pour l'éditeur de planning (`docs/22`). Le back et le front sont prévenus (7 décembre 2026), et le back relit la PR 1.

## 3. L'écran

**Route `app/planning.tsx?worksite=…`**, ouverte depuis la fiche du chantier par une tuile « Planning », sous l'avancement. *Écart (PR 2)* : c'est un bouton « Voir le planning », sous « Saisir l'avancement », visible avec `worksite:read` seul ; « Planning » seul se confondait avec le bloc du même nom des chiffres.

**En tête**, une ligne qui reprend `IMyWorksite` : « Avancement 42 % — prévu 50 % aujourd'hui », et « 3 jours de retard » si `delayDays > 0`.

**Trois sections**, chacune masquée si elle est vide :
1. **En retard** : les lignes du bas en retard, la plus en retard en haut. Chaque ligne affiche son libellé, son chemin (« Terrassement › Déblai »), « 5 jours de retard » et son avancement.
2. **Les 7 prochains jours** (glissants, jour de Tunis) : les lignes du bas qui commencent ou finissent dans cette fenêtre, triées par date. Une ligne qui finit dans la fenêtre y apparaît **même sans avancement**, son début passé ou non (testé). Il n'y a pas de « semaine » : le samedi est travaillé sur certains chantiers et pas sur d'autres. Chaque ligne indique « commence le mar. 9 » ou « finit le jeu. 11 ». Un contrôle porte la mention « Contrôle », avec son dernier résultat s'il en a un.
3. **Tout le planning** : les phases repliées, avec leur avancement et leurs dates. **Les dates d'un parent** viennent de ses lignes du bas, par `rollUpSchedule` (`shared`, déjà utilisée par `summarizePlan`) : un parent perd ses propres dates quand il reçoit des enfants (#332). Pas de nouvelle fonction ; le web reprend la même. On déplie d'un appui ; trois niveaux au plus.

**Pas de Gantt** sur le téléphone : une barre de 360 px de large n'apprend rien que les dates ne disent pas mieux. Une barre d'avancement par ligne suffit.

**Une ligne qui n'a pas de dates** n'est jamais « en retard » ni « cette semaine ». Elle n'apparaît que dans « Tout le planning », avec « sans dates ».

## 4. Hors réseau

- Le planning lu est **gardé par compte et par chantier, 7 jours au plus**, sur le modèle de `fromApiOrPhone` : « Hors réseau : planning lu le … à … ».
- **Un 404 ou un 403** sur `GET …/plan` (chantier retiré de la portée) **efface** le planning gardé de ce chantier : il n'est pas affiché comme « hors réseau ».
- Un planning gardé peut être périmé après une édition sur le web (ligne supprimée, sous-lignes ajoutées) : « lu le … » le dit. Si l'écran d'avancement le réutilise un jour, un contrôle saisi hors réseau sur une ligne devenue parent reçoit 409 `taskHasChildren` (#332) : refus sur la ligne de la file, jamais renvoyé. À citer dans cette PR-là.
- On garde seulement `id`, `level`, `label`, `isControl`, `plannedStart`, `plannedEnd`, `progress`, `progressFromQuantities` (ajouté avec l'écran d'avancement : ni nominatif ni financier), `children`, et de `lastCheck` seulement `result` et `checkedAt`. **Pas le commentaire ni le nom de qui a contrôlé** : rien de nominatif au-delà du nécessaire. Un lecteur `isKeptPlan` refuse tout champ en plus.
- **En ligne**, la ligne d'un contrôle montre aussi le nom de qui l'a fait (`checkedByLabel`). Hors réseau, seulement le résultat et le jour.
- Le planning ne contient aucun montant aujourd'hui. Le lecteur strict empêchera qu'un champ financier ajouté plus tard au contrat soit gardé sans qu'on le voie.
- **L'écran d'avancement réutilise ce planning gardé** (PR à part, tech lead, 7 décembre 2026) : une seule copie, par `usePlanning`, avec le même lecteur strict. Hors réseau, il montre les lignes, et d'un contrôle seulement son résultat, son jour et son heure ; l'avancement reste à saisir en ligne, les contrôles restent dans leur file. Un contrôle saisi sur une ligne devenue parent depuis la lecture reçoit 409 `taskHasChildren` (#332, #339) : refus sur la ligne de la file, jamais renvoyé.

## 5. Accessibilité, arabe et RTL

- Chaque ligne est lue d'un trait : « Déblai, dans Terrassement, 5 jours de retard, avancement 30 % ».
- Les sections sont des titres (`accessibilityRole="header"`). Une phase repliable annonce son état (`expanded`).
- **Les dates** passent par `formatDay`, dans la locale. Le chiffre du retard est au pluriel ICU, avec les six formes en arabe.
- **Chaque libellé** d'un chemin est entouré d'isolats bidi, pas le chemin entier. Le séparateur reste `TASK_PATH_SEPARATOR` (U+203A) **tel quel, jamais retourné dans le code** : il est `Bidi_Mirrored`, le rendu l'affiche déjà en `‹` dans un paragraphe arabe. Un test `ar` vérifie que le caractère rendu reste U+203A (comme le bordereau du web, #322).
- La barre d'avancement se remplit depuis le **début** (start) : une `View` en `flexDirection: 'row'`, jamais `left: 0` ni `translateX` en dur. Elle porte `accessibilityRole="progressbar"` et `accessibilityValue={{ min: 0, max: 100, now }}`.
- L'abréviation du jour (« mar. 9 ») vient d'`Intl` (`weekday: 'short'`) : sur Hermes, à vérifier sur un vrai téléphone, comme `formatDay`.
- Une ligne ajoutée à la main n'a qu'un libellé, celui tapé : elle peut s'afficher en français dans l'interface arabe. C'est attendu.

## 6. Découpage et tests

1. **PR 1, `shared`, sans changement de comportement, et rien d'autre dans `shared`** : `lateDays` sort de `summarizePlan`, qui l'appelle. Elle a ses propres tests : une ligne en retard, à l'heure, sans dates, à 100 %, et la borne du dernier jour (pas encore en retard, en retard le lendemain). Le dernier jour n'est pas encore en retard, le lendemain l'est. Une ligne sans dates est ignorée. Une ligne à 100 % n'est pas en retard.
2. **PR 2, mobile** : l'écran, la tuile, le planning gardé hors réseau. Le choix des lignes des 7 prochains jours (`comingLines`) vit dans le modèle du téléphone, avec ses tests de bornes.
   - Tests d'écran : les trois sections, le texte hors réseau, rien gardé en dehors des champs listés (contrôle négatif), fr et ar.

## 7. Décisions (tech lead, 7 décembre 2026)

- **Le nom de qui a contrôlé** : en ligne seulement, rien de nominatif gardé hors réseau au-delà du nécessaire.
- **Les 7 prochains jours**, glissants, plutôt qu'une semaine du lundi au dimanche.
- **La règle du retard** est partagée par `shared`. La PR 1 n'en change pas le comportement, et le back et le front sont prévenus.
- **Relectures** : les deux précisions du tech lead (lignes sans avancement, effacement sur 404 ou 403) et les remarques du front (séparateur non retourné, dates des parents, barre accessible, `Intl` sur Hermes) sont reprises ci-dessus.
