# Chantia — application mobile

L'application de terrain : le fil des chantiers, le pointage, les dépenses, sur le
téléphone. Expo (SDK 58) et Expo Router, en TypeScript.

## Ce qui parle à l'API

| Branché sur l'API | Encore en aperçu (`src/preview/`, dit en haut de l'écran) |
|---|---|
| Connexion, démonstration, bascule d'entreprise | Fil, publication, commentaires |
| Invitation (`chantia://invitation#<jeton>`) | Notifications |
| Pointage du jour, en ligne et hors réseau | Dépense (en cours) |
| Chantiers : liste et fiche, coûts en ligne seulement | Fiche ouvrier (en cours) |
| Réception des livraisons, commandes sans prix | |
| Mon compte : profil, langue, mot de passe | |
| Mes appareils | |

Quand un écran passe à l'API, il quitte `src/preview/` ; le jour où ce dossier
est vide, il est supprimé et le compilateur liste ce qui s'en servait encore.

## Lancer

```bash
pnpm install                       # à la racine du dépôt
pnpm --filter @chantia/shared build
pnpm --filter @chantia/mobile start
```

L'adresse de l'API vient de `EXPO_PUBLIC_API_URL` (voir `.env.example`). Pour
tester sur l'environnement dev, dans `apps/mobile/.env.local` :

```bash
EXPO_PUBLIC_API_URL=https://chantia-api.onrender.com
```

Les APK de `eas.json` pointent déjà vers cette adresse. Hors développement,
une adresse en `http://` arrête l'application au démarrage.

Pour essayer d'un coup les écrans encore fermés (HSE, engins, fil d'activité,
congés, liens du planning) contre l'API de dev, ajouter dans `.env.local` :

```bash
EXPO_PUBLIC_ALL_READY=1
```

Cela ne vaut qu'en développement avec Expo : un build EAS l'ignore, et
`eas.json` ne le pose jamais (un test le vérifie). La position au pointage
reste fermée, en attendant l'avis juridique (docs/31).

- Ne **jamais** poser `EXPO_PUBLIC_ALL_READY` dans les variables du projet
  expo.dev : elles partent dans les builds.
- Ne **jamais** l'exporter dans le shell où tournent les tests : jest tourne
  avec `__DEV__` vrai. `jest.setup.js` l'efface, mais on ne compte pas dessus.

Puis scanner le QR code avec **Expo Go** (Android ou iOS). Sous WSL2, lancer
`npx expo start --tunnel` : le téléphone ne voit pas l'adresse réseau de WSL. `w`
ouvre la version web dans le navigateur, pratique pour un coup d'œil.

## Installer un APK (Android)

```bash
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile preview
```

EAS construit l'application dans le cloud et renvoie un lien vers l'APK, à
ouvrir sur le téléphone. Les profils sont dans `eas.json`.

Le profil `production` n'a **pas** d'adresse d'API, et c'est voulu : elle n'est
pas décidée. Une application construite avec ce profil s'arrête au démarrage,
plutôt que de parler au mauvais serveur.

Le lien d'invitation `chantia://invitation#<jeton>` n'ouvre l'application que
dans un APK : Expo Go ne connaît pas le schéma `chantia://`.

## Organisation

```
src/
  app/        les routes (Expo Router) : (tabs)/ pour les cinq onglets, compose.tsx pour la feuille « + »,
              publish, expense, notifications, posts/[id], team/[id], worksites/[id]
  features/   un dossier par domaine : model/ (pur, testé) et ui/ (les écrans)
  shared/     theme/ (les jetons de couleur du web), ui/ (les composants de base), lib/
  preview/    les données d'exemple des écrans pas encore branchés
```

## Vérifier

```bash
pnpm --filter @chantia/mobile lint
pnpm --filter @chantia/mobile typecheck
pnpm --filter @chantia/mobile test     # jest-expo : les modèles, et les écrans rendus pour de vrai
```

Les tests d'écran utilisent `@testing-library/react-native` (v14 : `render` et
`fireEvent` sont asynchrones, toujours `await`). La navigation et l'appareil photo
sont remplacés dans `jest.setup.js` ; un test décide ce que « l'appareil photo »
renvoie via `src/test/mocks.ts`.

## Pourquoi pas NativeWind

`docs/03` prévoyait NativeWind. Sa version stable (4.2.7) n'est documentée que
jusqu'à Expo SDK 57 ; l'application démarre sur le SDK 58. Les styles sont donc
écrits avec `StyleSheet` et les jetons de `src/shared/theme/tokens.ts`, copiés de
`apps/web/src/app/globals.css`. À revoir quand NativeWind annoncera le SDK 58.
