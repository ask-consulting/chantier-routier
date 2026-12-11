# Export comptable de la paie et coût employeur (note de conception)

Statut : **proposition du front, à valider par le tech lead, puis à relire par le back (API, base) et
la sécurité (droits, ce qui sort du serveur).** Rien n'est codé.
Ce sont les points C8 de l'inventaire des écarts du MVP, et les questions 5 et 7 de docs/21.

## 1. Ce que l'entreprise doit pouvoir faire

1. **Remettre au comptable le mois de paie dans un fichier** qu'il ouvre tel quel dans Excel : une
   ligne par ouvrier, les montants du relevé.
2. **Voir ce que la paie coûte vraiment à l'entreprise** : le salaire, plus les charges
   patronales. Ces charges sont estimées par un coefficient que **l'entreprise saisit elle-même**,
   en attendant les règles légales confirmées par l'expert-comptable.

## 2. Principes

- **Aucun nouveau calcul de salaire.** L'export relit le mois de paie existant (`IPayrollMonth`,
  `GET /payroll/:month`), ligne pour ligne. Ce qui est dû reste calculé par `shared/pay`, comme
  aujourd'hui (docs/21, principe 3).
- **Aucun taux dans le code.** Pas de taux CNSS, ni d'accident du travail, ni de valeur par
  défaut. Tant que l'entreprise n'a rien saisi, le coût employeur est **« non réglé »**, jamais 0
  ni une valeur devinée (docs/21, question 5).
- **Le passé ne bouge pas.** Le coefficient est figé avec le mois à sa clôture, comme le reste de
  ses montants (docs/21, principe 4). Le changer ensuite ne réécrit aucun mois clos.
- **Montants entiers en millimes**, et l'arrondi est fait une seule fois, ligne par ligne.

## 3. Le fichier exporté

### 3.1 Format : CSV pour Excel

Les conventions sont celles des exports du DAO (`DAO_EXPORT_CSV`), déjà relus par la sécurité :
- UTF-8 **avec BOM**, pour que les noms en arabe s'ouvrent dans Excel ;
- séparateur `;`, fins de ligne CRLF ;
- **virgule décimale**, montants en dinars à trois décimales (`1250,500`), par `csvDinars`
  **seulement**. Elle passe de l'API du DAO à shared, sans copie. Un montant négatif reste un
  nombre (`-12,500`) : il ne passe jamais par `csvTextCell` ;
- **toutes les cellules texte** (le nom, la base de paie, le mois, le libellé du total) passent par
  `csvTextCell`, **réutilisée telle quelle, sans copie**. Elle fait ce qui suit :
  - elle lit la tête de la cellule comme un tableur : normalisée en NFKC (un `＝` pleine largeur
    devient `=`), sans ce qu'il saute (espaces de toute largeur, caractères de largeur nulle,
    marques et isolats de direction, BOM, trait d'union conditionnel) ;
  - si le texte ou cette tête commence par `=`, `+`, `-`, `@`, une tabulation, CR, LF ou le signe
    moins U+2212, elle ajoute une `'` devant. Le texte écrit reste celui donné ;
  - elle met entre guillemets une cellule qui contient `;`, `"` ou un retour à la ligne, et double
    les guillemets.

  Un nom d'ouvrier ne devient jamais une formule. Test : des noms qui commencent par U+202E suivi
  de `=`, et par `＝`.

**Pourquoi pas Excel (.xlsx) au MVP** : un CSV s'ouvre dans Excel, LibreOffice et les logiciels
comptables tunisiens courants, qui l'importent. Le `.xlsx` demande une bibliothèque d'écriture,
donc un nouveau paquet à faire relire par la sécurité. Il viendra si un comptable le demande
(docs/21, question 7 : « pas de format de logiciel comptable avant qu'un client en demande un »).

### 3.2 Colonnes

Une ligne par ligne de `IPayrollMonth.lines`, dans l'ordre de l'écran (par nom). Une **ligne de
total** est ajoutée à la fin, avec les sommes des colonnes de montants.

| Colonne | Source |
|---|---|
| Mois | `month` (`2026-11`) |
| Ouvrier | `workerName` |
| Base de paie | `payBasis` (« à l'heure », « au jour », « au mois »), en français |
| Jours présents | `presentDays` |
| Heures | `hours` |
| Heures au-delà de la journée | `extraHours` |
| Brut | `gross` |
| Forfaits | `lumpSums` |
| Régularisation | `regularization` |
| Remboursements | `reimbursements` |
| Avances | `advances` |
| Report du mois précédent | `carriedOwed` |
| Net à payer | `net` |
| Reste dû au mois suivant | `owedNext` |
| Coefficient de charges (%) | figé du mois, vide si non réglé |
| Charges patronales estimées | §4, vide si non réglé |
| Coût employeur | §4, vide si non réglé |

- **En-têtes en français** (décision provisoire). Les comptables travaillent en français, et
  l'écran web reste dans la langue de l'utilisateur.
- **Nom du fichier** : le mois et l'entreprise seulement, jamais un nom de personne.
  - L'en-tête porte **les deux paramètres** : `attachment; filename="paie-2026-11.csv";
    filename*=UTF-8''paie-2026-11-%D8%B4%D8%B1%D9%83%D8%A9.csv`.
  - `filename` est le repli ASCII sûr, le mois seul.
  - `filename*` est encodé en `%XX` sur les octets UTF-8, selon l'**attr-char de la RFC 5987**.
    Seuls restent en clair les lettres ASCII, les chiffres, et `#`, `$`, `&`, `+`, `-`, `.`,
    `^`, `_`, `|`, `~`. **`'`, `(`, `)`, `*` et `!` sont toujours encodés** : `'` sépare les parties
    de la valeur, et `!` est encodé par prudence, même si la RFC le permet. Ce n'est donc pas un
    simple `encodeURIComponent`, qui laisse passer les cinq : une fonction dédiée, dans shared,
    avec ses tests.
  - Le nom de l'entreprise passe d'abord par un filtre : les caractères de contrôle, les marques de
    direction, `/`, `\`, `"`, `;` et les retours à la ligne sont retirés, et le nom est borné à **60
    points de code** (pas 60 unités UTF-16). Un nom vide après le filtre donne le repli seul.
  - Test : un nom d'entreprise avec `"`, `;`, une apostrophe, un `%`, un retour à la ligne et un
    U+202E n'injecte rien dans l'en-tête, et chacun est encodé ou retiré comme prévu.

### 3.3 Quel mois s'exporte

- **Un mois clos seulement** (décision provisoire). Le comptable paie et déclare sur des chiffres
  qui ne bougeront plus. Un mois ouvert donne 409 `payroll.errors.notClosed`, et le bouton de
  l'écran est désactivé avec la raison.
- Un mois clos porte ses montants figés. Si `recomputedDiffers` est vrai, le fichier exporte
  **quand même les montants figés**, ceux qui ont été payés. La différence ira en régularisation
  sur le mois suivant (docs/21, D2), et elle y sera exportée.

### 3.4 Ce qui ne sort jamais du serveur

- **Aucun numéro CNSS ni de CIN** : la base n'en porte aucun aujourd'hui (`workers` n'a ni l'un ni
  l'autre). Les ajouter, même pour la déclaration CNSS, demande une **décision explicite du PO**,
  une note à part et l'avis de la sécurité (données personnelles, INPDP).
- **Ni téléphone, ni adresse, ni identifiant interne** (`workerId`) dans le fichier. Si le
  comptable a besoin d'une clé stable pour rapprocher deux mois, la question part au PO (§7) ; la
  réponse probable est un **matricule** saisi par l'entreprise, jamais un identifiant technique.
- **Aucun nom de chantier ni de tâche** : le relevé détaillé reste à l'écran. Le fichier ne porte
  que le mois, par ouvrier.
- **Le fichier n'est jamais gardé côté serveur.** Il est produit à la demande, avec
  `Cache-Control: no-store` et `X-Content-Type-Options: nosniff`.
- **La trace est écrite avant d'envoyer le fichier**, dans la même requête : si l'écriture
  échoue, aucun fichier ne sort.
- **Le web ne le garde pas non plus** : un téléchargement, sans copie dans un cache.

## 4. Coût employeur

### 4.1 Le calcul (pur, dans `shared/pay`)

```
base des charges   = brut + forfaits + régularisation
charges patronales = roundMinor(base × coefficient)   — l'arrondi de toute la paie (shared/money)
coût employeur     = base + charges patronales
```

- **La base** est le salaire, pas les mouvements d'argent :
  - les **remboursements** sont exclus : c'est de l'argent avancé par l'ouvrier, pas du salaire ;
  - les **avances** et le **report** sont exclus aussi : ils déplacent un paiement, ils n'ajoutent
    pas de salaire.

  La base exacte (et la question de la régularisation négative) part à l'expert-comptable (§7).
- **Une base négative** (régularisation plus grande que le brut) donne des charges négatives,
  sans plancher. C'est la correction d'un mois précédent qui avait trop compté. À confirmer (§7).
- **L'arrondi** est `roundMinor`, celui de toute la paie, jamais une règle écrite à part : avec
  une base négative, deux règles différentes s'écarteraient d'un millime.
- **Le total du mois** est la somme des lignes, jamais un calcul sur le total : les chiffres du
  fichier s'additionnent au millime.

### 4.2 Le coefficient

- **Un par entreprise**, dans Paramètres › Paie, sous `payroll:manage`. Il s'ajoute au réglage
  existant `salaryChangeRule`.
- Il se saisit **en pour cent, avec deux décimales** (`25,75 %`), et se stocke en **points de
  base** (`2575`), un entier comme les montants.
- **Sans valeur par défaut, sans suggestion.** Le champ est vide à la création de l'entreprise. Le
  texte d'aide dit : « Le pourcentage que votre comptable vous donne pour les charges patronales.
  Chantia ne le calcule pas. » Aucun chiffre n'est proposé.
- Bornes : de 0 à 100 % (0 à 10 000 points de base). Au-delà : 400 `payroll.errors.chargeRateRange`.
- **Figé à la clôture** : la clôture copie le coefficient du moment sur le mois clos, comme
  elle fige déjà `salaryChangeRule` (`payroll_months.salary_change_rule`). Un mois
  ouvert lit le coefficient courant, et l'écran le dit (« coefficient actuel, figé à la
  clôture »).

### 4.3 Où il se voit

- **Paie du mois** (web, `payroll:read`) : trois colonnes, le coefficient, les charges et le coût
  employeur, avec « non réglé » et un lien vers le réglage pour qui a `payroll:manage`.
- **Export** : les mêmes colonnes (§3.2).
- **Coût du chantier** (docs/20, docs/21 §4) : la ligne « charges » = main-d'œuvre × coefficient,
  sous `budget:read`. **Le coefficient se déduit de cette ligne** (charges ÷ main-d'œuvre) pour qui
  a `budget:read` : c'est un chiffre de l'entreprise, et la sécurité l'accepte. Elle **réutilise la même fonction pure**, et dit « coefficient non réglé »
  plutôt que 0. C'est une PR à part, qui suit celle-ci.
- **Mobile** : rien, comme pour toute la paie (docs/21, Droits).

## 5. Droits

- **L'export demande `payroll:read`**, sans nouvelle permission (décision proposée). Le fichier ne
  contient rien que l'écran de la paie du mois ne montre déjà à la même personne. Une permission
  `payroll:export` à part ne protégerait rien de plus : qui lit l'écran peut le recopier.
- **C'est un privilège d'entreprise** (`COMPANY_PRIVILEGES`), comme la paie : un profil limité à
  certains chantiers ne le porte pas.
- **Non-fuite** : `budget:read` sur tous les chantiers, sans `payroll:read`, donne 403 sur
  l'export. Un test d'intégration le vérifie, comme pour les autres routes de la paie.
- **Tests de droits** :
  - un profil limité à une liste de chantiers qui porterait `payroll:read` donne 403 (le droit
    est retiré à l'autorisation) ;
  - un chef de chantier ou un intervenant extérieur donne 403 ou 404 ;
  - A/B entre entreprises, sur l'export **et** sur `lastExport` ;
  - web : pas de bouton sans le droit, avec un contrôle négatif par garde.
- **Pas de `payroll:export`** : c'est confirmé par la sécurité.
- **Régler le coefficient** demande `payroll:manage`. Le lire demande `payroll:read`.
- **Trace** : chaque export est noté (qui, quand, quel mois, combien de lignes) dans
  `payroll_exports`. Le fichier sort de l'application, donc on garde la trace de qui l'a sorti.
  - **On garde l'identifiant du compte, jamais son nom**, comme le fil d'activité (#592) et la
    validation des lignes (#593). Le nom se lit à la lecture, dans l'annuaire, sous
    `TENANT_PRISMA`. Une trace figée ne garde ainsi le nom de personne pour toujours : la conservation
    prévoit l'anonymisation trois ans après la fin d'utilisation, et la suppression d'un compte sur
    demande sous 30 jours.
  - **La trace est figée** : un déclencheur refuse toute modification et toute suppression, sauf la
    purge de la démonstration, et sauf la seule mise à `NULL` de l'auteur quand son compte est
    supprimé (§6.3).
  - Elle se lit dans la paie du mois, sous `payroll:read` : « exporté le 3 décembre par Amel ».
    Quand le compte de l'auteur a été effacé : « exporté le 3 décembre », **sans nom**.
- **La trace est écrite avant d'envoyer le corps**, dans la même requête. Si l'écriture échoue, la
  réponse est un 500 et **aucun fichier ne part**. **Aucun log ne contient le contenu du fichier**,
  ni une de ses lignes.
- **Côté web** : le téléchargement passe par `fetch` avec l'en-tête `Authorization`, puis par un
  blob, et `URL.revokeObjectURL` une fois le lien cliqué. **Jamais de jeton dans l'URL**, et pas de
  cache dans un service worker.
- **Les intervenants extérieurs et le chef de chantier** : rien, jamais.

## 6. Contrat de shared et base

### 6.1 shared

```ts
// payroll.interface.ts
export interface IPayrollSettings {
  salaryChangeRule: SalaryChangeRule;
  /** Points de base (2575 = 25,75 %), saisi par l'entreprise ; `null` : non réglé. Jamais de défaut. */
  employerChargeRateBp: number | null;
}

export const EMPLOYER_CHARGE_RATE_MAX_BP = 10_000;

export interface IPayrollLine {
  // … l'existant
  /** Optionnels tant que l'API ne les envoie pas. `null` : coefficient non réglé. */
  employerCharges?: number | null;
  employerCost?: number | null;
}

export interface IPayrollMonth {
  // … l'existant
  /** Le coefficient du mois : figé s'il est clos, le courant sinon ; `null` : non réglé. */
  employerChargeRateBp?: number | null;
  /** Le dernier export de ce mois, `null` s'il n'y en a pas eu. */
  /** `byLabel: null` : le compte de l'auteur a été effacé, l'écran dit « exporté le … » sans nom. Aucun identifiant de compte. */
  lastExport?: { at: string; byLabel: string | null; lines: number } | null;
}

// payroll.errors
//   chargeRateRange : 400, le coefficient hors de 0..10 000
//   notClosed       : 409, export d'un mois ouvert
```

- `shared/pay/employer-cost.ts` contient `employerCharges(base, rateBp)` et `employerCostOf(line,
  rateBp)`, des fonctions pures, testées dans shared : l'arrondi, la base négative, `null`.
- `shared/pay/payroll-csv.ts` contient `payrollCsv(month)`, pure aussi. L'API l'appelle, et elle
  se teste dans shared sans base : les colonnes, le BOM, la formule neutralisée, l'arabe, la ligne
  de total.

### 6.2 Routes

| Action | Route | Droit | Réponse |
|---|---|---|---|
| Lire les réglages | `GET /payroll/settings` (existe) | `payroll:read` | gagne `employerChargeRateBp` |
| Régler | `PUT /payroll/settings` (existe) | `payroll:manage` | idem, 400 `chargeRateRange` |
| Exporter | `GET /payroll/:month/export.csv` | `payroll:read` | 200 `text/csv; charset=utf-8`, `attachment; filename="paie-2026-11.csv"; filename*=UTF-8''…`, `no-store`, `nosniff` ; 409 `notClosed` ; 400 `invalidMonth` |

### 6.3 Base (une migration, côté back)

```sql
ALTER TABLE payroll_settings ADD COLUMN employer_charge_rate_bp integer NULL;
ALTER TABLE payroll_settings ADD CONSTRAINT ck_payroll_settings_charge_rate
  CHECK (employer_charge_rate_bp IS NULL OR employer_charge_rate_bp BETWEEN 0 AND 10000);

-- le coefficient figé avec le mois clos
ALTER TABLE payroll_months ADD COLUMN employer_charge_rate_bp integer NULL;
ALTER TABLE payroll_months ADD CONSTRAINT ck_payroll_months_charge_rate
  CHECK (employer_charge_rate_bp IS NULL OR employer_charge_rate_bp BETWEEN 0 AND 10000);

CREATE TABLE payroll_exports (
  id               uuid NOT NULL,
  organization_id  uuid NOT NULL,
  month            text NOT NULL,
  exported_by_id   uuid NULL,
  lines            integer NOT NULL,
  exported_at      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_payroll_exports PRIMARY KEY (id),
  CONSTRAINT fk_payroll_exports_organizations FOREIGN KEY (organization_id)
    REFERENCES identity.organizations (id),
  CONSTRAINT fk_payroll_exports_exported_by FOREIGN KEY (exported_by_id)
    REFERENCES identity.app_users (id) ON DELETE SET NULL,
  CONSTRAINT ck_payroll_exports_month CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  -- un export ne porte que sur un mois clos de la même entreprise
  CONSTRAINT fk_payroll_exports_payroll_months FOREIGN KEY (organization_id, month)
    REFERENCES payroll_months (organization_id, month),
  CONSTRAINT ck_payroll_exports_lines CHECK (lines >= 0)
);
CREATE INDEX ix_payroll_exports_organization_id_month ON payroll_exports (organization_id, month, exported_at);
```

- Les colonnes sont **nullables, sans défaut** : la migration passe sur l'existant sans rien
  inventer. Les mois déjà clos gardent `NULL` (« non réglé »), et on ne leur attribue jamais après
  coup un coefficient qu'ils n'avaient pas.
- **Le mois clos est protégé par un déclencheur** (docs/21, D1), qui refuse toute modification de
  ses tables. La nouvelle colonne de `payroll_months` s'écrit **dans le même INSERT** que la
  clôture, jamais par un UPDATE ensuite. Le déclencheur n'a pas à changer, ce qu'un test confirme.
- Les commentaires de la migration n'ont pas de point-virgule. Les bornes du CHECK reprennent
  `EMPLOYER_CHARGE_RATE_MAX_BP`, ce que le test d'intégration vérifie.
- `payroll_exports` passe sous `TENANT_PRISMA`, et se lit sous `payroll:read`. Elle ne garde ni le
  fichier ni son contenu, ni le nom de l'auteur. Le déclencheur `tg_payroll_exports_frozen`
  (`BEFORE UPDATE OR DELETE`), sur le modèle de `payroll_line_validation_frozen` (#593), refuse
  tout, avec deux exceptions :
  - la purge (`purging_organization`, comme `payroll_month_frozen`) ;
  - **la seule mise à `NULL` de `exported_by_id`**, quand toutes les autres colonnes restent
    `IS NOT DISTINCT FROM` leur ancienne valeur : c'est ce que fait `ON DELETE SET NULL` à la
    suppression d'un compte.

  Tests d'intégration :
  - un UPDATE et un DELETE sont refusés ;
  - **supprimer le compte de l'auteur laisse une trace sans personne**, et la paie du mois se
    relit par HTTP avec `lastExport.byLabel: null` ;
  - **contrôle négatif** : une mise à NULL de `exported_by_id` qui change en même temps une autre
    colonne (`lines`, `month`) est refusée.
- **Le mois** : `text` (et non `char(7)`), avec `ck_payroll_exports_month` et une FK composée
  `(organization_id, month)` vers `payroll_months`. Un export ne porte ainsi que sur un mois clos
  de la même entreprise, ce que la base garantit en plus du 409 `notClosed`.
  - **Le type doit être celui de la colonne référencée** pour que la FK tienne. Or
    `payroll_months.month` est `char(7)` aujourd'hui : soit `payroll_exports.month` reste en
    `char(7)`, soit les deux passent en `text`. **Le back tranche.**
  - **Le CHECK et la FK se recouvrent** : un mois mal formé ne peut pas exister dans
    `payroll_months`. Le CHECK reste, comme l'a demandé la sécurité, pour le cas où la FK serait
    retirée un jour. Son test l'atteint directement : un INSERT au mois mal formé est refusé par
    `ck_payroll_exports_month`, et le message de la contrainte le prouve.

## 7. Questions pour le PO et l'expert-comptable

Aucune ne bloque le MVP, puisque le coefficient est saisi par l'entreprise. Leurs réponses
remplaceront le coefficient unique par le détail légal.

| Question | Pour | Décision provisoire |
|---|---|---|
| Taux CNSS (part patronale) applicable à un ouvrier du BTP, son assiette et ses plafonds | expert-comptable | aucun taux dans le code ; coefficient saisi par l'entreprise |
| Taux d'accident du travail selon l'activité (route, bâtiment, réseaux) | expert-comptable | inclus dans le coefficient de l'entreprise |
| Autres charges patronales (formation professionnelle, logement social) et exonérations | expert-comptable | idem |
| Base des charges : brut + forfaits + régularisation ? Une régularisation négative réduit-elle les charges ? | expert-comptable | oui aux deux, sans plancher |
| Format attendu par le comptable : CSV suffit-il, ou un format de logiciel précis ? | PO, avec un comptable client | CSV |
| Une clé stable par ouvrier dans le fichier (matricule) ? | PO | non au MVP ; le nom seul |
| Numéros CNSS et CIN pour la déclaration CNSS | PO, puis sécurité | **jamais sans décision explicite** ; hors de cette note |
| Exporter un mois encore ouvert (« provisoire ») ? | PO | non : mois clos seulement |
| En-têtes en arabe ? | PO | français seulement |

## 8. Découpage proposé

**Ordre** : l'export dépend de la clôture du mois, donc de l'**étape C de la paie** (la validation
par le comptable et la clôture, docs/21). **L'API de C8 vient après C.** Sa migration attend son
tour : une seule migration ouverte à la fois. Les parts de shared et la note peuvent avancer
avant.

1. **shared** :
   - `employerCharges`, `payrollCsv`, les types optionnels et les codes, avec leurs tests ;
   - contrôles négatifs sur la neutralisation de formule et l'arrondi.
2. **API** (une migration) :
   - le coefficient dans les réglages ;
   - le figé à la clôture ;
   - la route d'export ;
   - `payroll_exports` et `lastExport` ;
   - les tests : non-fuite (403 avec `budget:read` partout), A/B entre entreprises, mois ouvert
     (409), et le fichier relu par HTTP (BOM, colonnes, total).
3. **Web**, derrière `PAYROLL_EXPORT_READY` :
   - le champ du coefficient dans Paramètres › Paie ;
   - les trois colonnes de la paie du mois, avec « non réglé » ;
   - le bouton « Exporter pour le comptable » et la trace du dernier export.
4. **Coût du chantier** : la ligne « charges » (docs/21 §4), dans une PR à part.

### Tests prévus (web)

- **Le coefficient** :
  - vide à l'arrivée, aucun chiffre proposé ;
  - `25,75` envoyé comme `2575` ;
  - 400 `chargeRateRange` dit sous le champ ;
  - la saisie suit la règle des montants déjà en place (virgule ou point), en français comme en
    arabe.
- **La paie du mois** : « non réglé » plutôt que 0, et le lien vers le réglage seulement avec
  `payroll:manage`.
- **L'export** :
  - bouton désactivé sur un mois ouvert, avec la raison ;
  - le téléchargement appelle la bonne route ;
  - la trace « exporté le … par … » ;
  - rien d'exporté sans `payroll:read` : le bouton n'est pas là.
- **Contrôles négatifs** sur chaque garde.
