# Suivi des erreurs (note de conception)

> Statut : **conception validée par l'expert sécurité**, avec ses 9 changements intégrés ci-dessous. Pour le MVP, l'API seulement ; le web et le mobile viendront après l'essai sur le chantier, chacun dans sa couche et avec les mêmes règles.

## But

Pendant l'essai sur un vrai chantier, savoir qu'une erreur inattendue s'est produite sans attendre qu'on nous la rapporte : quelle route, quelle version, combien de fois. Ce suivi ne sert ni à l'analytique ni à la mesure des performances.

## Outil

- **Sentry**, offre gratuite (5 000 erreurs par mois), **région UE**, via le SDK `@sentry/nestjs`. GlitchTip (libre, compatible avec le même SDK) reste la solution de repli : on change de DSN, pas de code.
- **Un projet et un DSN par couche** : API, web, mobile. Le DSN de l'API vit **côté serveur seulement**. Plus tard, le web enverra ses événements par une route Next, via l'option `tunnel`, pour qu'aucun DSN n'apparaisse dans le navigateur.

## Configuration

| Variable | Rôle |
|---|---|
| `SENTRY_DSN` | Absente ou vide : **rien n'est initialisé, rien ne part**. C'est le cas en local, en CI et dans les tests. |
| `SENTRY_ENVIRONMENT` | `dev`, `production`… (sinon `NODE_ENV`). |
| release | **Le SHA du commit** : `RENDER_GIT_COMMIT`, fourni par Render à l'exécution, sinon `GIT_SHA` passé au build Docker. |

L'initialisation se fait dans `src/instrument.ts`, importé en tout premier par `main.ts`.

- **Pas de `tracesSampleRate`.** Même à 0, il monterait l'instrumentation des performances.
- **Pas de fil d'Ariane** : `maxBreadcrumbs: 0` et `beforeBreadcrumb: () => null`.
- **Rien collecté à la source** : la version 11 du SDK remplace `sendDefaultPii` par `dataCollection`, qui collecte tout par défaut. On y coupe tout (utilisateur, cookies, corps, query string, variables locales, lignes de code, données des requêtes SQL), et seuls `content-type`, `user-agent` et `accept-language` restent dans les en-têtes. `includeLocalVariables: false` en plus.
- Plus tard, pour le mobile : `attachScreenshot: false`, `attachViewHierarchy: false`, et `device.name` retiré.

## Ce qui part

- **Seulement une réponse ≥ 500, ou une erreur qui n'est pas HTTP** : erreur non rattrapée, ou échec d'une tâche de fond qui journalise aujourd'hui en `ERROR` (purge quotidienne, notifications).
- **Jamais une réponse 4xx**, d'où qu'elle vienne : `DomainException`, `ValidationPipe` (400), Throttler (429), 404 de Fastify, toute `HttpException` de statut inférieur à 500.
- Pour chaque événement :
  - le type d'exception, le message nettoyé et la pile d'appels ;
  - **la route sous sa forme modèle** (`POST /worksites/:worksiteId/expenses`), jamais l'URL réelle ;
  - la méthode, le code de réponse, la release et l'environnement.

## Le nettoyage : `scrubErrorEvent`, dans `packages/shared`

C'est une fonction pure, sans dépendre du SDK, appelée par `beforeSend`. L'API, le web et le mobile appliquent ainsi exactement la même règle, testée une seule fois dans shared.

**Elle part d'une liste blanche de la structure de l'événement.** Elle reconstruit un événement neuf et n'y recopie que les champs autorisés : `event_id`, `timestamp`, `level`, `platform`, `release`, `environment`, `transaction`, `exception`, `message`, `logentry`, `request.method`, `tags` posés par nous, `contexts.runtime` et `contexts.os`. Tout le reste est perdu, y compris un champ qu'une future version du SDK ajouterait.

- **Requête** :
  - pas de corps, de cookies, de query string ni d'en-têtes, sauf `content-type`, `user-agent` et `accept-language` ;
  - `request.url` est remplacée par la route modèle, **fragment compris**. Côté navigateur, le jeton d'invitation est dans le `#`, et la règle de shared le retire aussi.
- **Personne** : pas d'utilisateur, d'adresse IP, d'e-mail ni de nom. Pas d'identifiant d'entreprise pour commencer ; on l'ajoutera sous forme d'empreinte, seulement si le diagnostic l'exige.
- **Textes nettoyés** : `exception.values[*].value` (causes chaînées comprises), `message`, `logentry.message`, `logentry.params` et `transaction`. Les masques, dans cet ordre :
  - toute URL → `[url]` ;
  - adresse e-mail → `[email]` ;
  - UUID → `[id]` ;
  - jeton (suite de 20 caractères ou plus en base64 ou hexadécimal) → `[jeton]` ;
  - téléphone, c'est-à-dire toute suite de 6 chiffres ou plus, même séparés par espace, point, tiret ou précédés de `+` → `[tel]`. Les chiffres de toute écriture comptent (`\p{Nd}`), arabes orientaux compris : « ٩٨ ١٢ ٣٤ ٥٦ » ;
  - toute autre suite de 3 chiffres ou plus (montants, matricules, dates) → `#` ;
  - texte coupé à 500 caractères.

  **Le texte est d'abord coupé à 2 000 caractères, avant les masques**, et chaque expression est linéaire (fenêtres bornées, aucune répétition non bornée reprise à chaque position). `beforeSend` tourne dans la boucle d'événements : un message de 200 000 caractères ne doit pas geler l'API. Un test fait passer 100 000 caractères, et des formes piégées, en moins de 50 ms ; le pire cas mesuré est 3,5 ms.
- **Erreurs Prisma**, toutes (`P2002`, `P2010`…) : on ne garde que leur code et leur modèle. Leurs messages reprennent le détail Postgres, par exemple « Key (name)=(Chantier X) ».

## Règle de code : un message d'erreur n'interpole jamais une donnée saisie

Le nettoyage est un filet, pas une excuse. Un message d'erreur ou de journal nomme l'opération et l'identifiant technique, jamais une valeur venue de l'utilisateur ou d'un tiers. À corriger à la source dans la même PR :

- `brevo-email.sender.ts:68` : le corps de la réponse de Brevo est recopié ; on ne garde que le statut ;
- `blob-stores.ts:81` : la clé, qui contient le nom du fichier ; on ne garde que l'opération ;
- `demo-refresher.service.ts:70` : `String(error)` ; on garde le nom de l'erreur et son code.

## Données personnelles

- Sentry agit en **sous-traitant**. Ses données sont stockées dans la région UE (Francfort), mais la société est américaine.
- Conservation : **30 jours** sur l'offre gratuite.
- Le **DPA** (accord de traitement des données) est à accepter dans les réglages de l'organisation Sentry.
- Pour la loi tunisienne 2004-63, se reporter à la question d'ensemble des hébergeurs (Render, Supabase, Vercel, Brevo, Sentry), que le tech lead porte au PO.
- Le nettoyage ci-dessus fait qu'en principe aucune donnée personnelle ne part. Les réglages côté Sentry (plus bas) en sont la seconde barrière.

## Tests prévus

- **shared, `scrubErrorEvent`** :
  - un événement avec un corps, des cookies, `Authorization`, `x-chantia-bff`, une query string, un e-mail, un montant, un UUID, « 98 12 34 56 », une URL signée et un jeton en ressort sans aucune de ces valeurs, y compris dans une cause chaînée ;
  - une URL avec `?x=` et `#token` est réduite à la route modèle ;
  - une clé inconnue, à n'importe quel niveau, est perdue ;
  - une erreur P2002 ou P2010 contenant « Chantier X » est réduite à son code et à son modèle ;
  - le fil d'Ariane est vide.
- **API** :
  - sans DSN, `Sentry.init` n'est pas appelé ;
  - une 500 part ;
  - un 400 de validation, un 429 et une `DomainException` ne partent pas ;
  - l'événement porte la route modèle et la release ;
  - le transport est simulé, rien ne sort pendant les tests.
- **Contrôles négatifs** : chaque règle de nettoyage et chaque filtre est retiré tour à tour, et un test doit tomber.

## À faire par le PO

- **Render**, service API : `SENTRY_DSN` et `SENTRY_ENVIRONMENT`.
- **Sentry**, organisation et projet API :
  - accepter le DPA ;
  - activer **Spike Protection** ;
  - poser une **limite d'événements par clé** (par exemple 100 par heure) ;
  - activer le **Data Scrubber** et l'option « Use Default Scrubbers » ;
  - activer **Prevent Storing of IP Addresses** ;
  - inviter l'équipe, avec des droits de lecture.
- **Plus tard** : un projet et un DSN pour le web (via le tunnel) et un pour le mobile, dont les cartes de code source seront envoyées par EAS au build.

## Hors de cette étape

Les traces de performance, le replay de session et le profilage : ils coûtent du quota et risquent de capter des données.
