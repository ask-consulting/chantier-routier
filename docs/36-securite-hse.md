# 36 — Sécurité sur le chantier (HSE) : accidents, presqu'accidents, causeries (note de conception)

Statut : **proposition du mobile (11 décembre 2026), à valider par le tech lead**, puis à relire
par le back (API, base) et par la sécurité (droits, données sensibles). Rien n'est codé.
Le PO doit trancher ce qu'on garde, et combien de temps (§8).
C'est le §3.16 de docs/02, et le point 4 de l'inventaire des écarts du mobile.

## 1. Ce que le chef de chantier doit pouvoir faire, depuis son téléphone

1. **Déclarer un accident ou un presqu'accident** au moment où il arrive, même sans réseau :
   ce qui s'est passé, où, quand, qui a été touché, la gravité, ce qui a été fait tout de
   suite, et 0 à 6 photos.
2. **Tenir une causerie sécurité** : le sujet, la date, et les participants, repris des
   présents du pointage du jour, en un geste.
3. **Suivre les suites données** (le conducteur, sur le web d'abord) : les actions décidées,
   à qui, pour quand, faites ou non. L'événement est clos quand toutes le sont.

Le « + » du mobile a déjà une entrée « Signaler un problème — Panne, retard, accident »,
désactivée (`app/compose.tsx`). C'est là que la déclaration s'ouvre.

**Hors de cette note** : les listes de contrôle des protections et de la signalisation
(§3.16, 2e point). Elles reprennent les modèles de contrôle de §3.7 et feront une note à part.
Les statistiques (taux de fréquence et de gravité) et la déclaration à l'assurance ou à la
CNAM restent aussi hors du MVP : l'app garde ce qu'il faut pour les remplir, elle ne les
envoie pas.

## 2. La déclaration

| Champ | Obligatoire | Remarque |
|---|---|---|
| `kind` | oui | `accident` ou `near_miss` (presqu'accident : personne n'a été blessé) |
| `occurredAt` | oui | La date et l'heure, **dites par le chef**. Par défaut, maintenant. Jamais dans le futur, au plus 7 jours avant l'envoi. |
| `taskId` | non | La ligne du planning où c'est arrivé, quand il y en a une |
| `place` | non | Un texte court (≤ 120) : « PK 2+300, côté droit », « dépôt » |
| `description` | oui | Ce qui s'est passé (≤ 2 000). **Les faits, pas un jugement** : c'est rappelé sous le champ. |
| `victims` | si accident | 1 à 10 ouvriers du chantier (`workerId`), **jamais un texte libre** (§5) |
| `severity` | si accident | `first_aid` (soins sur place), `medical` (vu par un médecin, sans arrêt), `lost_time` (arrêt de travail), `serious` (hospitalisation, ou pire) |
| `immediateActions` | non | Ce qui a été fait tout de suite (≤ 1 000) |
| `photos` | non | 0 à 6, de sorte `hse_photo` (images seulement), envoyées d'abord comme les photos de contrôle |
| `requestId` | oui | Choisi par le téléphone : un renvoi après une coupure ne crée pas de doublon |

**Ce qu'on ne demande pas, exprès** : la nature de la blessure, la partie du corps, un
diagnostic, un certificat médical. Ce sont des données de santé, et l'app n'en a pas besoin
pour suivre les suites : la gravité en quatre niveaux suffit. Si le PO ou un marché en exige
davantage, il faudra d'abord l'avis juridique (§8).

**Le presqu'accident** n'a pas de victime ni de gravité : il compte autant qu'un accident
pour la prévention, et il doit être aussi simple à déclarer (trois champs, une photo).

### 2.1 Une déclaration ne s'efface pas

C'est une pièce : en cas de litige ou de contrôle, on doit pouvoir montrer ce qui a été dit,
et quand. Une déclaration n'est donc **jamais supprimée**, ni par son auteur ni par un
administrateur. Elle se **corrige** avec un motif, et la version d'avant reste lisible pour
qui a `hse:read`, comme une correction de pointage. Une déclaration faite par erreur est
**annulée**, avec un motif, et reste visible comme annulée.

### 2.2 Les suites

| Champ | Remarque |
|---|---|
| `text` | L'action décidée (≤ 500) |
| `ownerId` | Le compte qui s'en charge (optionnel) |
| `dueOn` | Pour quand (optionnel) |
| `doneAt`, `doneBy` | Quand elle est faite |

L'événement a un état calculé : `open` tant qu'une suite n'est pas faite (ou qu'aucune n'a
été décidée sur un accident), `closed` sinon. Clore sans suite un accident demande un motif.

## 3. La causerie sécurité

| Champ | Obligatoire | Remarque |
|---|---|---|
| `date` | oui | Le jour du chantier (`siteToday`), pas plus de 7 jours avant |
| `topic` | oui | Un sujet de la liste (§3.1) ou un texte (≤ 120) |
| `participants` | oui | 1 à 200 ouvriers du chantier |
| `notes` | non | ≤ 1 000 |
| `photo` | non | Une photo de la feuille signée, quand l'entreprise en garde une (`hse_photo`) |
| `requestId` | oui | Comme la déclaration |

**Repris du pointage** : à l'ouverture, les participants proposés sont **les présents du
pointage de ce jour** sur ce chantier, tous cochés. Le chef décoche les absents à la
causerie, et peut ajouter un ouvrier du chantier qui n'est pas pointé. Sans réseau, la liste
vient du pointage gardé sur le téléphone (`KeptDay`) et de la file, comme « comme hier ».
Rien n'est écrit dans le pointage : la causerie le lit seulement.

### 3.1 Les sujets proposés

Une liste courte dans shared, avec ses mots en fr et en tounsi, et un texte libre :
travail près de la circulation, engins et angles morts, tranchées et talus, chaleur et
eau, port des protections (casque, gilet, chaussures), levage, produits (bitume, ciment),
rangement du chantier. La liste se complète sans migration : c'est un code, pas une table.

## 4. Sur le téléphone

- **Déclarer** : le « + », puis « Signaler un accident ». Un écran, trois blocs : quoi
  (accident ou presqu'accident, puis la description), qui (les victimes, choisies dans
  l'équipe du chantier, et la gravité), et les photos. Le reste est replié.
- **Hors ligne** : la déclaration et ses photos partent dans la file, comme une livraison,
  avec un `requestId`. Elles sont gardées **par compte**, effacées en quittant le compte, et
  pas plus de 7 jours (règle du mobile). Un refus de l'API reste lisible sur la ligne, comme
  au pointage.
- **Rien de lu n'est gardé** : la liste des événements et leurs détails se lisent en ligne
  seulement, jamais gardés sur le téléphone. Ce sont des données sensibles, au même titre
  qu'un montant.
- **La causerie** : depuis « Ma journée » (« Causerie du jour ») et depuis le « + ». Elle
  tient sur un écran : le sujet, la liste cochée, « Enregistrer ».
- **Les mots** : en tounsi parlé et en français. « Accident » se dit « حادث » (déjà dans le
  journal), « presqu'accident » sera à proposer au PO.

## 5. Qui voit quoi

Trois permissions nouvelles, par chantier comme les autres :

| Permission | Pour | Rôles par défaut |
|---|---|---|
| `hse:report` | Déclarer un événement, tenir une causerie | chef de chantier, conducteur, admin |
| `hse:read` | Lire les événements du chantier, **avec le nom des victimes** | conducteur, admin, et un futur rôle « responsable sécurité » |
| `hse:manage` | Corriger, annuler, décider et clore les suites | conducteur, admin |

Les règles qui comptent :

1. **L'auteur relit sa déclaration** sans `hse:read` : le chef qui a déclaré voit ce qu'il a
   envoyé, et l'état des suites. Il ne voit pas les déclarations des autres. « L'auteur » se
   lit par `hse_events.reported_by_id` (§7) : **un compte supprimé perd cet accès**, puisque
   la colonne passe à NULL. Sans `hse:read`, l'auteur ne voit ni les photos (point 6) ni les
   versions d'avant une correction (§7, point 3).
2. **Le nom d'une victime** n'apparaît que pour `hse:read`. Partout ailleurs, on écrit « un
   ouvrier » (« 1 accident, 1 blessé »).
3. **Le fil d'activité** (docs/26) dit « Accident déclaré » ou « Presqu'accident déclaré »,
   avec la gravité, **sans victime, sans description, sans photo**. Même règle que pour une
   ligne de planning : rien qui nomme une personne n'y est figé.
4. **Un ouvrier** (`WORKER`) ne voit rien de la HSE dans le MVP. Qu'une victime puisse lire sa
   propre déclaration est une question au PO (§8).
5. **Un intervenant extérieur** (§3.17) ne voit jamais un événement HSE dans le MVP. Si un
   maître d'ouvrage exige des chiffres, ce seront des comptes, sans nom, dans une note à part.
6. **Les photos.** Une photo de victime peut montrer une blessure : c'est alors une donnée de
   santé. Les photos `hse_photo` se lisent donc **sous `hse:read` seulement**. L'auteur, une fois
   la déclaration envoyée, voit seulement combien il en a jointes (« 3 photos »), sans les
   ouvrir : il les a prises, il n'a pas besoin de les relire dans l'app, et le téléphone
   n'en garde aucune copie après l'envoi (la file les efface). Elles passent par le même
   nettoyage des métadonnées que les autres (`files/domain/image-metadata.ts`), et leur
   conservation suit la décision du PO (§8).
7. **La causerie** : les participants sont lisibles avec `timesheet:read` ou `hse:read`.
   Ce n'est pas une donnée de santé, mais c'est une liste de personnes.

La sécurité relira en particulier les points 1, 2, 3 et 6.

## 6. Le contrat proposé (shared)

```ts
// enums/hse.enums.ts
export enum HseEventKind { ACCIDENT = 'accident', NEAR_MISS = 'near_miss' }
export enum HseSeverity { FIRST_AID = 'first_aid', MEDICAL = 'medical', LOST_TIME = 'lost_time', SERIOUS = 'serious' }
export const SAFETY_TALK_TOPICS = ['traffic', 'machines', 'trenches', 'heat', 'ppe', 'lifting', 'products', 'housekeeping'] as const;

// interfaces/hse.interface.ts
export interface ICreateHseEvent {
  requestId: string;
  kind: HseEventKind;
  occurredAt: string;          // ISO, contrôlé par l'API (≤ maintenant, ≥ envoi − 7 j)
  taskId?: string | null;
  place?: string | null;
  description: string;
  victims?: string[];          // workerIds — obligatoire et non vide si ACCIDENT, absent sinon
  severity?: HseSeverity;      // obligatoire si ACCIDENT, absent sinon
  immediateActions?: string | null;
  photoIds?: string[];         // 0..6, fichiers `hse_photo` déjà envoyés
}
export interface IHseEvent {
  id: string; worksiteId: string; kind: HseEventKind; occurredAt: string;
  taskId: string | null; place: string | null; description: string;
  victims: { workerId: string; name: string }[] | null;  // null sans hse:read
  severity: HseSeverity | null; immediateActions: string | null;
  photos: { id: string }[];
  reportedBy: { id: string; label: string }; reportedAt: string;
  cancelled: { at: string; by: string; reason: string } | null;
  corrections: { at: string; by: string; reason: string }[];
  actions: IHseAction[];
  state: 'open' | 'closed';
  updatedAt: string;           // pour la correction (409 form.errors.stale, comme l'absence)
}
export interface ICreateSafetyTalk {
  requestId: string; date: string;
  topic: { code: (typeof SAFETY_TALK_TOPICS)[number] } | { text: string };
  participants: string[];      // workerIds
  notes?: string | null; photoId?: string | null;
}
```

À ajouter aussi :
- `FILE_KINDS` : `hse_photo` (images seulement, comme `control_photo`) ;
- les trois permissions dans `Permission`, la matrice des rôles et le catalogue ;
- les codes d'erreur : `hse.errors.victimsRequired`, `victimNotOnWorksite`, `severityRequired`,
  `occurredInFuture`, `occurredTooLongAgo`, `tooManyPhotos`, `participantNotOnWorksite`,
  `cancelNeedsReason` ;
- `ACTIVITY_KINDS` : `hse.reported` (params `{ kind, severity }`, sans rien d'autre) et
  `safety_talk.held` (params `{ topic, count }`).

## 7. Ce que la base doit porter

- `hse_events` : les champs du §2, `organization_id`, `worksite_id`, `request_id` unique par
  organisation (`ON CONFLICT` rend la même ligne), `cancelled_*`. Des `CHECK` qui reprennent
  les codes de shared (`kind`, `severity`) et la cohérence (`severity` non nul si et seulement
  si `kind = 'accident'`).
- `hse_event_victims` (`event_id`, `worker_id`), clé étrangère **composée** avec
  `organization_id`, comme le pointage : une victime d'une autre entreprise est impossible
  par construction.
- `hse_event_photos` (`event_id`, `file_id`), même règle.
- `hse_event_versions` : la déclaration d'avant chaque correction, avec motif et auteur.
- `hse_actions` : les suites du §2.2.
- `safety_talks` et `safety_talk_participants`, avec les mêmes clés composées.
- Tout passe par `TENANT_PRISMA` ; tests d'isolation A/B sur chaque route, comme docs/31.

Quatre règles en plus (tech lead, 11 décembre 2026) :

1. **Aucun nom dans une table figée.** Le motif a déjà été bloqué trois fois (#590, #614,
   #615). `hse_events.reported_by_id`, `hse_events.cancelled_by_id`, `hse_event_versions.by_id`
   et `safety_talks.led_by_id` sont **nullables**, avec une clé étrangère vers
   `identity.app_users(id)` en `ON DELETE SET NULL`. Le nom se lit par l'annuaire, jamais
   recopié dans la ligne. Les déclencheurs des lignes figées (chaque version, et l'événement
   une fois annulé) n'admettent que deux changements : la purge (§8), et la mise à NULL de
   l'auteur. Ils le vérifient en comparant `to_jsonb(NEW) - '<colonne>'` à
   `to_jsonb(OLD) - '<colonne>'`, comme la #617.
2. **Un ouvrier victime ne se supprime pas.** Une déclaration d'accident est une pièce que
   l'entreprise doit garder : `hse_event_victims.worker_id` est en **`ON DELETE RESTRICT`**.
   L'ouvrier se désactive (il ne paraît plus dans l'équipe), mais sa ligne reste tant qu'il
   est victime d'une déclaration gardée. À la fin de la conservation (§8), l'anonymisation
   **supprime les lignes de `hse_event_victims`** de la déclaration, et l'ouvrier redevient
   supprimable. On garde la sorte, la date, le chantier et la gravité, plus aucune personne.
   Je préfère RESTRICT à une anonymisation au moment de la suppression : celle-ci ferait
   perdre la pièce avant la fin de sa durée de garde, par un geste qui n'a rien à voir.
3. **Les versions.** `hse_event_versions` garde la description, et les victimes, d'avant
   chaque correction. Elle se lit sous les mêmes droits que la déclaration, **`hse:read`**.
   Elle ne va jamais au fil d'activité, ni dans un export, sans une décision écrite. Elle
   suit la même purge.
4. **Les photos** (§5, point 6) : `hse_event_photos` se lit sous `hse:read` seulement, et le
   fichier aussi (la route des fichiers vérifie ce droit pour la sorte `hse_photo`, et pas
   seulement `worksite:read`). La purge de §8 les supprime avec la description.

## 8. Questions au PO, et décisions provisoires

| Question | Décision provisoire |
|---|---|
| Combien de temps garder une déclaration d'accident ? La règle générale est « 3 ans après la fin de l'utilisation, puis anonymisé ». Mais un accident du travail peut être contesté plus longtemps. | La règle générale, jusqu'à la réponse. **L'anonymisation retire les victimes, la description, les versions et les photos**, et garde la date, le chantier, la sorte et la gravité, pour les statistiques (§7, points 2 à 4). |
| La gravité est-elle une donnée de santé au sens de la loi 2004-63 ? Faut-il une déclaration à l'INPDP ? | À poser avec l'avis juridique déjà demandé pour la position au pointage (docs/31). En attendant, **le drapeau `HSE_READY` reste fermé en production**, comme celui du GPS. |
| Une victime peut-elle lire sa propre déclaration dans l'app ? | Non dans le MVP. Le rôle `WORKER` ne voit rien de la HSE. |
| Faut-il prévenir quelqu'un tout de suite pour un accident `serious` ? | Une notification au conducteur et à l'admin du chantier, sans nom de victime. La seule notification de la note. |
| « Presqu'accident » en tounsi ? | « كاد يصير حادث », à confirmer par le PO. |

## 9. Découpage proposé, après la validation de la note

1. **Contrat (shared)** : enums, interfaces, permissions, codes d'erreur, `hse_photo`, les deux
   sortes d'activité. Relu par le front et le mobile.
2. **API, première PR** : la migration (une seule ouverte à la fois), les déclarations (créer,
   lire, corriger, annuler), les photos, le fil d'activité, les tests d'isolation.
3. **API, seconde PR** : les suites et les causeries.
4. **Mobile** : la déclaration hors ligne depuis le « + », derrière `HSE_READY` fermé ; puis la
   causerie depuis « Ma journée ».
5. **Web** : la liste du chantier, la correction, les suites, la clôture (le conducteur).

Chaque PR qui touche aux droits ou aux fichiers passe par la sécurité.
