# 26 — Le fil d'activité du chantier

Note de conception, **sans code**. **Validée sur le principe par le tech lead le 7 décembre 2026** : la table d'événements, un seul port d'écriture. **Le PO a tranché le même jour** : toute l'équipe voit tout le fil, avec le masquage du §1. Demande du PO, relayée par le tech lead le 7 décembre 2026 : **le fil d'activité devient la page d'accueil**, filtré par le chantier courant. Il n'y a pas d'API de publications : **le fil montre les événements réels** du chantier. Le front donne son avis ; le code vient après l'API des consommations.

## 1. La règle

**Décision du PO (7 décembre 2026) : toute l'équipe voit tout le fil.** Toute personne qui a `worksite:read` sur le chantier voit l'activité de tous, sans filtre par sorte. C'est une seule vérification, celle de la route, et il n'y a plus de calcul des sortes lisibles.

**Ce qui reste masqué malgré tout, pour tout le monde :**

- **Aucun montant**, pour personne. Les montants restent sur le tableau de bord des coûts (docs/20), sous `budget:read`. Le port d'écriture refuse un `params` qui en contient (`moneyKeysIn`).
- **Rien de la paie** : ni taux, ni changement de taux, ni clôture de mois, ni avance (`expense.type = advance`), ni remboursement, ni correction ou validation de paie. Ces écritures n'appellent jamais `ActivityLog.record`, et un test le vérifie.
- **Aucun texte libre** : ni le motif d'une correction de pointage, ni le motif d'une réouverture, ni le texte d'une note au journal. Un texte libre lu par toute l'équipe pourrait dire le type d'une absence ou un montant de paie (relecture du front). Le motif reste dans l'historique de sa source (correction du pointage, historique de la tâche, journal), sous les droits de cette source.
- **Jamais le type d'une absence** (congé payé, sans solde, non justifiée, docs/21) : le fil dit seulement « absent », et les compteurs du pointage disent « N absents ».
- **Une ligne de planning ne nomme jamais une personne** (relecture de sécurité du 11 décembre 2026). Le fil lit une ligne de planning dans `task.label`, figé au moment de l'événement (§3), alors que le nom d'une personne ne l'est jamais. Un nom n'arrive donc que par `actor`, et, pour `timesheet.corrected` seulement, par `subjectLabel`, tous deux lus au moment de la lecture. Le web ne met dans la place de la ligne que `task.label`, et le nom de l'ouvrier seulement dans `timesheet.corrected`. Un test le vérifie pour chaque sorte (`activity-text.spec.ts`).
- **Les tiers extérieurs** (maître d'ouvrage, bureau de contrôle : un accès marqué extérieur) ne voient que **l'avancement et le planning** : les sortes `task.done`, `task.reopened`, `control.checked` et `plan.edited`, et les attachements (`measurement.*`, §4). Cette liste est fixe dans le contrat (`ACTIVITY_OUTSIDE_KINDS`) ; elle ne dépend pas de leurs droits. Ranger `control.checked` dans l'avancement est **provisoire** : un contrôle dit où en est une ligne, pas ce qu'elle coûte. **`quantity.recorded` n'en fait pas partie** (décision provisoire, relecture de sécurité du 10 décembre 2026). Additionnés, les relevés redonneraient les quantités de l'entreprise, que l'attachement lui cache (`forOutsideParty`, #552), ainsi que les libellés du marché, lus sous `contract:read`. L'extérieur suit l'avancement par les attachements.
- **Les quantités relevées restent visibles à toute l'équipe du chantier** (`worksite:read`) : la quantité, l'unité, les PK, la ligne du planning et le libellé de l'article du marché, **jamais un prix**. Le lien vers l'article (`subjectId`) n'est donné qu'avec `contract:read`. **Décision du PO du 11 décembre 2026.**

## 2. Les sources

Toutes les sortes se lisent sous `worksite:read` (§1). La colonne « extérieurs » dit ce qu'un tiers extérieur en voit.

| Sorte (`kind`) | Ce qu'on affiche | Extérieurs | Auteur connu aujourd'hui ? |
| --- | --- | --- | --- |
| `timesheet.validated` | « Pointage du 7 déc. validé : 12 présents, 2 absents » : **une entrée par jour validé, écrite une fois**, pas une par ouvrier, jamais le type d'absence. Les comptes sont ceux du jour au moment de la validation. Un ouvrier pointé après la validation est une correction du jour validé (avec un motif) : il écrit un `timesheet.corrected`, jamais une seconde validation, car un jour validé ne se valide pas deux fois | non | oui (`validated_by_id`) |
| `timesheet.corrected` | « Pointage de Ali du 5 déc. corrigé », **sans le motif**, jamais le type d'absence ni le taux | non | oui |
| `task.done` / `task.reopened` | « Pose des regards marquée faite », « … rouverte » (docs/27 ; le motif reste dans l'historique de la tâche, pas dans le fil) | oui | oui (`task_completions`) |
| `quantity.recorded` | « 120 ml de bordures T2 sur Bordures », PK de/à | non (§1) | oui (`entered_by_id`) |
| `control.checked` | « Essai de plaque : accepté », avec le nombre de photos | oui (provisoire) | oui |
| `expense.recorded` / `expense.cancelled` | « Dépense : Carburant, sur Terrassement » (catégorie et libellé, **sans montant** ; jamais une avance) | non | oui |
| `consumption.recorded` | « 12 t de grave sur Couche de base » | non | oui, avec la future table |
| `equipment.assigned` / `equipment.released` | « Pelle CAT 320 affectée du 8 au 20 déc. » | non | **non** : pas d'auteur sur `equipment_assignments` |
| `plan.edited` | « Ligne ajoutée : Caniveaux », renommée, supprimée, dates déplacées | oui | **non** : les éditions (docs/22) ne gardent pas d'historique |
| `delivery.received` | « Livraison reçue : 30 t de grave (BC 2026-0042) », sans prix | non | oui (`received_by_id`) |
| `journal.noted` | « Note au journal du 7 déc. », **sans son texte** (qui l'ouvre la lit sous `journal:read`) | non | oui |

Les journées non validées n'apparaissent pas : le fil dit ce qui est **acté**, pas les saisies en cours.

## 3. La lecture : une table d'événements, alimentée à l'écriture

Les deux façons possibles :

- **A. Une union de requêtes**, une par source, fusionnées et triées à la lecture.
- **B. Une table `activity_events`**, écrite dans la **même transaction** que la donnée source.

**Je recommande B**, pour trois raisons :

1. **A ne peut pas montrer quatre sources sur onze.** L'avancement, le planning et les affectations sont modifiés sur place, sans trace : il n'y a rien à relire. Il faudrait de toute façon leur ajouter un historique, c'est-à-dire déjà une table d'événements, mais une par source.
2. **La pagination.** Un curseur stable sur l'union de onze requêtes, chacune avec ses droits, demande de relire chaque source à chaque page, puis de fusionner. B, c'est une seule requête indexée : `WHERE worksite_id = $1 AND kind = ANY($sortes_lisibles) AND (occurred_at, id) < $curseur ORDER BY occurred_at DESC, id DESC LIMIT $n`.
3. **Le texte est figé au moment de l'événement**, comme les libellés d'auteur ailleurs (`*_by_label`). Une tâche renommée plus tard ne réécrit pas ce qui s'est passé. **Sauf le nom d'une personne**, qui n'est jamais figé (relecture de sécurité du 11 décembre 2026) : figé dans une ligne qu'on ne modifie plus, il ne pourrait plus être effacé, ni à la suppression d'un ouvrier ni sur une demande d'effacement (/suppression-compte).

Ce que coûte B, et comment on le tient :

- **Chaque écriture concernée ajoute une ligne**, dans sa transaction : environ onze points d'écriture, qui passent tous par **un seul port**, `ActivityLog.record(tx, event)` (`src/app/shared/activity/`). Chaque module l'appelle avec la transaction de son écriture. Un `prisma.activityEvent.create` ailleurs que dans son adaptateur est interdit, et une règle ESLint `no-restricted-syntax` le refuse. Le port vérifie que `params` ne contient aucun montant (`moneyKeysIn`) avant d'écrire.
- **Un test d'intégration par sorte** vérifie que l'écriture produit son événement. **Un test de catalogue** s'appuie sur le port : il espionne `ActivityLog.record` pendant le parcours de chaque écriture et vérifie que chaque `kind` du contrat a été écrit au moins une fois, avec des `params` sans montant.
- **La table démarre vide.** Une reprise unique, dans la migration, remplit le passé des sources datées et signées : dépenses, livraisons, journal, contrôles, quantités, pointages validés. Les quatre sources sans trace commencent au déploiement. C'est dit dans le fil (« L'activité est suivie depuis le 10 décembre »), par `trackedSince`.
- **Une table figée**, comme les remboursements : un déclencheur refuse UPDATE et DELETE, sauf la purge de la démo. Une annulation est un nouvel événement, jamais une ligne réécrite.
- **Colonnes** :
  - `id`, `organization_id`, `worksite_id` ;
  - `kind`, `occurred_at`, puis `actor_id`, nullable : le compte seulement, **jamais son nom**, lu au moment de la lecture. Un compte effacé laisse l'événement sans personne ;
  - `task_id` et `task_label`, nullables. Une ligne du planning nomme un travail, **jamais une personne** : son libellé est figé, et ne doit donc pas porter de nom ;
  - `subject_id`, l'identifiant de la donnée source, pour un lien, et `subject_label`, son nom figé, **sauf pour un ouvrier** (`timesheet.corrected`) : un CHECK de la base et `ActivityLog.record` le refusent. Le nom de l'ouvrier se lit au moment de la lecture, par `subject_id`. Un ouvrier supprimé, effacé ou d'une autre entreprise ne nomme personne ;
  - **À la lecture**, `actor_id`, `task_id` et `subject_id` se résolvent par des lectures filtrées par entreprise (l'annuaire, `TENANT_PRISMA`), jamais par une jointure brute ;
  - `params jsonb`, ce que le client met en mots. **Jamais de montant** : un test de catalogue passe `moneyKeysIn` sur chaque `kind`.
  - Index sur `(worksite_id, occurred_at DESC, id DESC)`. Clé étrangère composite `(worksite_id, organization_id)`.

## 4. La route et le contrat

`GET /worksites/:id/activity?cursor=&limit=` sous `worksite:read`, avec la garde habituelle : 404 pour un chantier hors de portée ou d'une autre entreprise.

- **Du plus récent au plus ancien.** `limit` vaut 20 par défaut, 50 au plus, sinon 400 `invalid`.
- **Le curseur est opaque** (`occurred_at` et `id`, encodés) ; `nextCursor` vaut `null` à la fin. Un curseur illisible donne 400 `invalid`.
- **`subjectId`**, le lien vers la source, est donné seulement à qui peut l'ouvrir : `ACTIVITY_OPEN[kind]` sur le chantier (par exemple `expense:read` pour une dépense, `journal:read` pour une note). Sans ce droit, l'évènement reste visible, sans lien. C'est le seul calcul par lecteur, et il ne retire jamais un évènement.
- **Une seule vérification** : `worksite:read` sur le chantier. Pour un accès extérieur, la requête prend `kind = ANY(ACTIVITY_OUTSIDE_KINDS)` ; sinon, toutes les sortes. Rien n'est filtré après coup : une page n'est jamais trouée.

Dans shared : `interfaces/activity.interface.ts` et `activity/activity-rules.ts`. Le contrat a été convenu le 10 décembre 2026 entre le back, le front et le mobile, et le nom `ACTIVITY_OUTSIDE_KINDS` a été validé par le tech lead. Le code fait foi. L'essentiel :

- **`ACTIVITY_PARAMS[kind]`** liste les clés de chaque sorte et la forme de leur valeur : un jour, un compte, une quantité, une unité, une référence, ou un code d'une liste fermée. **Jamais de texte libre, jamais un nom.** Qui a agi est dans `actor.label`, la chose concernée dans `subjectLabel` (matière, engin, ligne du marché, ouvrier ; un contrôle n'a pas de nom), la ligne du planning dans `task.label`. Le type `ActivityParams` en découle, ce qui permet de vérifier le formatage des clients à la compilation.
- **`activityParamsProblems(kind, params)`** : le port d'écriture de l'API refuse tout ce qu'elle signale. `moneyKeysIn` reste en plus.
- **Une sorte n'est jamais retirée ni changée** : une nouvelle formulation donne une nouvelle sorte. À la réception, `kind` est une `string` (`IActivityItemReceived`) et le client ignore ce qu'il ne connaît pas (`knownActivity`). Une page peut donc paraître courte, et `nextCursor` fait foi.
- **Les sortes ajoutées depuis le §2** :
  - `equipment.logged` donne les heures seulement, ni gasoil ni note, et n'est pas visible des extérieurs ;
  - `measurement.submitted`, `measurement.signed` et `measurement.refused` sont visibles des extérieurs, sans motif.
- **Un lecteur extérieur** passe par `activityForOutside`, champ par champ. Ne lui parviennent :
  - que les sortes de `ACTIVITY_OUTSIDE_KINDS` ;
  - **l'acteur seulement quand c'est lui-même**, ce qui exclut le nom d'un salarié et celui de qui a enregistré une signature sur papier ;
  - aucun nom de sujet (`subjectLabel`, `ACTIVITY_OUTSIDE_SUBJECTS` vide) : jamais un ouvrier, une matière ou un engin, et aucune sorte qu'il voit n'en a ;
  - `params`, `task` et `actor` rebâtis à partir des seules clés du contrat ;
  - **aucun lien** : `subjectId` vaut toujours null pour un extérieur. C'est une **décision provisoire**, plus prudente que la règle `ACTIVITY_OPEN` donnée plus haut. Elle sera rouverte quand un extérieur pourra ouvrir la source (un attachement, par exemple).
  Le nom de la ligne du planning reste : il voit déjà le planning.
- **La pagination** : 20 éléments par défaut, 50 au plus (`ACTIVITY_PAGE`). Un curseur mal formé donne 400 `activity.errors.invalidCursor`. Pour rafraîchir, le client relit la première page. Il ne garde les suivantes que si cette page contient l'élément le plus récent déjà connu, sinon il repart d'elle seule.
- **Le mobile** lit en ligne seulement, sans rien garder sur le téléphone, jusqu'à décision contraire.

Le client traduit `activity.<kind>` en fr et en ar avec `params`, sur le modèle de `FieldError.params` (#384).

## 5. Le résumé en tête du fil

**Ce qui existe déjà**, sous `worksite:read` : `GET /my/worksites/:id` (`IMyWorksite`) donne l'avancement, l'avancement prévu à ce jour, le retard en jours, la santé (`ok`, `late`, `control`), les phases, les prochaines étapes et le nombre de membres. **C'est assez pour l'en-tête** : le front le compose sans nouvelle route.

**Ce qui manque**, à ajouter plus tard sans casser `IMyWorksite` :

- « **Aujourd'hui** » : présents pointés et jour validé ou non, sous `timesheet:read`. Les grandeurs (`gaps.unvalidatedDays`) le disent déjà en partie, sous `worksite:read`.
- Les **alertes du planning** (retard, contrôle manquant ou refusé) : elles sont déjà dans `GET /worksites/:id/figures`, bloc `plan.alerts`. Le front peut en afficher le nombre.
- **Le coût à date contre le budget** : seulement pour `budget:read`, depuis `GET /worksites/:id/finances`, dans une carte à part et jamais dans le fil. Le front ne l'appelle que si `grantedPermissions` contient `budget:read` sur le chantier.

## 6. Découpage

1. Contrat (shared) : `ACTIVITY_KINDS`, `ACTIVITY_OUTSIDE_KINDS`, `IActivityItem`, `IActivityPage`. Relu par le front et le mobile.
2. API, première PR : la migration (table, déclencheur, reprise), le port `ActivityLog`, la route, et les écrivains des sources signées (pointage validé et corrigé, quantités, contrôles, dépenses, livraisons, journal).
3. API, seconde PR : les sources sans trace (planning, affectations d'engins), la case « faite » une fois `task_completions` là (docs/27), et les consommations une fois leur table là.
4. Web : la page d'accueil (en-tête et fil), puis le mobile.

**Les drapeaux restent fermés tant que la route n'existe pas** (tech lead, 10 décembre 2026). `ACTIVITY_FEED_READY` côté web, et son pendant côté mobile, ne s'ouvrent pas avant que l'API réponde à `GET /worksites/:id/activity`. On peut écrire et relire les écrans avant, mais pas les montrer.

**Ouverture** (tech lead, 11 décembre 2026) : le web et le mobile ouvrent leur drapeau dans deux PR fusionnées ensemble, **après** le déploiement de l'API sur dev, quand `GET /worksites/:id/activity` y répond. Le testeur passe ensuite sur les deux. Sur le mobile, l'onglet « Activité » est proposé, mais le chantier s'ouvre toujours sur « Phases » : le fil n'est lu qu'une fois son onglet choisi, en ligne seulement.

Une seule migration ouverte à la fois : celle-ci passe après les consommations et le mode de paie, sauf décision contraire du tech lead.

## 7. Questions ouvertes (décisions provisoires)

1. **Le pointage** : un événement par jour validé (provisoire), ou aussi les saisies non validées ?
2. **La rétention** : tout garder (provisoire). La table grossit d'environ une ligne par saisie actée.
