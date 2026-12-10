# 31 — La position au pointage

Note de conception, **sans code**. Ce brouillon du mobile date du 10 décembre 2026 et répond à la demande du tech lead.
- **Décisions provisoires du tech lead** (le PO peut revenir dessus) : le chef seul pointe avec sa position, le périmètre fait 300 m par défaut, la position brute est gardée 30 jours.
- **La sécurité relit la note avant tout code.** Aucun code GPS n'est écrit avant la fusion de la note.

## 1. Le besoin

Le bureau veut savoir que **le pointage a été fait sur le chantier**, et non depuis la maison ou un autre chantier. Il ne veut ni suivre les ouvriers ni prouver leur présence une par une. La position sert de **preuve légère**, qui ne bloque jamais le pointage.

## 2. Qui, quand, quoi

- **Seul le chef de chantier** qui pointe envoie une position, au moment où il valide l'appel du jour. Pour le MVP, un ouvrier qui se pointe lui-même est hors périmètre : ce cas demanderait le consentement de chacun, et la sécurité doit le relire.
- **Une seule position par appel validé**, jamais en continu ni en arrière-plan. C'est **la position du téléphone qui pointe**, pas celle de chaque ouvrier.
- Ce qui part avec l'appel :

| Champ | Valeur | Pourquoi |
|---|---|---|
| `lat`, `lng` | arrondis à 4 décimales (environ 11 m) | assez pour un périmètre de 300 m, pas plus |
| `accuracyM` | la précision annoncée par le téléphone, en mètres entiers | une position à 2 km près ne prouve rien |
| `at` | l'heure du relevé, en ISO | un relevé vieux de plusieurs heures ne vaut pas pour le pointage |

  Si la position manque, refusée ou trop lente, le champ `position` vaut `null`.

## 3. Sur le téléphone

- **La permission** : « pendant l'utilisation » seulement (`requestForegroundPermissionsAsync` d'expo-location), **jamais en arrière-plan**. Elle est demandée la première fois que le chef valide un appel, et non à l'ouverture de l'app. Elle vient avec une phrase en tounsi qui dit pourquoi : « باش نثبتو اللي التسجيل صار في الحضيرة. ».
- **La précision demandée** : `Accuracy.Balanced` (environ 100 m), pour économiser la batterie. Le relevé dure **10 s au plus**, et la position reçue est acceptée si elle a moins de 2 minutes.
- **Le pointage n'attend jamais le GPS.** Le relevé démarre à l'ouverture de l'écran d'appel. S'il n'est pas prêt quand le chef valide, l'appel part avec `position: null`.
- **Hors réseau** : la position voyage dans l'entrée en file de l'appel, et **disparaît avec elle**, une fois envoyée, abandonnée après 7 jours, ou au moment où l'on quitte le compte (même règle que toutes les données hors réseau). Elle n'est jamais gardée ailleurs.
- **Si le chef refuse**, ou si le GPS est coupé :
  - le pointage passe quand même, marqué « position inconnue » ;
  - rien n'est redemandé à chaque appel ;
  - un rappel discret apparaît dans Paramètres › Pointage, avec « Autoriser la position », qui ouvre les réglages du système si le refus est définitif ;
  - **aucun blocage, aucune pénalité.**
- **Ce que voit le chef** : rien de plus qu'aujourd'hui, et surtout pas une carte de lui-même. Une ligne discrète dit seulement « Position jointe » ou « Sans position ».

## 4. Côté API (au back de le préciser)

- `POST worksites/:id/attendance/:date/validate` (`timesheet:manage`) accepte un `position` facultatif, de la forme `{ lat, lng, accuracyM, at } | null`. Un corps ancien, sans ce champ, reste valable.
- **Le périmètre du chantier** : la fiche chantier a déjà `latitude` et `longitude`. Il faut y ajouter `radiusM`, 300 par défaut, réglable sur le web sous `worksite:manage`.
- **L'indicateur**, calculé à l'arrivée et gardé avec l'appel :

| Valeur | Cas |
|---|---|
| `inside` | la distance moins la précision annoncée tient dans le rayon |
| `outside` | la distance moins la précision annoncée dépasse le rayon |
| `unknown` | aucune position, ou une précision au-delà de 500 m, ou le relevé a plus de 2 minutes de plus que la validation, ou le chantier n'a pas de point |

- **La position brute** est gardée **30 jours**, puis effacée par la purge quotidienne (#149). **Seul l'indicateur reste.**
- **Qui voit quoi** :
  - le bureau voit l'indicateur avec le pointage, sous `timesheet:read`. La position brute, pendant ses 30 jours, n'est visible que sous un droit à part, à décider avec la sécurité (par exemple `timesheet:audit`) ;
  - l'ouvrier ne voit rien ;
  - les autres chefs ne voient rien.
- **Aucune position dans les journaux** de l'API, ni dans les erreurs.

## 5. Vie privée

- La politique de confidentialité doit dire, avant la mise en service :
  - ce qui est relevé (une position, au pointage, celle du chef) ;
  - pourquoi ;
  - combien de temps c'est gardé (30 jours pour la position, l'indicateur avec l'appel) ;
  - qui le voit ;
  - et qu'un refus ne bloque rien.
- Le relevé reste **proportionné** : un seul point, arrondi, au seul moment du pointage, jamais en continu. La loi organique n° 2004-63 sur les données personnelles en Tunisie demande une finalité déclarée et une durée limitée. **Question PO** : faut-il une déclaration à l'INPDP pour ce traitement ?

## 6. Ce qui est hors périmètre

- Suivre un engin ou une personne en continu, en arrière-plan.
- Un ouvrier qui se pointe lui-même, avec son téléphone.
- Bloquer un pointage parce qu'il est hors du périmètre.
- Une carte des pointages sur le web : elle viendra peut-être plus tard, sous le droit d'audit.

## 7. Découpage proposé, après la fusion de la note et l'avis de la sécurité

1. **Shared** :
   - le type `IAttendancePosition` ;
   - `POSITION_LIMITS` : 4 décimales, 500 m de précision au plus, 2 minutes d'âge au plus, 300 m de rayon par défaut ;
   - `positionVerdict(position, worksite, validatedAt)`, testé des deux côtés.
2. **Back** :
   - la migration : `radiusM` sur le chantier, et `position`, `positionVerdict`, `positionPurgedAt` sur l'appel ;
   - la route de validation, la purge à 30 jours et le droit d'audit.
3. **Mobile** :
   - expo-location et la permission ;
   - le relevé à l'ouverture de l'écran, la position dans l'entrée en file, Paramètres › Pointage ;
   - tout cela derrière un drapeau, `ROLL_CALL_POSITION_READY`.
4. **Web** :
   - le rayon sur la fiche chantier ;
   - l'indicateur sur l'appel du jour.
