# Éditer le planning d'un chantier (note d'écran, avant les routes)

> Statut : **validée par le tech lead** après corrections (droit, `taskInUse`, « Partir de zéro », chantier terminé). L'écran se code une fois le contrat du back fusionné. Référence : issue #317 (« Planning : seulement à partir d'un modèle »). Routes prévues par le back après D1 : ajouter, renommer et supprimer une ligne.
>
> Cette note part de l'écran. Elle dit ce que la personne voit et ce que chaque geste envoie. Elle précise aussi comment l'écran dit chaque refus. Le contrat exact (types, codes) reste celui que le back publiera ; quand il diffère d'ici, c'est le contrat qui gagne et la note se corrige.

## Ce qui existe

- `POST /worksites/:id/plan` crée le planning depuis un modèle (`templateId`) ou un plan de l'entreprise (`organizationPlanId`), et `DELETE` le supprime en entier : `planHasExpenses` et `planPaid` (depuis la #327) le refusent.
- `PATCH /worksite-tasks/:id` déplace les dates d'une ligne (fenêtre « Modifier les dates » de l'écran Planning).
- Le Gantt (`gantt-chart.tsx`) affiche trois niveaux : phase, tâche, sous-tâche (`PlanNodeLevel`).
- Il n'y a **aucune route** pour ajouter une ligne, la renommer ou la supprimer seule.

## Routes attendues (rappel de ce que le back a annoncé)

| Geste | Route | Droit |
| --- | --- | --- |
| Ajouter une phase, une tâche ou une sous-tâche | `POST /worksites/:worksiteId/plan/tasks { parentId?, label, afterId?, plannedStart?, plannedEnd? }` | `worksite:manage` sur ce chantier |
| Renommer | `PATCH /worksite-tasks/:id { label }` | idem |
| Supprimer une ligne et ce qu'elle contient | `DELETE /worksite-tasks/:id` | idem |
| Partir de zéro | `POST …/plan/tasks` **sans `parentId`**, sur un chantier qui n'a pas encore de planning : la première phase crée le planning | idem |

`worksite:manage` est le droit qui sert déjà à démarrer, supprimer ou déplacer le planning. `plan:manage` porte sur la bibliothèque de modèles de l'entreprise, pas sur le planning d'un chantier. Les dates sont facultatives à la création, et l'écran ne les saisit pas.

Le niveau se déduit du parent. Sans parent, c'est une phase ; sous une phase, une tâche ; sous une tâche, une sous-tâche. Une sous-tâche n'a pas d'enfant.

**Confirmé par le back** (contrat #332, `IAddWorksiteTask` et `PLAN_EDIT_ERRORS`) :
1. La première phase ajoutée sur un chantier sans planning crée le planning : le planning n'est que ses lignes.
2. Les codes des refus sont `taskTooDeep`, `afterNotSibling`, `taskInUse`, `taskHasChildren`, `taskHasRecords` et `worksiteCompleted`, tous en `form.errors.*`, plus `form.errors.invalid` sur `label` (au plus `PLAN_LABEL_MAX` = 200 caractères). Une ligne de contrôle compte comme utilisée : on n'ajoute rien dessous.
3. `POST …/plan/tasks` répond 201 avec la ligne créée, sans enfants. `PATCH` répond 204.

**Une dépense ou une note peut viser n'importe quelle ligne, une phase comprise** (`taskOptions`). Une dépense sur une phase, ou sur une ligne qui a reçu des sous-lignes depuis, est un usage normal. L'écran ne la présente pas comme une anomalie : son coût remonte à la ligne choisie. Seul un contrôle doit viser une ligne du bas. S'il arrive sur une ligne devenue parent, il est refusé avec 409 `taskHasChildren`.

## L'écran

L'édition se fait **sur l'écran Planning existant**, pas sur un écran à part. La personne qui a `worksite:manage` sur ce chantier voit un bouton « Modifier le planning ». Ce bouton n'apparaît pas sur un **chantier terminé**, et « Partir de zéro » non plus : l'API refuse toute édition (409 `worksiteCompleted`). Il fait passer la liste en mode édition ; le Gantt reste visible mais n'est pas éditable dans ce mode.

### Planning vide : « Partir de zéro »

```
┌ Planning ─────────────────────────────────────────────┐
│ Ce chantier n'a pas encore de planning.               │
│                                                       │
│ Partir de :  [ Choisir un modèle…            ▾ ]      │
│               ── Vos plans ──                         │
│               Plan type RN (entreprise)               │
│               ── Modèles ──                           │
│               Renforcement de chaussée                │
│               …                                       │
│              [ Créer le planning ]                    │
│                                                       │
│ ou  [ Partir de zéro ]  — un planning vide, à remplir │
│                           phase par phase.            │
└───────────────────────────────────────────────────────┘
```

« Partir de zéro » est un bouton à part, pas une entrée de la liste. Choisir un modèle reste le chemin conseillé, mis en avant ; partir de zéro est un choix explicite. Le clic **n'envoie rien** : il passe l'écran en mode édition avec le champ « Nouvelle phase » ouvert. C'est la première phase ajoutée (`POST …/plan/tasks` sans `parentId`) qui crée le planning. Si la personne quitte le mode édition sans rien ajouter, le chantier reste sans planning.

### Mode édition

```
┌ Planning — modification ───────────── [ Terminé ] ────┐
│ ▾ Terrassement                         ✎  ＋  🗑      │
│     ▾ Déblai                           ✎  ＋  🗑      │
│         Décapage                       ✎      🗑      │
│         [ Nouvelle sous-tâche…      ] [Ajouter]       │
│     ▸ Remblai                          ✎  ＋  🗑      │
│     [ Nouvelle tâche…               ] [Ajouter]       │
│ ▸ Chaussée                             ✎  ＋  🗑      │
│ [ Nouvelle phase…                   ] [Ajouter]       │
└───────────────────────────────────────────────────────┘
```

- **✎ Renommer** : le libellé devient un champ, avec Entrée pour enregistrer et Échap pour annuler. Un libellé vide n'est pas envoyé.
- **＋ Ajouter dessous** : sur une phase, ouvre « Nouvelle tâche » à la fin de ses enfants ; sur une tâche, « Nouvelle sous-tâche ». Il n'y en a pas sur une sous-tâche.
- **Ajouter** envoie `label` et `parentId`, sans `afterId` : laissé de côté, la ligne va à la fin de ses sœurs (#332). Le champ reste ouvert et vide après succès, pour saisir plusieurs lignes à la suite.
- Les dates ne se saisissent pas dans le champ d'ajout. Une ligne neuve n'a pas de dates : un bouton **📅 Dates** sur chaque ligne du bas ouvre la fenêtre « Modifier les dates » qui existe déjà. Il le faut dans l'éditeur, car un planning parti de zéro n'a aucune ligne datée, donc aucune ligne dans le Gantt pour l'atteindre.
- **Héritage (#332)** : la première sous-ligne ajoutée sans dates sous une ligne du bas reprend les dates de son parent, qui les perd. Le Gantt garde ainsi la période. Une sous-ligne envoyée avec ses dates garde les siennes, et les suivantes sans dates restent sans dates.
- Chaque bouton a un nom accessible complet, par exemple « Renommer Déblai » ou « Supprimer Terrassement ». Les libellés passent entre `⁨…⁩` dans les phrases, comme ailleurs.
- **Terminé** quitte le mode édition. Il n'y a rien à enregistrer en bloc : chaque geste est déjà envoyé.

### Supprimer : la confirmation dit ce qui part

`DELETE` emporte la ligne et tout ce qu'elle contient. La confirmation (`ConfirmDialog`, ton `danger`) donne le compte, calculé sur l'arbre déjà chargé :

```
┌ Supprimer « Terrassement » ? ─────────────────────────┐
│ La phase et ses 2 tâches et 5 sous-tâches seront      │
│ supprimées : 8 lignes en tout.                        │
│ Les affectations d'ouvriers et d'engins, les matières,│
│ le budget et les articles sans quantité de ces lignes │
│ seront retirés avec elles.                            │
│                                 [ Annuler ] [Supprimer]│
└───────────────────────────────────────────────────────┘
```

- Une ligne sans enfant affiche simplement « La tâche « Décapage » sera supprimée. », suivie de la même phrase sur ce qui part avec elle.
- Les affectations, les matières, le budget et les articles sans quantité **ne bloquent pas** la suppression : ils partent avec la ligne. Seuls les faits enregistrés la bloquent (`taskHasRecords`, plus bas).
- Chaque relation vers une ligne est classée, comptée ou partie avec elle : un test sur le modèle Prisma (`task-relations.sentinel.spec.ts`) échoue pour une relation nouvelle. Ce test ne voit que les relations : une colonne qui nommerait une ligne **sans clé étrangère** lui échapperait. Il n'y en a plus (l'historique des pointages a ses clés depuis la migration `composite_keys`), et on n'en ajoute pas. Une suppression laisse une trace (qui, quelle ligne, combien de lignes dessous, par identifiants) ; une clé restrictive non comptée répond `taskHasRecords` et est journalisée par son nom.
- Les nombres passent par ICU `plural`, en fr et en ar, avec les six formes de l'arabe : `zero`, `one`, `two`, `few`, `many` et `other`. La forme `zero` sert pour « et 0 sous-tâche » : la phrase ne nomme alors pas ce qui manque (« la phase et ses 2 tâches » plutôt que « … et 0 sous-tâche »). Un test vérifie chaque forme en arabe (0, 1, 2, 3, 11, 100).
- Comme pour le retrait d'un ouvrier (#324), la fenêtre ne se ferme **qu'en cas de succès**. En cas de refus, elle reste ouverte et le dit.

### Les refus, dits à l'écran

| Code (à confirmer) | Quand | Ce que l'écran dit |
| --- | --- | --- |
| `taskInUse` | **Ajout** sous une ligne du bas déjà utilisée : avancement, articles, pointages, affectations, matières, budget, dépenses, notes, contrôles | Sous le champ « Nouvelle tâche » ou « Nouvelle sous-tâche » : « « Déblai » est déjà utilisée : on ne peut plus y ajouter de ligne dessous. Ajoutez plutôt une ligne à côté, sous « Terrassement ». » Le champ d'ajout sous son parent s'ouvre d'un clic. |
| `taskHasRecords` | **Suppression** d'une ligne qui porte des faits enregistrés, elle ou une ligne dessous : pointages, saisies de quantité, dépenses (même annulées), contrôles, notes, historique de taux, forfait figé dans un mois clos, et l'historique d'un pointage qui la nomme (corrigé ou déplacé, avant ou après : sans clé étrangère, il ne doit jamais nommer une ligne disparue) | Dans la fenêtre, qui reste ouverte : « Des saisies portent sur cette ligne : elle ne peut plus être supprimée. Vous pouvez la renommer. » |
| `planHasRecords` | **Suppression du planning entier** (« Recommencer » compris) dont une ligne est nommée par l'historique d'un pointage (corrigé ou déplacé), ou retenue par toute autre clé | Le planning reste ; « Recommencer » est refusé ; il se modifie ligne par ligne. |
| `worksiteCompleted` | Tout geste d'édition sur un chantier terminé entre-temps | « Ce chantier est terminé : son planning ne se modifie plus. » Le mode édition se ferme et le chantier est relu. |
| `planHasExpenses` / `planPaid` | Supprimer le planning entier | Les messages existants. `planPaid` : « Un forfait de ce planning a été payé dans un mois clos : le planning ne peut plus être supprimé. » |
| `invalid` sur `label` | Libellé vide ou trop long | Sous le champ, relié par `aria-describedby`. |
| 404 | Ligne supprimée entre-temps par quelqu'un d'autre | « Cette ligne n'existe plus. » Le planning est relu. |

Si le back préfère une liste des saisies en cause (« 12 pointages, 3 dépenses »), l'écran l'affiche. Ce n'est pas nécessaire pour la première version.

## Ce que la note ne fait pas

- **Déplacer une ligne** sous un autre parent, ou réordonner par glisser-déposer. `afterId` suffit pour ajouter à la fin, et le réordonnancement viendra plus tard si le terrain le demande.
- **Le mobile.** Il lit le planning, il ne l'édite pas.
- **Les libellés en plusieurs langues.** Une ligne saisie à la main a un seul libellé, celui tapé. Les traductions des modèles (`PLAN_LABEL_LOCALES`) ne s'appliquent qu'aux lignes venues d'un modèle.
- **Partir du bordereau.** Ce serait une autre source pour `POST …/plan`, à décider avec le PO.

## Tests prévus (web)

- « Partir de zéro » n'envoie rien et ouvre le champ « Nouvelle phase ». La première phase part en `POST …/plan/tasks` sans `parentId`.
- Ajouter une phase, puis une tâche dessous, puis une sous-tâche : les corps envoyés ont le bon `parentId` et le bon `afterId`.
- Pas de « ＋ » sur une sous-tâche.
- Renommer : Entrée envoie `PATCH { label }`, Échap n'envoie rien, et un libellé vide n'est pas envoyé.
- La confirmation de suppression compte les lignes de l'arbre (phase, tâches, sous-tâches), en fr et en ar.
- La confirmation dit que les affectations, les matières, le budget et les articles sans quantité partent avec la ligne.
- `taskHasRecords` laisse la fenêtre ouverte avec son message. `taskInUse`, sur un ajout, propose d'ajouter une ligne à côté.
- `worksiteCompleted` ferme le mode édition et le dit.
- Sans `worksite:manage` sur ce chantier, ou sur un chantier terminé, il n'y a ni « Modifier le planning » ni « Partir de zéro ».
