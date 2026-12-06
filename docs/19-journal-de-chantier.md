# Journal de chantier, étape 1 : la page du jour (note de contrat)

> Statut : **proposition de contrat**, en brouillon, à valider avant le code. Référence : `02` §3.15 et `05` L3b. Ne construit que ce que le premier chantier réclame (risque noté dans `05`) : la page du jour, ses notes et ses photos, la météo, la clôture. Les ordres de service, réunions, réserves et la HSE viendront ensuite. Les pénalités attendent la question 11.
>
> Question 9 de `02` (« le doubler d'abord ») : le journal double le cahier papier. Il ne le remplace pas encore.

## Ce que voit le chantier

Une page par chantier et par jour (jour de Tunis), avec :

- **ce que l'application sait déjà**, calculé et en lecture seule : effectif présent et absent, d'après le pointage ; engins affectés ; livraisons reçues ;
- **la météo** et une éventuelle **journée d'intempérie**, avec son motif ;
- **les notes** : travaux faits, incident, visite, note libre. Chacune a son texte, sa tâche éventuelle et ses photos, et peut être prise hors réseau ;
- **la clôture** : la page est figée. Une note arrivée après la clôture s'ajoute, marquée comme tardive ; elle n'efface rien.

## Contrat proposé (`packages/shared`)

### Droits

| Permission | Rôles par défaut | Pour |
|---|---|---|
| `journal:read` | admin, conducteur, chef | lire les pages |
| `journal:write` | admin, conducteur, chef | météo, notes, photos |
| `journal:close` | admin, conducteur | clore une journée |

Tout est limité aux chantiers dans la portée de l'accès, comme ailleurs. Un chantier hors de portée répond 404.

### Routes

```
GET    /worksites/:worksiteId/journal?from=&to=          journal:read  → IJournalDaySummary[]   (31 jours au plus)
GET    /worksites/:worksiteId/journal/:date              journal:read  → IJournalDay
PUT    /worksites/:worksiteId/journal/:date/weather      journal:write IJournalWeather → 200 IJournalDay
POST   /worksites/:worksiteId/journal/:date/entries      journal:write ICreateJournalEntry → 201 IJournalEntry
                                                                       200 avec la même note si son clientId est déjà enregistré
POST   /journal-entries/:id/withdraw                     journal:write IWithdrawJournalEntry → 200 IJournalEntry
POST   /worksites/:worksiteId/journal/:date/close        journal:close → 200 IJournalDay
GET    /journal-entries/:id/photos/:fileId               journal:read  → lien signé de courte durée (comme les justificatifs)
```

Pas de `DELETE` ni de `PATCH` sur une note. Avant la clôture, son auteur peut seulement la **retirer**, avec un motif ; elle reste visible, barrée. Après la clôture, rien ne se retire : une correction est une nouvelle note, qui cite celle qu'elle corrige.

### Types

```ts
enum JournalWeather { SUNNY = 'sunny', CLOUDY = 'cloudy', RAIN = 'rain', STORM = 'storm', WIND = 'wind', HEAT = 'heat' }
enum JournalEntryKind { WORK_DONE = 'work_done', INCIDENT = 'incident', VISIT = 'visit', NOTE = 'note' }

interface IJournalWeather {
  weather: JournalWeather | null;
  /** Journée d'intempérie : comptée pour une prolongation de délai (L3b, plus tard). */
  badWeatherDay: boolean;
  /** Obligatoire, et non vide au sens de `saysSomething`, quand badWeatherDay vaut true ; 500 caractères au plus. */
  badWeatherReason: string | null;
}

interface IJournalDay extends IJournalWeather {
  worksiteId: string;
  date: string;                       // YYYY-MM-DD, jamais dans le futur (jour de Tunis)
  /** Calculé à la lecture, jamais saisi. */
  facts: {
    present: number; absent: number;  // d'après le pointage du jour
    equipment: number;                // engins affectés ce jour-là
    deliveries: { id: string; reference: string }[];
  };
  entries: IJournalEntry[];           // dans l'ordre de réception, retirées comprises
  closedAt: string | null;
  closedByLabel: string | null;
}

interface IJournalEntry {
  id: string;
  kind: JournalEntryKind;
  text: string;                       // 1 à 2 000 caractères, saysSomething
  taskId: string | null; taskLabel: string | null;
  photoFileIds: string[];             // 6 au plus
  /** Une correction cite la note qu'elle corrige (même jour). */
  correctsEntryId: string | null;
  authorLabel: string;                // namedAuthor, comme les dépenses
  /** L'heure du téléphone, indicative ; bornée à la date de la page et jamais au-delà de la réception. */
  notedAt: string;
  /** L'heure du serveur : elle seule fait foi. */
  receivedAt: string;
  /** Reçue après la clôture : ajoutée, marquée, sans rien changer d'autre. */
  late: boolean;
  withdrawnAt: string | null; withdrawnReason: string | null;
}

interface ICreateJournalEntry {
  kind: JournalEntryKind;
  text: string;
  taskId?: string | null;
  photoFileIds?: string[];
  correctsEntryId?: string | null;
  notedAt: string;
  /** UUID choisi par le téléphone : un renvoi après une coupure ne crée pas de doublon. */
  clientId?: string | null;
}

interface IJournalDaySummary {
  date: string; weather: JournalWeather | null; badWeatherDay: boolean;
  entryCount: number; incidentCount: number; closedAt: string | null;
}

const JOURNAL_ERRORS = {
  invalid: 'form.errors.invalid',                       // 400, `field` le nomme
  inFuture: 'journal.errors.inFuture',                  // 400
  dayClosed: 'journal.errors.dayClosed',                // 409 : météo, retrait ou clôture sur une journée close
  alreadyWithdrawn: 'journal.errors.alreadyWithdrawn',  // 409
  notYours: 'journal.errors.notYours',                  // 403 : retirer la note d'un autre
  clientIdTaken: 'journal.errors.clientIdTaken',        // 409, comme les dépenses
  photoTaken: 'journal.errors.photoTaken',              // 409 : photo déjà rattachée à une autre note
};
```

## Photos : même chemin que les justificatifs

- Nouveau type de fichier : `journal_photo: { free: false, upload: [Permission.JOURNAL_WRITE] }`. Il est envoyé par `POST /files` comme `expense_receipt`, donc avec le même nettoyage : **EXIF et GPS retirés** (`normalizeImage`), taille bornée, image seulement.
- Une photo appartient à une seule note (`photoTaken` sinon), du même chantier, envoyée par l'auteur de la note. Elle est lue par sa note, sous `journal:read`, jamais par `GET /files/:id`.
- La géolocalisation demandée par `02` §3.15 n'est **pas** prise dans l'EXIF, qui est retiré. Si le chantier la réclame, ce sera un champ explicite, avec le consentement de la personne, dans une étape suivante.

## Hors réseau (mobile)

- Une note se prend hors réseau, comme une réception :
  - elle entre dans la file du téléphone avec son `clientId` et son `notedAt` ;
  - ses photos sont gardées dans le `photo-store`, et la note est envoyée une fois ses photos envoyées ;
  - un renvoi rend la même note (200).
- **Une note n'est jamais perdue à cause de la clôture** : arrivée après, elle est acceptée et marquée `late`. Le conducteur la voit comme tardive et peut ajouter une correction.
- Au-delà de sept jours, la note est abandonnée et le dit, par le même bandeau que les pointages et les réceptions (#233).
- La météo se saisit seulement en ligne (c'est un remplacement), et la clôture aussi : ni l'une ni l'autre n'entre dans la file.
- La page du jour lue en ligne est gardée sur le téléphone, réduite au nécessaire (notes et faits, sans les photos), pour être relue hors réseau.

## Ce que cette étape ne fait pas

- Clôture automatique.
- Export PDF.
- Diffusion au client.
- Ordres de service, réunions, réserves, HSE.
- Brouillon par l'assistant.

Chacun aura son étape, sur ce même contrat.

## Découpage proposé

1. **shared** : le contrat ci-dessus, avec ses tests (droits par rôle, `JOURNAL_ERRORS`, type de fichier).
2. **API** :
   - Prisma : `journal_days` (météo, clôture) et `journal_entries`, avec un index unique `(organization_id, client_id)` et une table de liens vers les photos ;
   - les routes, avec leurs tests d'intégration.
3. **Web**, puis **mobile** (avec la file), chacun dans sa couche.

## Questions ouvertes (décisions provisoires)

- Le chef peut-il clore ? Provisoirement **non** (conducteur et admin). Le chef écrit, le conducteur clôt.
- Une journée d'intempérie retire-t-elle le jour du pointage attendu ? Provisoirement **non** : l'information est seulement notée et comptée.
