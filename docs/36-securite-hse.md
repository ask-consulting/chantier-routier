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
| `ownerId` | Le compte qui s'en charge (optionnel). Envoyé à l'écriture, jamais renvoyé : la lecture dit `ownerLabel` (§6) |
| `dueOn` | Pour quand (optionnel) |
| `doneAt`, `doneByLabel` | Quand elle est faite, et par qui (le nom lu dans l'annuaire, `null` pour un compte supprimé) |

L'événement a un état calculé : `open` tant qu'une suite n'est pas faite (ou qu'aucune n'a
été décidée sur un accident), `closed` sinon. Clore sans suite un accident demande un motif.

### 2.3 Le contrat des suites et de la clôture (validé à titre provisoire par le tech lead, le 12 décembre 2026)

Les routes et les types sont déjà dans `hse.interface.ts`. Ce qui suit précise ou **change** ce contrat.

**Les routes**, toutes sous `/worksites/:worksiteId/hse-events`, avec `hse:manage` et `hse:read` :

| Route | Réponse |
|---|---|
| `POST /:eventId/actions` | 201, la déclaration relue, `replayed: false` ; le même `requestId` du même auteur : 200, `replayed: true` |
| `POST /:eventId/actions/:actionId/done` | 200, la déclaration relue |
| `POST /:eventId/actions/:actionId/withdraw` | 200, la déclaration relue |
| `POST /:eventId/close` | 200, la déclaration relue |
| `GET /owners` | `IHseOwner[]`, par nom, sans cache |

**L'ordre des refus**, le même partout :
1. 404 pour un chantier hors de portée ; 403 sans le droit, ou pour un intervenant extérieur ; 404 pour une déclaration ou une suite qui n'est pas de ce chantier.
2. Le renvoi d'une demande déjà prise : 200, rien n'est écrit. Les règles de la demande ne sont pas relues : une suite pour le jour même, renvoyée après minuit, reste un 200.
3. Une déclaration annulée : 409 `form.errors.stale`, sur `updatedAt`, comme une correction.
4. Les règles de la demande.

**Ce qui change dans shared**
1. **« Fait » renvoyé par la même personne** : 200, sans effet, au lieu de 409. Par quelqu'un d'autre : 409 `actionAlreadyDone`, comme aujourd'hui. Une réponse perdue ne montre donc plus d'erreur.
2. **Une clôture renvoyée par la même personne avec le même motif** : 200, sans effet. Un autre motif ou une autre personne : 409 `notClosable`.
3. **Une suite décidée par erreur se retire, avec un motif.** On ne la marque jamais « faite » : le registre dirait qu'une mesure a été prise alors que non.
   - `{ reason }`, obligatoire, 500 au plus (`reasonRequired`, `reasonTooLong`).
   - Seulement si elle n'est pas faite : sinon 409 `actionAlreadyDone`.
   - La ligne reste lisible, jamais supprimée : `IHseAction.withdrawn?: IHseChange | null` dit quand, par qui et pourquoi. Le motif est `null` sans `hse:read`.
   - Renvoyé par la même personne avec le même motif : 200, sans effet. Un autre motif, une autre personne, ou « fait » sur une suite retirée : 409 `actionWithdrawn`, sur `actionId`.
4. **`hseEventState(event)`**, une fonction de shared, pour que l'API et les écrans disent la même chose. Une suite retirée n'y compte pas : toutes retirées, c'est comme s'il n'y en avait aucune. `countedHseActions(event)` donne celles qui comptent, pour que le web et le téléphone affichent le même « faites sur total » (demande du mobile).
   - annulée : `closed`, plus rien n'est attendu ;
   - une suite au moins n'est pas faite : `open`, même si la déclaration avait été close ;
   - des suites, toutes faites : `closed` ;
   - aucune suite : un presqu'accident est `closed`, un accident est `open` jusqu'à sa clôture.
5. **Clore** suit la même règle : un accident dont toutes les suites sont retirées peut être clos, avec un motif. S'il l'était déjà, il redevient `closed` avec sa clôture d'origine.
6. **`hseActionProblems(action, today)`**, dans shared : un texte (500 au plus), et `dueOn` un vrai jour, aujourd'hui ou plus tard à l'heure du chantier. La règle du jour vaut à la création seulement. Deux codes nouveaux : `actionTextRequired` (le web a déjà le texte) et `dueInPast`, sur `dueOn`. Trop long : `form.errors.invalid` sur `text`.
7. **50 suites au plus par déclaration**, retirées comprises (`HSE_LIMITS.actionsMax`) : au-delà, 409 `tooManyActions`, sur `eventId`.
8. **Sans `hse:read`, le texte d'une suite est `null`**, comme le motif d'une correction : écrit par le bureau, il peut nommer une personne ou un soin. L'auteur voit combien de suites sont faites, pour quand, et par qui. Le type l'admet déjà (`text: string | null`).

**Ce qui ne change pas**
- **Une suite ou une clôture ne change pas `updatedAt`** : elles ne touchent rien de ce qu'une correction renvoie. Une correction en cours n'est donc pas refusée pour une suite ajoutée ou retirée entre-temps. Deux demandes en même temps se décident sous le verrou de la déclaration.
- **Une suite ajoutée après la clôture rouvre** la déclaration. La clôture et son motif restent lisibles.
- **Le responsable** est un compte actif de l'entreprise qui a accès au chantier, sans intervenant extérieur. Il n'a pas besoin de `hse:read`, et l'application ne le prévient pas dans le MVP : le conducteur le lui dit. **Sans `hse:manage`, il ne marque pas lui-même la suite faite** : il le dit au conducteur, et l'écran doit l'expliquer.
- Le fil d'activité ne dit rien d'une suite ni d'une clôture.

**`hse:manage` demande `hse:read`.** Corriger ou clore sans pouvoir lire la déclaration entière n'a pas de sens, et la correction renvoie toute la déclaration.
- **Un profil avec `hse:manage` sans `hse:read` est refusé à l'enregistrement** : 400 sur `permissions`, code `access.errors.manageNeedsRead`. L'éditeur coche `hse:read` avec `hse:manage`, et le dit. Il le fait **dans la même fusion que l'API, ou avant** : sinon l'enregistrement échoue sans explication.
- **Les routes sous `hse:manage` demandent les deux droits**, corriger et annuler compris : un profil enregistré avant cette règle reçoit 403, et le droit de lire ne s'ajoute pas tout seul.
- On **n'ajoute pas** `hse:read` en silence : ce droit montre le nom des victimes et les photos. L'administrateur doit le voir et le choisir.
- Les profils de base ont déjà les deux droits. Rien ne change pour eux.

**Hors du MVP** : modifier une suite, changer son responsable, revenir sur « fait ». Une suite fausse se retire avec un motif, et on en ajoute une autre.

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
- **Une déclaration trop ancienne** (`occurredTooLongAgo`, plus de 7 jours entre `occurredAt`
  et l'envoi) est refusée pour toujours : renvoyer ne servirait à rien. Le téléphone **ne la
  jette pas en silence** : il la garde, marquée refusée, et dit au chef « Trop ancienne pour
  l'app : donnez-la au conducteur ». Le texte reste lisible jusqu'à ce que le chef la retire,
  dans la limite des 7 jours de la file. Pour l'éviter, l'écran prévient **avant** l'envoi
  quand `occurredAt` a plus de 5 jours, et la file signale une déclaration en attente depuis
  plus de 3 jours.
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
   **sans gravité, sans victime, sans description, sans photo**. Le fil se lit avec
   `worksite:read`, et la gravité est peut-être une donnée de santé (§8) : elle reste sous
   `hse:read`. Même règle que pour une
   ligne de planning : rien qui nomme une personne n'y est figé.
   **L'entrée du fil garde la sorte d'origine** : elle est écrite à la déclaration et n'est
   jamais réécrite. Un presqu'accident corrigé ensuite en accident reste « Presqu'accident
   déclaré » dans le fil ; la fiche, sous `hse:read`, dit la sorte corrigée et garde la
   version d'avant. Une correction n'écrit rien au fil (pas de sorte prévue). À trancher par
   le PO s'il veut qu'une correction de la sorte soit dite au fil.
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
8. **Le choix des victimes** passe par `GET /worksites/:worksiteId/hse-events/team?date=`,
   sous `hse:report` sur le chantier. L'appel du jour demande `timesheet:read` : sans cette
   route, un profil qui n'a que `hse:report` ne pourrait jamais déclarer un accident. Elle
   sert ce choix et rien d'autre.
   - Elle renvoie les ouvriers **affectés au chantier au moment de la lecture**, la même
     source que le contrôle `victimNotOnWorksite`, et pas le pointage. Les affectations sont
     supprimées sans historique : on ne peut pas savoir qui était affecté un jour passé, et la
     route ne le prétend pas. La date sert seulement à borner la demande.
   - Chaque ligne contient `{ workerId, name }` : ni taux, ni téléphone, ni présence. Le métier
     de la fiche (`qualification`) n'est ajouté que pour des ouvriers **de même nom** dans la
     liste, pour déclarer le bon blessé. `alike: true` dit, personne par personne, que rien ici
     ne la distingue : pas de métier sur sa fiche, ou le même qu'un autre. Le métier sert au
     choix seulement : il n'est jamais recopié dans la déclaration.
   - La date est bornée comme la déclaration (`reportDateInRange`). Hors de la plage, la
     route répond 400 `reportDateOutOfRange`.
   - **Corriger un accident ancien** : l'écran demande l'équipe avec la date du jour, pas celle
     de l'accident. Une date trop ancienne reçoit le même 400.
   - **`hse:manage` sans `hse:report`** reçoit un 403 : l'écran de correction garde les victimes
     déjà nommées, sans pouvoir en choisir d'autres.
   - Le droit seul décide : le profil de base `WORKER` n'a pas `hse:report`, donc il reçoit
     403, sans exception codée sur un nom de profil. Un intervenant extérieur reçoit 403 aussi.
   - Ordre des réponses : 404 pour un chantier hors de portée ou d'une autre entreprise, puis
     403 pour le droit, puis 400 pour la date.
   - La réponse porte `Cache-Control: no-store`.
   - Contrat : `IHseTeamMember` (tech lead, 11 décembre 2026). Le back l'implémente après
     HSE-2.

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
  photos: { id: string }[] | null;                       // null sans hse:read
  photoCount: number;                                     // ce que l'auteur voit sans hse:read
  /** Aucun identifiant de compte ne sort (#614). `null` : compte supprimé. Équivaut au `reportedBy: { label }` de la sécurité. */
  reportedByLabel: string | null; reportedAt: string;
  cancelled: { at: string; byLabel: string | null; reason: string | null } | null;  // idem
  corrections: { at: string; byLabel: string | null; reason: string | null }[];  // reason null sans hse:read
  actions: IHseAction[];
  state: 'open' | 'closed';
  updatedAt: string;           // pour la correction (409 form.errors.stale, comme l'absence)
}
export interface IHseAction {
  id: string; text: string; dueOn: string | null;
  ownerLabel: string | null; doneAt: string | null; doneByLabel: string | null;
}
export interface ICreateSafetyTalk {
  requestId: string; date: string;
  topic: { code: (typeof SAFETY_TALK_TOPICS)[number] } | { text: string };
  participants: string[];      // workerIds
  notes?: string | null; photoId?: string | null;
}
```

**Les noms** (`reportedByLabel`, `byLabel`, `ownerLabel`, `doneByLabel`) se lisent dans
l'annuaire au moment de la lecture, comptes désactivés compris, filtrés par entreprise. Aucun
identifiant de compte ne sort. `null` veut dire que le compte a été supprimé : la déclaration
reste. Un test d'intégration supprime le compte de l'auteur, relit la déclaration **par HTTP**,
et trouve `null`, la déclaration entière gardée.

À ajouter aussi :
- `FILE_KINDS` : `hse_photo` (images seulement, comme `control_photo`) ;
- les trois permissions dans `Permission`, la matrice des rôles et le catalogue ;
- les codes d'erreur : `hse.errors.victimsRequired`, `victimNotOnWorksite`, `severityRequired`,
  `occurredInFuture`, `occurredTooLongAgo`, `tooManyPhotos`, `participantNotOnWorksite`,
  `cancelNeedsReason`, `requestIdTaken` (409) ;
- `ACTIVITY_KINDS` : `hse.reported` (params `{ kind }`, **sans la gravité**, §5 point 3) et
  `safety_talk.held` (params `{ topic }` : le code du sujet, `'other'` pour un texte libre, §7.1).

## 7. Ce que la base doit porter

- `hse_events` : les champs du §2, `organization_id`, `worksite_id`, `request_id` unique par
  organisation, `cancelled_*`.
  - **Le rejeu** : pour **le même auteur, le même chantier et le même contenu**, la même ligne
    est rendue. Un `request_id` déjà pris par un autre auteur, sur un autre chantier ou avec un
    autre contenu donne 409 `requestIdTaken`, et jamais l'identifiant de l'autre ligne
    (condition 5 de la #615). Même règle pour `safety_talks`.
  - **Le contenu d'un rejeu** est comparé à ce qui est déjà gardé, sans empreinte en plus : la
    ligne, ou sa version 1 si elle a été corrigée depuis. Une empreinte survivrait à la fin de
    la conservation, où les textes sont effacés (§8).
  - **Une clé unique `(id, organization_id, worksite_id)`**, sur `hse_events` comme sur
    `safety_talks`, pour porter les clés composées des lignes filles.
  - **`task_id`** : une clé étrangère composée `(task_id, organization_id, worksite_id)` en
    **RESTRICT**. Supprimer une ligne du planning qui porte une déclaration dit
    `taskHasRecords`, comme pour les autres faits. Pas de SET NULL sur une clé composée : il
    mettrait aussi `organization_id` à NULL.
  - **Les `CHECK`** reprennent les codes de shared (`kind`, `severity`), avec
    `(severity IS NOT NULL) = (kind = 'accident')`. Un test miroir compare les `CHECK` aux
    enums (docs : CHECK de la base = codes de shared). « Au moins une victime pour un
    accident » n'est pas un `CHECK`, puisque c'est une autre table : l'API le vérifie, et un
    test le prouve.
- `hse_event_victims` (`event_id`, `worker_id`, `organization_id`, `worksite_id`), avec
  **deux clés étrangères composées** :
  - `(worker_id, organization_id)` vers `workers(id, organization_id)`, en **RESTRICT**, comme
    le pointage : une victime d'une autre entreprise est impossible par construction ;
  - `(event_id, organization_id, worksite_id)` vers `hse_events(id, organization_id,
    worksite_id)`, en CASCADE : le chantier de la victime est celui de la déclaration, par
    construction.

  **Aucune clé vers `worksite_workers`.** Retirer un ouvrier d'un chantier supprime sa ligne
  d'affectation (`detachWorker`, `DELETE /worksite-workers/:id`) : une clé vers l'affectation
  l'empêcherait, avec un 500. L'affectation se vérifie donc **à l'écriture** :
  - à la création, chaque ouvrier doit être affecté à ce chantier à ce moment-là, sinon 400
    `victimNotOnWorksite` (`participantNotOnWorksite` pour la causerie) ;
  - **à la correction d'une déclaration, seules les victimes ajoutées doivent l'être.** Une victime
    déjà nommée dans la version précédente reste permise, même si elle a quitté le chantier ou si sa
    fiche a été supprimée : sinon un vrai accident ne pourrait plus être corrigé sans effacer sa
    victime. Retirée par une correction, elle ne peut être remise que si elle est affectée (décision
    provisoire du tech lead, 2026-12-12) ;
  - la vérification se fait **dans la transaction de l'écriture**, et les lignes
    `worksite_workers` concernées y sont lues avec **`FOR KEY SHARE`**. On prend le verrou,
    on n'accepte pas la course avec un retrait d'équipe (décision du tech lead). En SQL brut :
    un gabarit balisé et un `organization_id` explicite ;
  - une affectation qui se termine ensuite ne réécrit rien : la déclaration et la causerie
    restent telles quelles.

  Les tests :
  - A/B : un ouvrier d'une autre entreprise donne le même refus qu'un id inconnu ;
  - X/Y : un ouvrier de la même entreprise, affecté à un autre chantier, donne
    `victimNotOnWorksite` (et `participantNotOnWorksite`). Son contrôle négatif attend
    Refused, pas un 500 ;
  - un test HTTP retire de l'équipe (`DELETE /worksite-workers/:id`, **204**) un ouvrier
    victime d'une déclaration et participant d'une causerie. La déclaration et la causerie,
    relues par HTTP, sont intactes, et la victime y reste nommée sous `hse:read`.
- `hse_event_photos` (`event_id`, `file_id`), clé composée `(file_id, organization_id)`. L'API
  vérifie que le fichier est bien de la sorte `hse_photo`.
- `hse_event_versions` : la déclaration d'avant chaque correction, avec motif et auteur. Les
  victimes y sont gardées **en identifiants d'ouvriers** (un tableau d'uuid), jamais en noms.
- `hse_actions` : les suites du §2.2. Une suite s'ajoute, puis finit **une seule fois** : faite, ou
  retirée avec un motif. Le déclencheur refuse le reste, et tout changement sous une déclaration
  annulée.
- `hse_event_closings` : la clôture d'un accident, une ligne au plus par déclaration (qui, quand,
  pourquoi). Elle a sa propre table plutôt que des colonnes sur `hse_events` : la déclaration et son
  `updated_at` ne bougent pas, et la migration ne fait qu'ajouter.
- `safety_talks` (avec exactement l'un de `topic_code`, sous `CHECK` sur la liste de
  `SAFETY_TALK_TOPICS`, ou `topic_text`) et `safety_talk_participants`, avec les deux mêmes
  clés composées (`(talk_id, organization_id, worksite_id)` vers `safety_talks`) et la même
  vérification de l'affectation à l'écriture. Le serveur **revérifie chaque participant** (clé composée, et
  `participantNotOnWorksite`), même quand la liste vient du `KeptDay` du téléphone. Il borne
  la liste de 1 à 200. Rien n'est écrit dans le pointage.
- Tout passe par `TENANT_PRISMA` ; tests d'isolation A/B sur chaque route, comme docs/31.

Quatre règles en plus (tech lead, 11 décembre 2026) :

1. **Aucun nom dans une table figée.** Le motif a déjà été bloqué trois fois (#590, #614,
   #615). `hse_events.reported_by_id`, `hse_events.cancelled_by_id`, `hse_event_versions.by_id`
   et `safety_talks.led_by_id` sont **nullables**, avec une clé étrangère vers
   `identity.app_users(id)` en `ON DELETE SET NULL`. Le nom se lit par l'annuaire, jamais
   recopié dans la ligne. Les déclencheurs des lignes figées n'admettent que **trois**
   changements :
   - la purge de la démonstration (`purging_organization`) ;
   - la mise à NULL de l'auteur, vérifiée en comparant `to_jsonb(NEW) - '<colonne>'` à
     `to_jsonb(OLD) - '<colonne>'`, comme la #617 ;
   - **l'anonymisation de fin de conservation** (§8), sous une exception explicite
     `anonymising_hse_event(<event_id>)`, posée par `set_config(…, true)` (locale à la
     transaction), sur le modèle de `purging_organization`. Elle n'ouvre que **cette**
     déclaration, et seulement ce qui est prévu : `description`, `place` et
     `immediate_actions` mis à NULL, et la suppression de ses versions, de ses photos et de
     ses victimes (et, pour une causerie, `anonymising_safety_talk(<talk_id>)` : `notes` et
     `topic_text` à NULL, la photo de la feuille signée et les participants supprimés).
     **Le job d'anonymisation est écrit en SQL**, jamais par Prisma : `@updatedAt`
     changerait `updated_at`, que le déclencheur compare aussi. La colonne reste dans la
     comparaison : une anonymisation ne dit pas qu'une déclaration a été modifiée.
     **Le déclencheur vérifie** que `to_jsonb(NEW)` moins les colonnes prévues est égal à
     `to_jsonb(OLD)` moins ces mêmes colonnes, **et** que ces colonnes sont NULL dans NEW. Il
     compare un uuid typé : une valeur vide ou mal formée donne faux, jamais vrai. **Seule la
     tâche de conservation appelle ce `set_config`**, jamais une route : un test cherche le nom
     du réglage dans le code et ne le trouve que là.

   Sont figées : chaque version, l'événement une fois annulé, et **les lignes filles d'une
   déclaration figée** (`hse_event_victims`, `hse_event_photos`), avec les mêmes trois
   exceptions. Sinon, on retirerait une victime d'une déclaration annulée sans laisser de
   trace. Les tests vérifient que l'anonymisation d'une déclaration ne touche aucune autre,
   ni de la même entreprise ni d'une autre, et chaque exception a son contrôle négatif.
2. **Un ouvrier victime ne se supprime pas.** Une déclaration d'accident est une pièce que
   l'entreprise doit garder : `hse_event_victims.worker_id` est en **`ON DELETE RESTRICT`**.
   Un ouvrier n'est jamais supprimé pour de bon (`deleted_at`, voir `worker.controller.ts`) :
   supprimé logiquement, il reste nommé dans la déclaration, sous `hse:read`. Le RESTRICT ne
   joue donc que pour la purge de la démonstration, et pour un effacement réel futur. La
   purge suit cet ordre : les victimes et les participants, puis les déclarations et les
   causeries, puis les ouvriers. À la fin de la conservation (§8), l'anonymisation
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

### 7.1 Conditions de la sécurité (relecture du 11 décembre 2026)

**Le fil d'activité**
- `hse.reported` porte `{ kind }` seulement : la gravité n'entre jamais dans
  `activity_events` (décision prise).
- `hse.reported` et `safety_talk.held` restent hors de `ACTIVITY_OUTSIDE_KINDS`, avec un test
  de `activityForOutside`.
- Le `CHECK` `ck_activity_events_kind` reçoit les deux sortes. Un `CHECK` garde
  `subject_label` NULL pour `hse.reported`.
- `safety_talk.held` porte le **code** du sujet. Un sujet en texte libre y devient `'other'`.

**Les permissions**
- Les trois permissions n'entrent pas dans `EXTERNAL_PERMISSIONS_BY_ROLE`, avec un test.
- Ce ne sont pas des privilèges d'entreprise : elles valent par chantier, avec un test X/Y.
- **Pas de rattrapage en masse** sur les profils existants. Les rôles par défaut du §5
  s'appliquent aux comptes créés après la migration. Pour un profil existant, l'admin les
  donne à la main (chef : `hse:report` ; conducteur : les trois).

**Les lectures**
- L'auteur lit sa déclaration seulement si `reported_by_id = appelant` **et** s'il a
  `hse:report` sur ce chantier au moment de la lecture.
- La déclaration d'un autre, une déclaration inconnue ou hors de portée : le **même 404**.
- Sans `hse:read`, la liste ne montre que ses propres déclarations. Les photos y sont
  remplacées par `photoCount`. Des corrections et de l'annulation, seule la date sort,
  jamais le motif.
- Les chiffres sans nom (comptes par sorte, par gravité) : sous `hse:read` seulement au MVP.

**Les photos**
- La route des fichiers exige `hse:read` pour `hse_photo`, URL signée et vignettes
  comprises, avec des URL de courte durée.
- Les galeries et listes de fichiers du chantier excluent `hse_photo`.
- Une photo pas encore rattachée n'est lisible par personne.
- Un `photoId` rattaché doit être de sorte `hse_photo`, du même chantier, envoyé par
  l'appelant, sans autre rattachement. Un `hse_photo` ne se rattache jamais ailleurs.
- L'EXIF est retiré, GPS compris (`image-metadata.ts`).

**L'anonymisation** (§7, point 1) vide aussi `hse_actions.text` et `withdraw_reason`,
`hse_event_closings.reason`, les motifs des corrections et de l'annulation, et les `notes` de la causerie. Elle supprime les participants de la
causerie.

**Les noms**
- Les comptes de `hse_actions` (`owner_id`, `created_by_id`, `done_by_id`, `withdrawn_by_id`) et
  `hse_event_closings.by_id` sont nullables, en `ON DELETE SET NULL`.
- `safety_talk_participants.worker_id` est en **RESTRICT**, comme les victimes. Un ouvrier
  n'est jamais effacé pour de bon (`deleted_at`) : être venu à une seule causerie ne
  l'empêche donc pas d'être « supprimé ». Le RESTRICT ne joue que pour la purge, qui retire
  les participants d'abord, et l'anonymisation de fin de conservation les retire aussi.

**L'isolation**
- Les clés composées incluent `worksite_id` : `(event_id | talk_id, organization_id,
  worksite_id)` pour les victimes et les participants, plus `(worker_id, organization_id)`
  vers `workers` ; `(file_id, organization_id, worksite_id)` pour les photos ;
  `(task_id, organization_id, worksite_id)` pour la ligne. **Pas de clé vers l'affectation** :
  elle se vérifie à l'écriture, sous `FOR KEY SHARE` (§7). (Arbitrage du tech lead, validé
  par la sécurité, qui remplace la clé « par l'affectation » de la première version.)
- `hseEvent` et `safetyTalk` entrent dans le localisateur, avec `@WorksiteOf` sur chaque
  route.
- Tests : un id inconnu, A/B, X/Y et la déclaration d'un autre donnent la même réponse.
- L'idempotence ne rend la ligne que pour **le même auteur et le même chantier**. Sinon :
  409 `requestIdTaken`.

**Le téléphone**
- Les photos ne vont **jamais dans la galerie** (ni `MediaLibrary`, ni `saveToPhotos`). Elles
  restent dans le bac à sable de l'app, et sont effacées après l'envoi, en quittant le compte,
  et après 7 jours. Un test le vérifie, comme le test « jamais appelé » du GPS.
- Les lectures HSE sont exclues de la persistance de react-query, avec un test.
- Une ligne refusée garde son contenu 7 jours au plus.
- La notification d'un accident dit « Accident déclaré sur <chantier> », rien d'autre : ni
  victime, ni description, ni gravité.

## 8. Questions au PO, et décisions provisoires

| Question | Décision provisoire |
|---|---|
| Combien de temps garder une déclaration d'accident ? La règle générale est « 3 ans après la fin de l'utilisation, puis anonymisé ». Mais un accident du travail peut être contesté plus longtemps. | La règle générale, jusqu'à la réponse. **L'anonymisation retire les victimes, la description, les versions et les photos**, et garde la date, le chantier, la sorte et la gravité, pour les statistiques (§7, points 2 à 4). |
| La gravité est-elle une donnée de santé au sens de la loi 2004-63 ? Faut-il une déclaration à l'INPDP ? | À poser avec l'avis juridique déjà demandé pour la position au pointage (docs/31). En attendant, **le drapeau `HSE_READY` reste fermé en production**, comme celui du GPS. |
| **Pour l'avocat** : un ouvrier victime demande l'effacement de ses données. La preuve d'un accident du travail doit être gardée : sa demande ne s'applique qu'à l'anonymisation de fin de conservation, pas avant. Est-ce juste, et comment le dire dans la notice de confidentialité ? | Oui, jusqu'à l'avis. La notice le dira (« les déclarations d'accident sont gardées comme preuve, puis rendues anonymes »). |
| Une victime peut-elle lire sa propre déclaration dans l'app ? | Non dans le MVP. Le rôle `WORKER` ne voit rien de la HSE. |
| Faut-il prévenir quelqu'un tout de suite pour un accident `serious` ? | Une notification au conducteur et à l'admin du chantier, sans nom de victime. La seule notification de la note. |
| « Presqu'accident » en tounsi ? | « كاد يصير حادث », à confirmer par le PO. |

### 8.1 Ce qu'il faut avant d'ouvrir `HSE_READY` (décision provisoire du tech lead, 12 décembre 2026)

- **Les routes** que les écrans appellent déjà :
  - choisir la victime : `GET …/hse-events/team` ;
  - les causeries : `GET` et `POST …/safety-talks` ;
  - les suites et la clôture : `…/actions`, `…/actions/:id/done`, `…/owners`, `…/close`. On ne les masque pas : une déclaration d'accident sans suite ni clôture ne sert pas au suivi.
- **La photo de la feuille signée** d'une causerie : `GET …/safety-talks/:talkId/sheet`, sous
  `hse:read` seulement, comme les photos de déclaration (jamais en cache, une URL de quelques
  minutes, 404 ailleurs). Celui qui a fait la causerie ne la relit pas sans ce droit. La liste dit
  `hasSheet` à qui a `hse:read`, jamais l'identifiant du fichier.
- **Le texte de confidentialité** : la liste des photos (chantier, reçu, contrôle, journal) ne cite pas encore les déclarations de sécurité. Elle les citera, en français et en tounsi, dans l'application et sur le site, **le jour de l'ouverture** : pas avant, puisque l'écran est fermé, et pas après.
- **En production**, le drapeau reste fermé jusqu'à l'avis juridique (tableau ci-dessus). Ces routes permettent de l'ouvrir sur l'environnement de test seulement.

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
