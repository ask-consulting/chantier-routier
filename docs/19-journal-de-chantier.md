# Journal de chantier, étape 1 : la page du jour (note de contrat)

> Statut : **contrat arrêté**, après les relectures du web et du mobile et les décisions du tech lead (6 décembre 2026). Le code suivra la fusion du suivi des erreurs (#235). Références : `02` §3.15 et `05` L3b.
>
> Cette étape ne construit que ce que le premier chantier réclame : la page du jour, ses notes et ses photos, la météo, la clôture. Les ordres de service, réunions, réserves et la HSE viendront ensuite, et les pénalités attendent la question 11. Pour la question 9 de `02` (« le doubler d'abord ») : le journal double le cahier papier, il ne le remplace pas encore.

## Ce que voit le chantier

Une page par chantier et par jour (jour de Tunis), avec :

- **ce que l'application sait déjà**, calculé à chaque lecture : pointage (présents, absents, non pointés, journée validée ou non), engins affectés, livraisons reçues ;
- **la météo** et une éventuelle **journée d'intempérie**, avec son motif ;
- **les notes** : travaux faits, incident, visite, note libre. Chacune a son texte, sa tâche éventuelle et jusqu'à 6 photos, et peut être prise hors réseau ;
- **la clôture**, par le conducteur ou l'admin : la page est figée. Une note arrivée après la clôture s'ajoute, marquée comme tardive ; elle n'efface rien.

## Droits

| Permission | Rôles par défaut | Pour |
|---|---|---|
| `journal:read` | admin, conducteur, chef | lire les pages et la liste |
| `journal:write` | admin, conducteur, chef | météo, notes, photos ; retirer **ses** notes |
| `journal:close` | admin, conducteur | clore une journée ; retirer la note **d'un autre** avant la clôture |

- Les trois permissions entrent dans `PERMISSION_CATALOG`, avec leurs libellés en français et en arabe, pour l'écran « Profils et permissions ».
- **Intervenants extérieurs** (maître d'œuvre…) : aucun accès au journal dans cette étape.
- Tout est limité aux chantiers dans la portée de l'accès. Un chantier hors de portée répond 404.

## Routes

```
GET  /worksites/:worksiteId/journal?from=&to=          journal:read  → IJournalDaySummary[]
GET  /worksites/:worksiteId/journal/:date              journal:read  → IJournalDay
PUT  /worksites/:worksiteId/journal/:date/weather      journal:write IJournalWeatherUpdate → 200 IJournalDay
POST /worksites/:worksiteId/journal/:date/entries      journal:write ICreateJournalEntry → 201 IJournalEntry
                                                                     200 avec la même note si son clientId est déjà enregistré
POST /journal-entries/:id/withdraw                     journal:write IWithdrawJournalEntry → 200 IJournalEntry
POST /worksites/:worksiteId/journal/:date/close        journal:close → 200 IJournalDay
POST /files  (kind `journal_photo`, worksiteId)        journal:write + file:upload → le fichier, comme un justificatif
```

Il n'y a ni `DELETE` ni `PATCH` sur une note.

### La liste des jours

- Elle rend **tous les jours** de l'intervalle, vides compris (`entryCount: 0`, `weather: null`, `closedAt: null`), du plus récent au plus ancien. Le futur est exclu.
- Sans `from` ni `to` : les 31 derniers jours.
- `from` après `to`, plus de `JOURNAL_RANGE_MAX_DAYS` (31) jours, ou une date invalide : 400 `invalid`.

### La page d'un jour

- **Jour sans rien** : 200 avec une page vide, c'est-à-dire les faits du jour, `entries: []` et une météo nulle. Jamais 404.
- **Jour futur** (jour de Tunis) : 400 `inFuture`.
- **Jour avant la création du chantier dans Chantia** : permis. Un chantier est souvent saisi après son démarrage, et on peut vouloir compléter son journal. L'écran propose par défaut les jours depuis la création.
- **Le cas « juste après minuit »** :
  - en lecture, un jour futur reste un 400 ;
  - à l'écriture d'une note (voir plus bas), une date d'un jour en avance est ramenée au jour de Tunis, avec `clockAdjusted`. Le téléphone en avance ne perd donc pas sa note.

## Types (`packages/shared`)

```ts
enum JournalWeather { SUNNY = 'sunny', CLOUDY = 'cloudy', RAIN = 'rain', STORM = 'storm', WIND = 'wind', HEAT = 'heat' }
enum JournalEntryKind { WORK_DONE = 'work_done', INCIDENT = 'incident', VISIT = 'visit', NOTE = 'note' }
// Libellés fr/ar : JOURNAL_WEATHER_LABELS, JOURNAL_ENTRY_KIND_LABELS (testés : chaque valeur, dans les deux langues).

const JOURNAL_TEXT_MAX = 2_000;
const JOURNAL_REASON_MAX = 500;       // motif d'intempérie, motif de retrait
const JOURNAL_PHOTOS_MAX = 6;
const JOURNAL_RANGE_MAX_DAYS = 31;

interface IJournalWeather {
  weather: JournalWeather | null;
  /** Journée d'intempérie : comptée pour une prolongation de délai (L3b, plus tard). Ne change pas le pointage attendu. */
  badWeatherDay: boolean;
  /** Obligatoire quand badWeatherDay vaut true ; saysSomething ; JOURNAL_REASON_MAX au plus. */
  badWeatherReason: string | null;
}

interface IJournalWeatherUpdate extends IJournalWeather {
  /** La version lue avec la page. Si elle a changé entre-temps : 409 `weatherChanged`. */
  version: number;
}

interface IJournalFacts {
  present: number;
  absent: number;
  /** Les personnes attendues ce jour-là et pas encore pointées. */
  notRecorded: number;
  attendanceValidated: boolean;
  /** Engins affectés ce jour-là. */
  equipment: number;
  deliveries: { id: string; reference: string }[];
}

interface IJournalDay extends IJournalWeather {
  worksiteId: string;
  date: string;                 // YYYY-MM-DD
  /** 0 tant que la météo n'a jamais été posée ; +1 à chaque changement. */
  version: number;
  facts: IJournalFacts;         // calculés à la lecture, jamais saisis
  /** Triées par notedAt, puis receivedAt ; retirées comprises. */
  entries: IJournalEntry[];
  closedAt: string | null;
  closedByLabel: string | null;
}

/** Une photo d'une note, avec son lien signé de courte durée (relire la page pour un lien neuf). */
interface IJournalPhoto {
  fileId: string;
  url: string;
  expiresAt: string;
}

interface IJournalEntry {
  id: string;
  date: string;
  kind: JournalEntryKind;
  text: string;                 // 1 à JOURNAL_TEXT_MAX, saysSomething
  taskId: string | null;
  taskLabel: string | null;
  /** La tâche envoyée n'est plus une tâche du chantier : la note est gardée sans tâche. */
  taskDropped: boolean;
  photos: IJournalPhoto[];      // JOURNAL_PHOTOS_MAX au plus
  correctsEntryId: string | null;
  authorId: string;
  authorLabel: string;          // namedAuthor, comme les dépenses
  /** L'heure du téléphone, ramenée dans les bornes : le jour de la note, jamais après receivedAt. */
  notedAt: string;
  /** notedAt ou la date ont été ramenés dans leurs bornes : l'horloge du téléphone était fausse. */
  clockAdjusted: boolean;
  /** L'heure du serveur : elle seule fait foi. */
  receivedAt: string;
  /** Reçue après la clôture : ajoutée et marquée, sans rien changer d'autre. */
  late: boolean;
  withdrawnAt: string | null;
  withdrawnByLabel: string | null;
  withdrawnReason: string | null;
}

interface ICreateJournalEntry {
  kind: JournalEntryKind;
  text: string;
  taskId?: string | null;
  photoFileIds?: string[];
  correctsEntryId?: string | null;
  notedAt: string;              // ISO 8601 ; s'il n'est pas une date : 400
  /** UUID choisi à la saisie : un renvoi après une coupure rend la même note. */
  clientId?: string | null;
}

interface IWithdrawJournalEntry {
  reason: string;               // saysSomething, JOURNAL_REASON_MAX
}

interface IJournalDaySummary {
  date: string;
  weather: JournalWeather | null;
  badWeatherDay: boolean;
  entryCount: number;           // sans les retirées
  incidentCount: number;
  lateCount: number;
  closedAt: string | null;
}

const JOURNAL_ERRORS = {
  invalid: 'form.errors.invalid',                       // 400, `field` le nomme
  inFuture: 'journal.errors.inFuture',                  // 400, lecture d'un jour futur
  dayClosed: 'journal.errors.dayClosed',                // 409 : météo, retrait ou clôture sur une journée close
  weatherChanged: 'journal.errors.weatherChanged',      // 409 : relire la page
  alreadyWithdrawn: 'journal.errors.alreadyWithdrawn',  // 409
  notYours: 'journal.errors.notYours',                  // 403 : retirer la note d'un autre sans journal:close
  clientIdTaken: 'journal.errors.clientIdTaken',        // 409
  photoTaken: 'journal.errors.photoTaken',              // 409 : photo déjà rattachée à une autre note
  photoGone: 'journal.errors.photoGone',                // 400 sur photoFileIds : renvoyer la photo
};
```

## Règles d'écriture d'une note, dans cet ordre

1. **Rejeu, avant tout autre contrôle** (la leçon de la #226) :
   - un `clientId` connu, pour **la même requête** — même auteur, même chantier, même jour de l'adresse (tel qu'envoyé, avant la règle 2), et même corps — rend **200 avec la note**, sans contrôler les photos, la tâche ni les dates ;
   - « même corps » se juge sur une **empreinte** : SHA-256 d'une sérialisation canonique du corps tel qu'envoyé (clés triées, texte compris, photos dans l'ordre, `notedAt` tel qu'envoyé), calculée par le serveur et gardée sur la note (`request_digest`). Deux corps égaux à l'ordre des clés près ont la même empreinte. Un téléphone qui renvoie sa note la renvoie à l'identique : un `clientId` est celui d'**une** requête, jamais réutilisé pour une note modifiée ;
   - un `clientId` connu dans un autre contexte, ou avec un autre corps, rend 409 `clientIdTaken` ;
   - une course entre deux envois du même `clientId` rend la note du premier.
2. **Le jour** est celui de l'adresse s'il n'est pas futur. Un seul jour d'avance (le téléphone en avance juste après minuit) est ramené au jour de Tunis, avec `clockAdjusted` ; au-delà, 400 `inFuture`.
3. **`notedAt`** est ramené dans ses bornes (dans le jour de la note, et jamais après `receivedAt`), avec `clockAdjusted`. Il n'est jamais refusé, sauf s'il n'est pas une date.
4. **Une tâche** qui n'est plus une tâche du chantier : la note est gardée avec `taskId: null` et `taskDropped: true`. Pas de refus.
5. **Les photos** :
   - chacune doit être un `journal_photo` du même chantier, envoyé par l'auteur ;
   - une photo déjà rattachée à une autre note rend 409 `photoTaken` ;
   - une photo inconnue ou purgée rend 400 `photoGone` : la file la renvoie ;
   - une photo pas encore rattachée est **gardée 7 jours au moins** (purge des orphelines après 8 jours).
6. **`correctsEntryId`** ne peut citer qu'une note du même chantier et du même jour, sinon 400 `invalid` sur ce champ. Corriger une note déjà retirée est permis : c'est une note de plus.
7. **Journée close** : la note est acceptée avec `late: true`.

## Retrait, météo, clôture

- **Retrait**, toujours **avant la clôture** :
  - l'auteur retire sa note ; le détenteur de `journal:close` peut aussi retirer celle d'un autre, sinon 403 `notYours` ;
  - le motif est obligatoire, et la note reste visible, barrée ;
  - après la clôture : 409 `dayClosed`, et on corrige par une nouvelle note ;
  - une note déjà retirée : 409 `alreadyWithdrawn`.
- **Météo** :
  - une seule valeur par jour, avec sa `version` ; une version périmée rend 409 `weatherChanged` ;
  - après la clôture : 409 `dayClosed`.
- **Clôture** : une seule fois ; ensuite, 409 `dayClosed`. **Rien d'autre que l'ajout de notes tardives** ne change après la clôture.

## Photos : même chemin que les justificatifs

- Nouveau type de fichier : `journal_photo: { free: false, upload: [Permission.JOURNAL_WRITE] }`.
- Il est envoyé par `POST /files` avec le `worksiteId`, comme `expense_receipt`, donc avec le même nettoyage : **EXIF et GPS retirés**, taille bornée, image seulement.
- Il est lu par la page du jour (`IJournalPhoto`, avec un lien signé de courte durée), jamais par `GET /files/:id`.
- La géolocalisation demandée par `02` §3.15 n'est pas prise dans l'EXIF, qui est retiré. Si le chantier la réclame, ce sera un champ explicite, avec consentement, dans une étape suivante.

## Hors réseau (mobile)

- **La note** se prend hors réseau, avec son `clientId` et son `notedAt`.
  - Ses photos partent d'abord, et chaque `fileId` est gardé aussitôt ; la note part ensuite.
  - Un renvoi rend la même note (règle 1).
  - Un `photoGone` fait renvoyer la photo encore gardée sur le téléphone.
- **En ligne seulement** :
  - la météo, la clôture et le retrait ;
  - la correction, puisque `correctsEntryId` cite une note reçue, qui a donc un `id`.

  Retirer une note encore dans la file, c'est simplement la jeter du téléphone, sans aucune requête.
- **Une note n'est jamais perdue** à cause de la clôture (elle devient tardive), d'une horloge fausse (elle est ramenée dans ses bornes) ou d'une tâche retirée (elle est gardée sans tâche).
- **Au-delà de sept jours**, la note est abandonnée et le téléphone le dit, par le même bandeau que les pointages et les réceptions (#233).
- **La page lue en ligne** est gardée sur le téléphone, réduite aux faits, aux notes et à `closedAt`, sans les photos. Hors réseau, l'écran peut ainsi prévenir : « Journée close : votre note sera ajoutée comme tardive. »

## Ce que cette étape ne fait pas

- Clôture automatique.
- Export PDF.
- Diffusion au client.
- Ordres de service, réunions, réserves, HSE.
- Brouillon par l'assistant.
- Correction d'une note encore dans la file (`correctsClientId`).

## Découpage

1. **shared** : le contrat ci-dessus, avec constantes, libellés, catalogue de permissions, type de fichier, et leurs tests.
2. **API** :
   - Prisma : `journal_days` (météo, version, clôture) et `journal_entries` (unique `(organization_id, client_id)`), plus le lien des photos (unique sur le fichier) ;
   - les routes, avec leurs tests d'intégration, dont la règle 1 avant les autres.
3. **Web**, puis **mobile** (avec la file), chacun dans sa couche, selon leurs notes d'écran.
