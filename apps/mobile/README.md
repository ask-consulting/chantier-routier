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

Puis scanner le QR code avec **Expo Go** (Android ou iOS). `w` ouvre la version
web dans le navigateur, pratique pour un coup d'œil.

## Organisation

```
src/
  app/        les routes (Expo Router) : (tabs)/ pour les cinq onglets, compose.tsx pour la feuille « + »
  features/   un dossier par domaine : model/ (pur, testé) et ui/ (les écrans)
  shared/     theme/ (les jetons de couleur du web), ui/ (les composants de base), lib/
  demo/       les données d'exemple, en attendant l'API
```

## Vérifier

```bash
pnpm --filter @chantia/mobile lint
pnpm --filter @chantia/mobile typecheck
pnpm --filter @chantia/mobile test     # Vitest, sur les modèles et le formatage
```

Les écrans ne sont pas encore testés : il faut un moteur de rendu natif
(`jest-expo`). C'est la première chose qui fera monter le cliquet de couverture.

## Pourquoi pas NativeWind

`docs/03` prévoyait NativeWind. Sa version stable (4.2.7) n'est documentée que
jusqu'à Expo SDK 57 ; l'application démarre sur le SDK 58. Les styles sont donc
écrits avec `StyleSheet` et les jetons de `src/shared/theme/tokens.ts`, copiés de
`apps/web/src/app/globals.css`. À revoir quand NativeWind annoncera le SDK 58.
