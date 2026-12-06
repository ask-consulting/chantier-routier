# Suivi des erreurs (note de conception)

> Statut : **proposition**, à valider par le tech lead et l'expert sécurité avant le code. L'API d'abord ; le web et le mobile suivront, chacun dans sa couche, avec les mêmes règles.

## But

Pendant l'essai sur un vrai chantier, savoir qu'une erreur inattendue s'est produite sans attendre qu'on nous la rapporte : quelle route, quelle version, combien de fois. Ce suivi ne sert ni à l'analytique ni à la mesure des performances.

## Outil

- **Sentry**, offre gratuite (5 000 erreurs par mois), **région UE** (`de.sentry.io`) : les données restent en Europe.
- **SDK** `@sentry/nestjs`. Il parle aussi à **GlitchTip** (libre, hébergeable), qui reste la solution de repli si l'offre gratuite ne suffit plus ou si l'on veut tout garder chez nous. Changer d'outil revient à changer de DSN, sans toucher au code.
- Le compte appartient au PO ; l'équipe y est invitée.

## Configuration

| Variable | Rôle |
|---|---|
| `SENTRY_DSN` | Absente ou vide : **rien n'est initialisé, rien ne part**. C'est le cas en local, en CI et dans les tests. |
| `SENTRY_ENVIRONMENT` | `dev`, `production`… (sinon `NODE_ENV`). |
| release | **Le SHA du commit** : `RENDER_GIT_COMMIT`, fourni par Render à l'exécution, sinon `GIT_SHA` passé au build Docker. |

L'initialisation se fait dans `src/instrument.ts`, importé en tout premier par `main.ts`, comme le SDK le demande. Pas de traces de performance (`tracesSampleRate: 0`) ; toutes les erreurs sont envoyées.

## Ce qui part

- **Seulement l'inattendu** : une exception qui finit en 500 (filtre global), une erreur non rattrapée, et les échecs des tâches de fond qui journalisent aujourd'hui en `ERROR` (purge quotidienne, notifications).
- **Jamais une erreur du domaine** (`DomainException` : 400, 401, 403, 404, 409, 429) : ce sont des réponses normales, pas des pannes.
- Pour chaque événement :
  - le type d'exception, le message nettoyé (voir plus bas) et la pile d'appels, sans variables locales (`includeLocalVariables: false`) ;
  - **la route sous sa forme modèle** (`POST /worksites/:worksiteId/expenses`), jamais l'URL réelle ;
  - la méthode, le code de réponse, la release et l'environnement.

## Ce qui ne part jamais : `beforeSend`, et des réglages en amont

Un nettoyage en profondeur, plutôt qu'une liste de champs interdits : on ne garde que ce qui est autorisé.

- **Requête** :
  - corps (`request.data`), cookies et query string retirés ;
  - en-têtes réduits à une liste autorisée (`content-type`, `user-agent`, `accept-language`) : `Authorization`, `Cookie`, `x-chantia-bff`, `x-chantia-client-ip`, `x-forwarded-for` ne partent donc jamais ;
  - l'URL est remplacée par la route modèle.
- **Personne** : `sendDefaultPii: false`. Pas d'utilisateur, d'adresse IP, d'e-mail ou de nom. Pas d'identifiant d'entreprise non plus pour commencer : on l'ajoutera, sous forme d'empreinte, seulement si le diagnostic l'exige.
- **Messages et valeurs des exceptions** :
  - les adresses e-mail deviennent `[email]` ;
  - toute suite de 3 chiffres ou plus devient `#`, ce qui couvre montants, téléphones, matricules et dates ;
  - les jetons (suite de 20 caractères ou plus en base64 ou hexadécimal) deviennent `[jeton]` ;
  - le texte est coupé à 500 caractères.

  Les erreurs Prisma de validation recopient les arguments de la requête dans leur message. Pour elles, on ne garde que le code Prisma et le modèle.
- **Fil d'Ariane** désactivé (`maxBreadcrumbs: 0`) : les journaux et les requêtes sortantes qu'il recueillerait peuvent porter des données.
- **Contexte** : `extra`, `contexts` et `tags` sont réduits aux clés posées par nous.

Le nettoyage est une **fonction pure dans `packages/shared`** (`scrubErrorEvent`). Elle travaille sur un objet simple, sans dépendre du SDK. L'API, le web et le mobile appliquent ainsi exactement la même règle, et les tests la vérifient une seule fois, dans shared.

## Tests prévus

- **shared** :
  - un événement avec un corps, des cookies, `Authorization`, `x-chantia-bff`, une query string, un e-mail, un montant, un téléphone et un jeton en ressort sans aucune de ces valeurs ;
  - les clés inconnues sont retirées ;
  - une erreur Prisma est réduite à son code.
- **API** :
  - sans DSN, `Sentry.init` n'est pas appelé ;
  - une 500 est rapportée, une `DomainException` ne l'est pas ;
  - l'événement porte la route modèle et la release ;
  - le transport est simulé, rien ne sort pendant les tests.
- **Contrôles négatifs** : chaque règle de nettoyage est retirée tour à tour, et un test doit tomber.

## À poser par le PO

- Render, service API : `SENTRY_DSN` et `SENTRY_ENVIRONMENT`.
- Plus tard, pour le web et le mobile, un DSN par projet Sentry. Pour le mobile, les cartes de code source seront envoyées par EAS au build.

## Hors de cette étape

Les traces de performance, le replay de session et le profilage : ils coûtent du quota et risquent de capter des données.
