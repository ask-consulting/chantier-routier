# Chantia — application mobile

L'application de terrain : le fil des chantiers, le pointage, les dépenses, sur le
téléphone. Expo (SDK 58) et Expo Router, en TypeScript.

**Pas encore d'API.** Chaque écran lit `src/demo/` et le dit en haut de l'écran.
Le jour où l'API est branchée, ce dossier est supprimé et le compilateur liste
les écrans qui s'en servaient encore.

## Lancer

```bash
pnpm install                       # à la racine du dépôt
pnpm --filter @chantia/shared build
pnpm --filter @chantia/mobile start
```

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

## Organisation

```
src/
  app/        les routes (Expo Router) : (tabs)/ pour les cinq onglets, compose.tsx pour la feuille « + »,
              publish, expense, notifications, posts/[id], team/[id], worksites/[id]
  features/   un dossier par domaine : model/ (pur, testé) et ui/ (les écrans)
  shared/     theme/ (les jetons de couleur du web), ui/ (les composants de base), lib/
  demo/       les données d'exemple, en attendant l'API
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
