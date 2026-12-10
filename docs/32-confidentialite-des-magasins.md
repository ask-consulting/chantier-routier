# 32 — Confidentialité : l'écran de l'app et les fiches des magasins

Ce document est un **brouillon pour le PO**. Il prépare ce qu'il devra remplir dans la Play Console (« Sécurité des données ») et dans App Store Connect (« App Privacy ») **avant la sortie du prochain build**. Il se fonde sur le manifeste réel du binaire, tel que `npx expo config --type introspect` le donne après la #562. Il ne nomme que les prestataires déjà présents dans docs/ : Render (l'API), Supabase (la base de données et les fichiers), Sentry (les erreurs de l'API) et Brevo (les e-mails).

Dans l'app, l'écran « Confidentialité » de « Mon compte » dit la même chose en mots simples, en français et en tounsi. **Ses textes attendent la relecture du PO.**

## 1. Ce que le binaire déclare

**Android** (manifeste fusionné) :

| Permission | Pourquoi |
|---|---|
| `INTERNET` | Pour parler à l'API |
| `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION` | La position, une seule fois, à la validation du pointage (docs/31), au premier plan seulement |
| `WRITE_EXTERNAL_STORAGE`, jusqu'à Android 12 (`maxSdkVersion` 32) | Exigée par `expo-image-picker` pour l'appareil photo sous Android 10 (#562) |
| `VIBRATE` | Ajoutée par une bibliothèque, sans donnée |

**Retirées du manifeste** (`tools:node="remove"`) : `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE_LOCATION`, `READ_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW` et `RECORD_AUDIO`. L'appareil photo passe par l'application Appareil photo du système : la permission `CAMERA` n'est pas déclarée. `allowBackup` vaut `false`.

**iOS** (`Info.plist`), avec ses textes en français et en tounsi (`locales/`) :
- `NSCameraUsageDescription` ;
- `NSPhotoLibraryUsageDescription` ;
- `NSLocationWhenInUseUsageDescription`.

Ni l'arrière-plan, ni le mouvement, ni la précision complète, ni le micro ne sont déclarés. **Face ID est retiré dans cette PR** : `expo-secure-store` le déclarait par défaut, avec un texte en anglais, alors que l'app ne s'en sert pas.

**Aucun SDK** de publicité, de mesure d'audience ou de suivi d'erreurs n'est dans l'app : Sentry ne suit que l'API (docs/18). Il n'y a pas d'identifiant publicitaire.

## 2. Play Console — « Sécurité des données » (brouillon)

- **L'app collecte-t-elle ou partage-t-elle des données ?** Oui, elle en collecte.
- **Partage** : aucun. Render, Supabase, Sentry et Brevo traitent les données pour le compte de Chantia : ce sont des prestataires, ce qui, au sens de Google, n'est pas un partage.
- **Chiffrées en transit** : oui (HTTPS).
- **Suppression** : on la demande par e-mail à `contact@chantia.tn`. **À trancher par le PO** : Google exige un lien web de demande de suppression pour une app qui a des comptes. Il faut une page, par exemple sur www.chantia.tn.

| Catégorie Google | Type | Collecté | Obligatoire | Finalité | Remarque |
|---|---|---|---|---|---|
| Position | Position approximative, position précise | Oui | Non (un refus ne bloque rien) | Fonctionnement de l'app | Lue une fois au pointage. La position brute n'est jamais gardée, seulement l'indicateur et la distance arrondie (docs/31 §4.3). **Ne pas la déclarer « traitée de façon éphémère »** : un résultat calculé à partir d'elle est gardé |
| Informations personnelles | Nom, adresse e-mail | Oui | Oui | Fonctionnement de l'app, gestion du compte | Le compte est créé par l'entreprise, sur invitation |
| Photos et vidéos | Photos | Oui | Non | Fonctionnement de l'app | Seulement celles que la personne ajoute, réduites avant l'envoi |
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
2. **Confirmer l'adresse de contact** (`contact@chantia.tn`) et **la durée de conservation**. Le texte provisoire dit « tant que votre entreprise utilise Chantia ». Ce n'est pas encore une règle écrite côté serveur.
3. **Publier une politique de confidentialité en ligne** et **une page de demande de suppression** : les deux magasins demandent une URL.
4. **La déclaration à l'INPDP**, pour la position (docs/31).
5. **Remplir les deux fiches** à partir des §2 et §3, avant la sortie du build.
