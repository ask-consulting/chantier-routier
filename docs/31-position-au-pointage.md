# 31 — La position au pointage

Note de conception, **sans code**. Ce brouillon du mobile date du 10 décembre 2026 et répond à la demande du tech lead.
- **Décisions provisoires du tech lead** (le PO peut revenir dessus) :
  - le chef seul pointe avec sa position ;
  - le périmètre fait 300 m par défaut ;
  - **la position brute n'est pas gardée.**
- **Relue par la sécurité** : ses demandes sont intégrées. Aucun code GPS n'est écrit avant la fusion de la note.

## 1. Le besoin

Le bureau veut une **indication** que l'appel du jour a été validé près du chantier. Il ne veut ni suivre les ouvriers ni prouver leur présence une par une.

> **Position déclarée par le téléphone, indicative, jamais probante, jamais utilisée pour une sanction ni pour la paie.**

Un téléphone peut annoncer une position fausse. L'indicateur est un repère pour le bureau, rien de plus, et il ne bloque jamais le pointage.

## 2. Qui, quand, quoi

- **Seul le chef de chantier**, au moment où il **valide l'appel du jour** sur le téléphone. Pour le MVP, l'auto-pointage d'un ouvrier est hors périmètre.
- **Une seule position par validation**, jamais en continu ni en arrière-plan. C'est **la position du téléphone du chef**, pas celle des ouvriers.
- Ce que le téléphone envoie avec la validation, dans un champ `position` facultatif :

| Champ | Valeur |
|---|---|
| `lat`, `lng` | degrés décimaux |
| `accuracyM` | la précision annoncée par le téléphone, en mètres |
| `at` | `location.timestamp`, en ISO |
| `mocked` | Android seulement : `true` si le système signale une position simulée. Sous iOS, rien ne permet de le détecter, et le champ est absent. |

  `position` vaut `null` si le chef refuse, si le GPS est coupé ou si le relevé est trop lent.

## 3. Sur le téléphone

- **La permission** : « pendant l'utilisation » seulement (`requestForegroundPermissionsAsync` d'expo-location), **jamais en arrière-plan**. Elle est demandée la première fois que le chef valide un appel, et non à l'ouverture de l'app. Elle vient avec une phrase en tounsi qui dit pourquoi : « باش نثبتو اللي التسجيل صار في الحضيرة. ».
- **Ce que le binaire déclare** : tant que `ROLL_CALL_POSITION_READY` est fermé, l'app Android ne déclare **aucune position** : `ACCESS_COARSE_LOCATION` et `ACCESS_FINE_LOCATION` sont dans `blockedPermissions` (app.json). Un test échoue si le drapeau s'ouvre sans les rendre. Drapeau ouvert, l'app déclare la position **approximative et précise, au premier plan seulement**, avec ces deux permissions ; `ACCESS_BACKGROUND_LOCATION` et `FOREGROUND_SERVICE_LOCATION` sont retirées du manifeste. Sur iOS, tant que le drapeau est fermé, aucun texte de position n'est déclaré non plus ; un test lit la configuration qu'Expo calcule. Drapeau ouvert, seul `NSLocationWhenInUseUsageDescription` l'est, en français (« Chantia lit la position du téléphone une seule fois, quand vous validez l'appel du jour, pour indiquer au bureau que le pointage est fait près du chantier. Un refus ne bloque rien. ») et en tounsi (« باش نثبتو اللي التسجيل صار في الحضيرة. كان ما تقبلش، البوانتاج يتصادق عادي. »), dans app.json (`locationWhenInUsePermission`) et dans `locales` ; ni le mouvement, ni la précision complète, ni l'arrière-plan ne le sont. **Avant un envoi à Apple avec le drapeau encore fermé** : le code d'expo-location reste dans l'application, et Apple peut refuser un envoi sans ce texte. Il faudra alors retirer la bibliothèque de l'app iOS, ou rendre le texte. La position précise est gardée, car l'approximative d'Android (environ 2 km) rendrait l'indicateur toujours `unknown` avec un rayon de 300 m. **Les fiches des magasins** (Play Console, sécurité des données, et App Store, confidentialité) devront déclarer cette collecte avant la sortie de ce build.
- **Avant un dépôt sur le Play Store, pas pour l'APK de test** : un petit plugin de configuration retire `LocationTaskService` et `LocationForegroundService` (`tools:node="remove"`). expo-location laisse ces deux services dans le manifeste fusionné, même si l'app ne s'en sert pas et que `FOREGROUND_SERVICE_LOCATION` est retirée. La Play Console pourrait alors demander une déclaration de service au premier plan. Décidé avec le tech lead le 12 décembre 2026.
- **La précision demandée** : `Accuracy.Balanced`, environ 100 m. Le relevé démarre à l'ouverture de l'écran d'appel et dure **10 s au plus**.
- **Le pointage n'attend jamais le GPS.** Si la position n'est pas prête au moment de valider, la validation part avec `position: null`.
- **La position ne bloque jamais la validation.**
  - Avant l'envoi, le téléphone vérifie la forme de la position avec les bornes de shared (`lat`, `lng`, `accuracyM`, `at`). Si elle est invalide, il envoie `position: null`.
  - Si l'API répond 400 sur le champ `position`, l'appli **réessaie une seule fois sans elle**. La validation passe alors « sans position ».
- **En ligne seulement.** La validation passe déjà par `useOnlineWrite` : elle n'est **pas en file**. **Rien de la position n'est stocké sur le téléphone**, ni en file, ni en cache, ni dans les journaux.
- **Si le chef refuse**, ou si le GPS est coupé :
  - la validation passe, « sans position » ;
  - rien n'est redemandé à chaque appel ;
  - un rappel discret apparaît dans Paramètres › Pointage, avec « Autoriser la position », qui ouvre les réglages du système si le refus est définitif ;
  - **aucun blocage, aucune pénalité.**
- **Ce que voit le chef** : une ligne discrète, « Position jointe » ou « Sans position », et jamais de carte.
- **À essayer au premier build, sur un Android 7 à 9** (émulateur ou vrai téléphone) : la prise de photo, qui demande `CAMERA` et `WRITE_EXTERNAL_STORAGE` sous Android 10. Elle doit marcher sans `READ_EXTERNAL_STORAGE`, qui est bloquée. L'app n'ouvre plus la galerie.

## 4. Côté serveur

### 4.1 La route
- `POST worksites/:id/attendance/:date/validate` (`timesheet:manage`) accepte le `position` facultatif. Un corps sans ce champ reste valable.
- **Le DTO n'a pas de champ indicateur.** Avec `forbidNonWhitelisted`, un champ ajouté est refusé. **L'indicateur est calculé uniquement par le serveur.**
- **Les bornes et l'arrondi sont refaits par le serveur**, sans se fier au téléphone :
  - `lat` doit être entre −90 et 90, `lng` entre −180 et 180 ;
  - `accuracyM` doit être positif et fini ;
  - `at` doit être une date ISO valide.
  Hors de ces bornes, la réponse est 400. **Le message d'erreur ne cite jamais la valeur reçue**, et un test le vérifie.
- Une validation **depuis le web** arrive sans position : elle donne `unknown`, raison « sans position ».

### 4.2 L'indicateur
**L'indicateur dit où était le téléphone au moment de la validation, pas pendant la journée.** L'heure de référence est **celle du serveur, à la réception**. `radiusM` est le rayon du chantier, et `distance` est la distance entre la position reçue et le point du chantier.

Les règles s'appliquent dans l'ordre, et la première qui convient donne l'indicateur :

| # | Condition | Indicateur | Raison gardée |
|---|---|---|---|
| 1 | aucune position | `unknown` | `noPosition` |
| 2 | la date de l'appel n'est pas le jour même à l'heure de Tunis, à la réception (un jour passé validé après coup) | `unknown` | `notToday` |
| 3 | le chantier n'a pas de point | `unknown` | `noSitePoint` |
| 4 | `mocked` vaut `true` | `unknown` | `mocked` |
| 5 | `at` a plus de 30 s d'avance sur l'heure du serveur, ou plus de 2 min de retard | `unknown` | `stale` |
| 6 | `accuracyM > min(radiusM, 500)` | `unknown` | `imprecise` |
| 7 | `distance ≤ radiusM` | `inside` | — |
| 8 | `distance − accuracyM > radiusM` | `outside` | — |
| 9 | sinon | `unknown` | `imprecise` |

La précision annoncée ne peut donc jamais faire passer une position éloignée pour une position « dedans ». Elle ne sert qu'à **ne pas conclure** quand le doute est permis.

**Tests aux limites**, écrits dans shared (`positionVerdict`) et repris par l'API, pour un rayon de 300 m :
- la distance vaut exactement le rayon (300/50), puis le rayon plus 1 m (301/50) ;
- `distance − accuracyM` vaut exactement le rayon (350/50, donc `unknown`), puis 1 m de plus (351/50, donc `outside`) ;
- une précision égale à `min(radiusM, 500)`, puis 1 m au-dessus ;
- une grande distance avec une grande précision annoncée (790/499) donne `unknown`, jamais `inside` ;
- `at` à +30 s et +31 s, à −2 min et à −2 min −1 s ;
- l'appel de la veille validé aujourd'hui (`notToday`), et l'appel du jour validé à 23:59 puis à 00:00 à l'heure de Tunis ;
- la distance à 10 × le rayon, puis 1 m au-delà (plafonnée, §4.3) ;
- `mocked`, sans point de chantier, et sans position.

### 4.3 Ce qui est gardé
- **Une ligne par (organisation, chantier, date)**, liée à la validation et au chef qui l'a faite (`validatedBy`), isolée par `organization_id` (extension tenant de Prisma), comme le reste. **Jamais sur les lignes des ouvriers**, puisque c'est la position du chef.
- **Ce qui est gardé** : l'indicateur, la raison d'un `unknown`, la distance arrondie à 50 m, gardée seulement quand le verdict repose sur elle (`null` pour `noPosition`, `notToday`, `noSitePoint`, `mocked` et `stale`), la précision arrondie au mètre, et le rayon utilisé.
- **Refus par défaut** : une position dont la forme est fausse compte comme absente (`noPosition`). Un point de chantier ou un rayon qui n'en est pas un (non fini, ou un rayon hors de 50 à 5 000 m) compte comme `noSitePoint`. Une heure illisible donne `stale`. Jamais « dedans ».
- **La distance est plafonnée** : au-delà de 10 × le rayon utilisé, seul « au-delà de N m » est gardé (N = 10 × `radiusM`, avec un booléen `distanceCapped`), **jamais la valeur exacte**.
- **La latitude et la longitude ne sont jamais gardées**, ni en base, ni dans les journaux, ni dans les erreurs. Elles servent au calcul, puis disparaissent.
- **Revalidation** : la première position reçue pour ce chantier et ce jour est gardée. Une nouvelle validation ne la remplace pas.
- **Une seule transaction** : l'indicateur de la première position s'écrit dans la même transaction que la validation. Une validation n'existe jamais sans sa ligne, et une ligne n'existe jamais sans sa validation.
- **Le rayon** : `radiusM` est ajouté à la fiche chantier, 300 par défaut, et borné entre 50 et 5 000. Il se règle sur le web sous `worksite:manage`. **Le changer ne recalcule pas le passé**, puisque chaque ligne garde le rayon utilisé.

### 4.4 Qui voit quoi
- **Le bureau** voit, avec le pointage et sous `timesheet:read`, l'indicateur et sa raison en mots neutres :

| Cas | Texte |
|---|---|
| `inside` | « près du point déclaré » |
| `outside` | « loin du point déclaré » |
| `unknown`, `noPosition` | « sans position » |
| `unknown`, `imprecise` | « position imprécise » |

  `notToday`, `stale`, `mocked` et `noSitePoint` sont aussi dits sobrement (« validé un autre jour », etc.). Aucune couleur d'alerte, aucun mot qui accuse.
- `IAttendanceDay` et **les exports de paie** ne portent que l'indicateur, **jamais de coordonnées**.
- Il est vu par **tout lecteur du pointage de ce chantier (`timesheet:read`)**, et par personne d'autre. L'ouvrier, lui, ne voit rien.
- **Il n'y a ni route d'audit ni droit d'audit au MVP.** Ils viendront avec une éventuelle carte d'audit, qui demanderait de garder la position, donc une nouvelle note.

### 4.5 Tests d'isolation
- Entreprise A contre entreprise B : B ne lit ni n'écrit l'indicateur de A, par la route, par `IAttendanceDay` ou par l'export.
- Chantier X contre chantier Y, dans la même entreprise : un chef de X ne valide pas Y avec sa position, et un lecteur limité à X ne voit pas l'indicateur de Y.

## 5. Vie privée

- **La position brute n'est pas gardée** : le serveur ne garde que l'indicateur, la distance arrondie, la précision et le rayon. Rien de la position n'est gardé sur le téléphone.
- La politique de confidentialité doit dire, avant la mise en service :
  - ce qui est relevé (une position, à la validation, celle du chef) ;
  - pourquoi ;
  - ce qui est gardé (l'indicateur, la distance à 50 m près) ;
  - qui le voit ;
  - qu'un refus ne bloque rien ;
  - et la phrase du §1.
- **Questions PO**, que le tech lead lui pose :
  - faut-il une déclaration à l'INPDP (loi organique n° 2004-63) ?
  - qu'en est-il de l'hébergement à l'étranger ?
  Elles bloquent la mise en service, pas la fusion de la note.

## 6. Ce qui est hors périmètre

- Garder la position brute, et une carte d'audit.
- Suivre une personne ou un engin en continu, en arrière-plan.
- Un ouvrier qui se pointe lui-même.
- Bloquer une validation, retenir une paie ou sanctionner sur cet indicateur.

## 7. Découpage proposé, après la fusion de la note

1. **Shared** :
   - `IAttendancePosition` ;
   - `POSITION_LIMITS` : 500 m, +30 s, −2 min, rayon par défaut de 300 m, bornes du rayon de 50 à 5 000 m, arrondi de la distance à 50 m, plafond de la distance à 10 × le rayon ;
   - `positionVerdict(position, sitePoint, radiusM, receivedAt)`, avec les tests aux limites du §4.2.
2. **Back** :
   - la migration : `radiusM` sur le chantier, et la table de l'indicateur par (organisation, chantier, date), isolée par `organization_id` (extension tenant de Prisma) ;
   - la validation, avec les bornes refaites, des erreurs sans valeur, la distance plafonnée et les tests d'isolation ;
   - **la première position gardée, écrite dans la même transaction que la validation** (§4.3).
3. **Mobile** :
   - expo-location et la permission ;
   - le relevé à l'ouverture de l'écran, la position envoyée avec la validation en ligne, Paramètres › Pointage ;
   - la forme vérifiée avant l'envoi (`position: null` si elle est invalide), et un seul nouvel essai sans position sur un 400 du champ `position` (§3) ;
   - tout cela derrière `ROLL_CALL_POSITION_READY`.
4. **Web** :
   - le rayon sur la fiche chantier ;
   - l'indicateur, en mots neutres, sur l'appel du jour.
