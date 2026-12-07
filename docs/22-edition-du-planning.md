# Éditer le planning d'un chantier (note d'écran, avant les routes)

> Statut : **proposition du front**, à valider par le tech lead avant la fin des routes du back. Référence : issue #317 (« Planning : seulement à partir d'un modèle »). Routes prévues par le back après D1 : ajouter, renommer et supprimer une ligne.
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
| Ajouter une phase, une tâche ou une sous-tâche | `POST /worksites/:worksiteId/plan/tasks { parentId?, label, afterId?, plannedStart?, plannedEnd? }` | `plan:manage` sur ce chantier |
| Renommer | `PATCH /worksite-tasks/:id { label }` | idem |
| Supprimer une ligne et ce qu'elle contient | `DELETE /worksite-tasks/:id` | idem |
| Partir de zéro | `POST /worksites/:id/plan` sans `templateId` ni `organizationPlanId` : un planning vide | idem |

Le niveau se déduit du parent. Sans parent, c'est une phase ; sous une phase, une tâche ; sous une tâche, une sous-tâche. Une sous-tâche n'a pas d'enfant.

**À confirmer par le back** :
1. Un planning vide est-il bien autorisé par `POST /worksites/:id/plan` sans source ?
2. Les codes des refus. La note suppose `taskInUse` et `taskHasRecords` (voir plus bas), plus `form.errors.invalid` sur `label`.
3. La réponse : la ligne créée ou modifiée, ou le planning entier ? Le front relit de toute façon `GET …/plan`, mais une ligne rendue permet de garder le focus dessus.

## L'écran

L'édition se fait **sur l'écran Planning existant**, pas sur un écran à part. La personne qui a `plan:manage` voit un bouton « Modifier le planning ». Il fait passer la liste en mode édition ; le Gantt reste visible mais n'est pas éditable dans ce mode.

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

« Partir de zéro » est un bouton à part, pas une entrée de la liste. Choisir un modèle reste le chemin conseillé, mis en avant ; partir de zéro est un choix explicite. Après le clic, l'écran passe directement en mode édition avec le champ « Nouvelle phase » ouvert.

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
- **Ajouter** envoie `label` et `parentId`, plus `afterId` égal à la dernière ligne du même parent, pour ajouter à la fin. Le champ reste ouvert et vide après succès, pour saisir plusieurs lignes à la suite.
- Les dates ne se saisissent pas ici. Une ligne neuve n'a pas de dates, et « Modifier les dates », qui existe déjà, les donne ensuite. On évite ainsi un deuxième formulaire de dates.
- Chaque bouton a un nom accessible complet, par exemple « Renommer Déblai » ou « Supprimer Terrassement ». Les libellés passent entre `⁨…⁩` dans les phrases, comme ailleurs.
- **Terminé** quitte le mode édition. Il n'y a rien à enregistrer en bloc : chaque geste est déjà envoyé.

### Supprimer : la confirmation dit ce qui part

`DELETE` emporte la ligne et tout ce qu'elle contient. La confirmation (`ConfirmDialog`, ton `danger`) donne le compte, calculé sur l'arbre déjà chargé :

```
┌ Supprimer « Terrassement » ? ─────────────────────────┐
│ La phase et ses 2 tâches et 5 sous-tâches seront      │
│ supprimées : 8 lignes en tout.                        │
│                                 [ Annuler ] [Supprimer]│
└───────────────────────────────────────────────────────┘
```

- Une ligne sans enfant affiche simplement « La tâche « Décapage » sera supprimée. »
- Les nombres passent par ICU `plural`, en fr et en ar (les formes `one`, `two`, `few`, `many` et `other` de l'arabe).
- Comme pour le retrait d'un ouvrier (#324), la fenêtre ne se ferme **qu'en cas de succès**. En cas de refus, elle reste ouverte et le dit.

### Les refus, dits à l'écran

| Code (à confirmer) | Quand | Ce que l'écran dit |
| --- | --- | --- |
| `taskInUse` | La ligne, ou une ligne dessous, a des ouvriers ou des engins affectés | « Des ouvriers ou des engins sont affectés à cette ligne, ou à une ligne dessous. Retirez-les d'abord, depuis l'onglet « Qui travaille où ». » Avec un lien vers `/#tasks`. |
| `taskHasRecords` | Des pointages, de l'avancement, des quantités, des dépenses, des contrôles ou un forfait payé portent sur la ligne ou dessous | « Des saisies portent sur cette ligne : elle ne peut plus être supprimée. Vous pouvez la renommer. » |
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

- « Partir de zéro » envoie `POST …/plan` sans source, puis ouvre le champ « Nouvelle phase ».
- Ajouter une phase, puis une tâche dessous, puis une sous-tâche : les corps envoyés ont le bon `parentId` et le bon `afterId`.
- Pas de « ＋ » sur une sous-tâche.
- Renommer : Entrée envoie `PATCH { label }`, Échap n'envoie rien, et un libellé vide n'est pas envoyé.
- La confirmation de suppression compte les lignes de l'arbre (phase, tâches, sous-tâches), en fr et en ar.
- `taskInUse` et `taskHasRecords` laissent la fenêtre ouverte avec leur message. `taskInUse` affiche un lien vers `/#tasks`.
- Sans `plan:manage` sur ce chantier, il n'y a ni « Modifier le planning » ni « Partir de zéro ».
