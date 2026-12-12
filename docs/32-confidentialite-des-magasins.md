# 32 — Confidentialité : l'écran de l'app et les fiches des magasins

Ce document est un **brouillon pour le PO**. Il prépare ce qu'il devra remplir dans la Play Console (« Sécurité des données ») et dans App Store Connect (« App Privacy ») **avant la sortie du prochain build**. Il se fonde sur ce que le binaire déclare après la #562 : le manifeste de l'app donné par `npx expo config --type introspect`, plus les manifestes de ses bibliothèques. Il ne nomme que les prestataires déjà présents dans docs/ : Render (l'API), Supabase (la base de données et les fichiers), Sentry (les erreurs de l'API) et Brevo (les e-mails).

Dans l'app, l'écran « Confidentialité » de « Mon compte » dit la même chose en mots simples, en français et en tounsi. **Ses textes attendent la relecture du PO.**

## 1. Ce que le binaire déclare

**Android : le manifeste fusionné**, c'est-à-dire celui de l'app plus ceux des bibliothèques. L'introspection ne donne que celui de l'app ; les lignes des bibliothèques viennent de leurs propres `AndroidManifest.xml`. À revérifier sur l'APK du premier build (`aapt dump permissions`).

| Permission | Origine | Pourquoi |
|---|---|---|
| `INTERNET` | L'app, `expo-file-system`, `expo-image` | Pour parler à l'API |
| `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION` | `expo-location` | La position, une seule fois, à la validation du pointage (docs/31), au premier plan seulement |
| `CAMERA` | `expo-image-picker` | L'appareil photo, au premier plan, seulement quand on prend une photo |
| `WRITE_EXTERNAL_STORAGE`, jusqu'à Android 12 (`maxSdkVersion` 32) | `expo-image-picker`, `expo-file-system` | Exigée par `expo-image-picker` pour l'appareil photo sous Android 10 (#562) |
| `ACCESS_NETWORK_STATE` | `@react-native-community/netinfo`, `expo-image`, `expo-updates` | Savoir si le réseau est là (la file hors ligne), sans donnée |
| `ACCESS_WIFI_STATE` | `@react-native-community/netinfo` | Le type de connexion, sans donnée. Déclarée par le manifeste de la bibliothèque (12.0.1), à confirmer sur l'APK |
| `VIBRATE` | Le gabarit de l'app | Sans donnée |

**Retirées du manifeste** (`tools:node="remove"`) : `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE_LOCATION`, `READ_EXTERNAL_STORAGE`, `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_VISUAL_USER_SELECTED`, `SYSTEM_ALERT_WINDOW` et `RECORD_AUDIO`. `allowBackup` vaut `false`.

**iOS** (`Info.plist`), avec ses textes en français et en tounsi (`locales/`) :
- `NSCameraUsageDescription` ;
- `NSLocationWhenInUseUsageDescription`.

**La galerie n'est plus lue** : une photo vient toujours de l'appareil photo, donc `NSPhotoLibraryUsageDescription` n'est pas déclaré. `expo-image-picker` contient pourtant du code qui sait l'ouvrir : si l'App Store réclame ce texte au premier envoi, le remettre en disant que l'app n'ouvre pas la galerie.

Ni l'arrière-plan, ni le mouvement, ni la précision complète, ni le micro ne sont déclarés. **Face ID est retiré dans cette PR** : `expo-secure-store` le déclarait par défaut, avec un texte en anglais, alors que l'app ne s'en sert pas.

**Aucun SDK** de publicité, de mesure d'audience ou de suivi d'erreurs n'est dans l'app : Sentry ne suit que l'API (docs/18), sans contenu de requête ni compte : les e-mails, numéros et identifiants sont masqués, et seul le type de navigateur ou de téléphone est envoyé (`scrubErrorEvent`). Il n'y a pas d'identifiant publicitaire.

## 2. Play Console — « Sécurité des données » (brouillon)

- **L'app collecte-t-elle ou partage-t-elle des données ?** Oui, elle en collecte.
- **Partage** : aucun. Render, Supabase, Sentry et Brevo traitent les données pour le compte de Chantia : ce sont des prestataires, ce qui, au sens de Google, n'est pas un partage.
- **Chiffrées en transit** : oui (HTTPS).
- **Suppression** : on la demande par e-mail à `contact@chantia.tn`. Google exige aussi un lien web de demande de suppression pour une app qui a des comptes : `https://www.chantia.tn/suppression-compte` (§4).

| Catégorie Google | Type | Collecté | Obligatoire | Finalité | Remarque |
|---|---|---|---|---|---|
| Position | Position approximative, position précise | Oui | Non (un refus ne bloque rien) | Fonctionnement de l'app | Lue une fois au pointage. La position brute n'est jamais gardée, seulement l'indicateur et la distance arrondie (docs/31 §4.3). **Ne pas la déclarer « traitée de façon éphémère »** : un résultat calculé à partir d'elle est gardé |
| Informations personnelles | Nom, adresse e-mail | Oui | Oui | Fonctionnement de l'app, gestion du compte | Le compte est créé par l'entreprise, sur invitation |
| Photos et vidéos | Photos | Oui | Non | Fonctionnement de l'app | Seulement celles que la personne ajoute, réduites avant l'envoi. Le serveur retire leurs métadonnées (EXIF, dont l'endroit de la prise de vue) avant de les garder, et n'en garde que l'orientation et le profil de couleur (`files/domain/image-metadata.ts`) |
| Informations financières | Autres informations financières | Oui | Non | Fonctionnement de l'app | Les dépenses et les remboursements saisis ou lus |
| Activité dans l'app | Autre contenu généré par l'utilisateur | Oui | Non | Fonctionnement de l'app | Pointage, journal, quantités, contrôles |
| Infos et performances de l'app | Journaux de plantage, diagnostics | **Non** | — | — | Aucun SDK de suivi dans l'app |
| Identifiants de l'appareil | — | **Non** | — | — | Seul le type d'appareil est lu, à partir du user agent (« Mes appareils ») |

## 3. App Store Connect — « App Privacy » (brouillon)

- **Suivi (« tracking »)** : non. Aucune donnée n'est reliée à des données de tiers pour de la publicité.
- **Toutes les données ci-dessous sont reliées à l'identité** (« linked to the user »), puisqu'elles appartiennent à un compte, et servent au **fonctionnement de l'app** (« App Functionality ») seulement.

| Catégorie Apple | Type |
|---|---|
| Contact Info | Name, Email Address |
| Location | Precise Location, Coarse Location |
| User Content | Photos or Videos, Other User Content |
| Financial Info | Other Financial Info |
| Identifiers | User ID |

Rien n'est collecté dans **Usage Data** ni dans **Diagnostics**.

## 4. Ce qui reste au PO

1. **Relire les textes de l'écran « Confidentialité »**, en français et en tounsi : ils sont dans le tableau de la PR.
2. **L'adresse de contact et la durée de conservation** (décision du PO, 2026-12-11) : `contact@chantia.tn` ; les données sont gardées 3 ans après la fin de l'utilisation de Chantia par l'entreprise, puis rendues anonymes, pas effacées. Ce n'est pas encore une règle écrite côté serveur : rien ne rend encore les données anonymes au bout de 3 ans. La conception est dans [`39`](39-conservation-et-suppression.md).
3. **La politique de confidentialité et la demande de suppression en ligne** (adresses validées par le PO, 2026-12-11), pages créées par le front dans `apps/site` :
   - fiche Play : politique `https://www.chantia.tn/confidentialite`, suppression du compte `https://www.chantia.tn/suppression-compte` ;
   - fiche Apple : politique `https://www.chantia.tn/confidentialite`.
   Les deux liens iront dans l'écran « Confidentialité » une fois les pages en ligne.
4. **La déclaration à l'INPDP**, pour la position (docs/31).
5. **Remplir les deux fiches** à partir des §2 et §3, avant la sortie du build.
6. **Les photos gardées avant le nettoyage des métadonnées** : aucune photo stockée avant le retrait des métadonnées (PO, 2026-12-11), rien à nettoyer. Le script `normalize-stored-images` n'a pas à être lancé.
7. **Au premier build, contrôler le binaire lui-même** :
   - sur l'APK, la liste des permissions (`aapt dump permissions`), qui doit être celle du §1 ;
   - sur l'`.ipa`, l'`Info.plist` : les deux textes du §1 (appareil photo, position), ni `NSPhotoLibraryUsageDescription` ni `NSFaceIDUsageDescription`, et dans `NSAppTransportSecurity`, `NSAllowsArbitraryLoads` absent ou à `false` (l'introspection l'affiche à vrai, mais cela ne vient que de son gabarit de développement).
