# 26 — Le fil d'activité du chantier

Note de conception, **sans code**. **Validée sur le principe par le tech lead le 7 décembre 2026** : la table d'événements, aucun montant dans le fil (provisoire, le PO peut le changer), un seul port d'écriture. Demande du PO, relayée par le tech lead le 7 décembre 2026 : **le fil d'activité devient la page d'accueil**, filtré par le chantier courant. Il n'y a pas d'API de publications : **le fil montre les événements réels** du chantier. Le front donne son avis ; le code vient après l'API des consommations.

## 1. La règle

**Un événement n'apparaît que si la personne peut lire, sur ce chantier, la donnée qui le porte.** Le droit de chaque sorte d'événement est celui de la route qui lit cette donnée (tableau §2). On ne crée aucun droit nouveau.

- **Aucun montant dans le fil, pour personne.** Le tech lead demandait « aucun montant sans `budget:read` ». Je propose plus simple : la même réponse pour tous, sans aucun montant. Les montants restent sur le tableau de bord des coûts (docs/20), sous `budget:read`. Un fil qui changerait de forme selon le droit serait une source de fuite de plus.
- **Rien de la paie** : ni taux, ni changement de taux, ni clôture de mois, ni avance (`expense.type = advance`), ni remboursement.
- **Un tiers extérieur** (maître d'ouvrage, bureau de contrôle) ne voit que les sortes ouvertes par ses droits sur le chantier. Il ne voit jamais les dépenses, quel que soit son profil, comme pour les montants.

## 2. Les sources

| Sorte (`kind`) | Ce qu'on affiche | Droit sur le chantier | Auteur connu aujourd'hui ? |
| --- | --- | --- | --- |
| `timesheet.validated` | « Pointage du 7 déc. validé : 12 présents, 2 absents » : **un événement par jour validé**, pas un par ouvrier | `timesheet:read` | oui (`validated_by_id`) |
| `timesheet.corrected` | « Pointage de Ali du 5 déc. corrigé », avec le motif | `timesheet:read` | oui |
| `progress.updated` | « Couche de base : 40 % → 60 % » | `worksite:read` | **non** : l'avancement est écrasé sur place, sans historique |
| `quantity.recorded` | « 120 ml de bordures T2 sur Bordures », PK de/à | `worksite:read` | oui (`entered_by_id`) |
| `control.checked` | « Essai de plaque : accepté », avec le nombre de photos | `worksite:read` | oui |
| `expense.recorded` / `expense.cancelled` | « Dépense : Carburant, sur Terrassement » (catégorie et libellé, **sans montant**) | `expense:read` | oui |
| `consumption.recorded` | « 12 t de grave sur Couche de base » | `worksite:read`, comme la lecture des consommations (docs/25) | oui, avec la future table |
| `equipment.assigned` / `equipment.released` | « Pelle CAT 320 affectée du 8 au 20 déc. » | `equipment:read` | **non** : pas d'auteur sur `equipment_assignments` |
| `plan.edited` | « Ligne ajoutée : Caniveaux », renommée, supprimée, dates déplacées | `worksite:read` | **non** : les éditions (docs/22) ne gardent pas d'historique |
| `delivery.received` | « Livraison reçue : 30 t de grave (BC 2026-0042) », sans prix | `purchase:read` | oui (`received_by_id`) |
| `journal.noted` | « Note au journal » et son début | `journal:read` | oui |

Les journées non validées n'apparaissent pas : le fil dit ce qui est **acté**, pas les saisies en cours.

## 3. La lecture : une table d'événements, alimentée à l'écriture

Les deux façons possibles :

- **A. Une union de requêtes**, une par source, fusionnées et triées à la lecture.
- **B. Une table `activity_events`**, écrite dans la **même transaction** que la donnée source.

**Je recommande B**, pour trois raisons :

1. **A ne peut pas montrer quatre sources sur onze.** L'avancement, le planning et les affectations sont modifiés sur place, sans trace : il n'y a rien à relire. Il faudrait de toute façon leur ajouter un historique, c'est-à-dire déjà une table d'événements, mais une par source.
2. **La pagination.** Un curseur stable sur l'union de onze requêtes, chacune avec ses droits, demande de relire chaque source à chaque page, puis de fusionner. B, c'est une seule requête indexée : `WHERE worksite_id = $1 AND kind = ANY($sortes_lisibles) AND (occurred_at, id) < $curseur ORDER BY occurred_at DESC, id DESC LIMIT $n`.
3. **Le texte est figé au moment de l'événement**, comme les libellés d'auteur ailleurs (`*_by_label`). Une tâche renommée plus tard ne réécrit pas ce qui s'est passé.

Ce que coûte B, et comment on le tient :

- **Chaque écriture concernée ajoute une ligne**, dans sa transaction : environ onze points d'écriture, qui passent tous par **un seul port**, `ActivityLog.record(tx, event)` (`src/app/shared/activity/`). Chaque module l'appelle avec la transaction de son écriture. Un `prisma.activityEvent.create` ailleurs que dans son adaptateur est interdit, et une règle ESLint `no-restricted-syntax` le refuse. Le port vérifie que `params` ne contient aucun montant (`moneyKeysIn`) avant d'écrire.
- **Un test d'intégration par sorte** vérifie que l'écriture produit son événement. **Un test de catalogue** s'appuie sur le port : il espionne `ActivityLog.record` pendant le parcours de chaque écriture et vérifie que chaque `kind` du contrat a été écrit au moins une fois, avec des `params` sans montant.
- **La table démarre vide.** Une reprise unique, dans la migration, remplit le passé des sources datées et signées : dépenses, livraisons, journal, contrôles, quantités, pointages validés. Les quatre sources sans trace commencent au déploiement. C'est dit dans le fil (« L'activité est suivie depuis le 10 décembre »).
- **Une table figée**, comme les remboursements : un déclencheur refuse UPDATE et DELETE, sauf la purge de la démo. Une annulation est un nouvel événement, jamais une ligne réécrite.
- **Colonnes** :
  - `id`, `organization_id`, `worksite_id` ;
  - `kind`, `occurred_at`, puis `actor_id` et `actor_label`, nullables ;
  - `task_id` et `task_label`, nullables ;
  - `subject_id`, l'identifiant de la donnée source, pour un lien ;
  - `params jsonb`, ce que le client met en mots. **Jamais de montant** : un test de catalogue passe `moneyKeysIn` sur chaque `kind`.
  - Index sur `(worksite_id, occurred_at DESC, id DESC)`. Clé étrangère composite `(worksite_id, organization_id)`.

## 4. La route et le contrat

`GET /worksites/:id/activity?cursor=&limit=` sous `worksite:read`, avec la garde habituelle : 404 pour un chantier hors de portée ou d'une autre entreprise.

- **Du plus récent au plus ancien.** `limit` vaut 20 par défaut, 50 au plus, sinon 400 `invalid`.
- **Le curseur est opaque** (`occurred_at` et `id`, encodés) ; `nextCursor` vaut `null` à la fin. Un curseur illisible donne 400 `invalid`.
- **Les sortes lisibles sont calculées une fois** par `grantAllows` sur le chantier, puis passées à la requête. Rien n'est filtré après coup : une page n'est jamais trouée par les droits.

Dans shared (`activity.interface.ts`) :

```ts
export const ACTIVITY_KINDS = ['timesheet.validated', 'timesheet.corrected', 'progress.updated', /* … §2 */] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** The permission each kind is read under, on the worksite (docs/26 §2): the API and the tests read the same table. */
export const ACTIVITY_READ: Record<ActivityKind, Permission>;

export interface IActivityItem {
  id: string;
  kind: ActivityKind;
  /** ISO instant; the client shows it on the site's clock. */
  occurredAt: string;
  /** Null for what nobody signed (a reprise, a trigger). */
  actor: { id: string | null; label: string } | null;
  task: { id: string; label: string } | null;
  /** The source, to open it — when it still exists and the reader may. */
  subjectId: string | null;
  /** What the client words `activity.<kind>` with: names, days, quantities, units. Never an amount. */
  params: Readonly<Record<string, string | number | null>>;
}

export interface IActivityPage {
  items: IActivityItem[];
  nextCursor: string | null;
}
```

Le client traduit `activity.<kind>` en fr et en ar avec `params`, sur le modèle de `FieldError.params` (#384).

## 5. Le résumé en tête du fil

**Ce qui existe déjà**, sous `worksite:read` : `GET /my/worksites/:id` (`IMyWorksite`) donne l'avancement, l'avancement prévu à ce jour, le retard en jours, la santé (`ok`, `late`, `control`), les phases, les prochaines étapes et le nombre de membres. **C'est assez pour l'en-tête** : le front le compose sans nouvelle route.

**Ce qui manque**, à ajouter plus tard sans casser `IMyWorksite` :

- « **Aujourd'hui** » : présents pointés et jour validé ou non, sous `timesheet:read`. Les grandeurs (`gaps.unvalidatedDays`) le disent déjà en partie, sous `worksite:read`.
- Les **alertes du planning** (retard, contrôle manquant ou refusé) : elles sont déjà dans `GET /worksites/:id/figures`, bloc `plan.alerts`. Le front peut en afficher le nombre.
- **Le coût à date contre le budget** : seulement pour `budget:read`, depuis `GET /worksites/:id/finances`, dans une carte à part et jamais dans le fil. Le front ne l'appelle que si `grantedPermissions` contient `budget:read` sur le chantier.

## 6. Découpage

1. Contrat (shared) : `ACTIVITY_KINDS`, `ACTIVITY_READ`, `IActivityItem`, `IActivityPage`. Relu par le front et le mobile.
2. API, première PR : la migration (table, déclencheur, reprise), le port `ActivityLog`, la route, et les écrivains des sources signées (pointage validé et corrigé, quantités, contrôles, dépenses, livraisons, journal).
3. API, seconde PR : les quatre sources sans trace (avancement, planning, affectations d'engins) et les consommations, une fois leur table là.
4. Web : la page d'accueil (en-tête et fil), puis le mobile.

Une seule migration ouverte à la fois : celle-ci passe après les consommations et le mode de paie, sauf décision contraire du tech lead.

## 7. Questions ouvertes (décisions provisoires)

1. **Aucun montant pour personne** (provisoire), ou des montants pour `budget:read` ? Je recommande aucun montant : une seule forme de réponse, et le tableau de bord porte déjà les montants.
2. **Le pointage** : un événement par jour validé (provisoire), ou aussi les saisies non validées ?
3. **Les absences typées** du mode de paie (docs/21) : jamais dans le fil (provisoire). Le congé d'un ouvrier n'a pas à être lu par tout le chantier.
4. **La rétention** : tout garder (provisoire). La table grossit d'environ une ligne par saisie actée.
