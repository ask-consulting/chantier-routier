# Envois en attente (mobile) : note de conception

> Statut : **proposition**, à relire par le tech lead et le front avant le code (7 décembre 2026). Les deux questions de la première version sont tranchées par le tech lead (§6). Suite de la #323 (moteur commun `useWriteQueue`) et de la #330 (minuteur plafonné).
>
> Sur le terrain, c'est l'endroit où l'on comprend pourquoi rien ne part : ce qui attend le réseau, ce qui sera réessayé et quand, ce qui a été refusé et pourquoi.

## 1. L'écran

**Route `app/pending.tsx`**, titre « Envois en attente ».

**Comment on y arrive.** Le compteur `usePendingWrites()` sert aujourd'hui seulement aux confirmations avant de quitter un compte. Il devient visible à deux endroits :
- dans le **menu**, une ligne « Envois en attente » avec le nombre ; elle n'apparaît que s'il y a au moins une ligne, refus compris ;
- ~~dans le bandeau hors réseau existant, un lien « Voir »~~ : **écart** (PR 2) — l'app n'a pas de bandeau hors réseau global ; la ligne du menu suffit tant qu'il n'y en a pas (tech lead, 7 décembre 2026).

**Une seule liste** pour les six files : pointage, quantités, dépenses, réceptions, journal, contrôles. Elle est triée par **date de saisie** (`queuedAt`, que les six files gardent, la tape de pointage comprise : la dernière tape d'un même ouvrier et d'un même jour), la plus ancienne en haut. Le compteur ne compte que ce qui attend un envoi, alors que l'écran montre aussi les refus. Une ligne refusée reste visible jusqu'à ce que la personne l'abandonne ou la reprenne.

**Chaque ligne affiche :**
- **ce que c'est**, avec un libellé de file (« Pointage », « Quantité », « Dépense », « Réception », « Note du journal », « Contrôle ») et un détail **sans argent** :

| File | Détail affiché |
| --- | --- |
| Pointage | le nom de l'ouvrier, présent ou absent, le jour |
| Quantités | la tâche, la quantité et l'unité, le jour |
| Dépenses | la nature (« Carburant »), son libellé s'il y en a un, le jour. **Pas le montant.** |
| Réceptions | la commande et le fournisseur, le nombre de lignes |
| Journal | la sorte de note, le jour, le nombre de photos |
| Contrôles | la tâche, le résultat |

- **le chantier**, par son nom ;
- **l'état**, toujours écrit en toutes lettres, jamais par la couleur seule :
  - « En attente du réseau » : toute ligne ni refusée ni bloquée par une photo perdue, **dès que le réseau manque**, même si elle a déjà été tentée. Hors réseau, rien ne partira à l'heure dite ;
  - « Nouvel essai à 14:32 » (`nextTryAt`, à l'heure du chantier), seulement quand le réseau est là ;
  - « Refus : » suivi de la raison déjà traduite dans la file (`refused`) ;
  - « Photo perdue ».

  Les états ont une forme **neutre**, sans accord : les six sortes de saisie n'ont pas le même genre (« Pointage » et « Contrôle » sont masculins, « Dépense » féminin). Le libellé de la file est déjà en tête de ligne.
- **les actions** possibles :
  - **« Réessayer maintenant »**, seulement si la ligne attend un nouvel essai (ni refusée, ni bloquée par une photo perdue), que le réseau est là et qu'aucun envoi de la même file n'est en cours. Hors réseau, le bouton n'est pas affiché, même grisé : « En attente du réseau » suffit. Un deuxième appui ne lance pas un deuxième `flush` en parallèle (`flushing` du moteur, testé). Elle ramène `nextTryAt` à maintenant, sans toucher à `attempts`, puis lance `flush`. Le corps et la clé restent les mêmes : c'est un renvoi idempotent.
  - **« Abandonner »**, toujours après une confirmation (« Abandonner cette dépense ? Elle ne sera pas enregistrée. »). Elle appelle le `discard` de la file, qui supprime aussi les photos.
  - Pour une **photo perdue** ou une **clé reprise** (« Recommencer »), l'écran ne refait pas le travail : un lien « Ouvrir » mène à l'écran de la fonction, où ces gestes existent déjà.

## 2. Comment chaque file expose ses lignes

Un petit registre est ajouté dans `shared/offline/pending-rows.ts`. On ne fait **pas** de nouvelle lecture du stockage : chaque provider publie ses lignes à partir de son état en mémoire.

```ts
type PendingState = { kind: 'waiting' } | { kind: 'later'; at: number } | { kind: 'refused'; reason: string } | { kind: 'photoLost' };
interface PendingRow {
  source: 'attendance' | 'quantities' | 'expenses' | 'deliveries' | 'journal' | 'controls';
  key: string; // stable inside its queue
  queuedAt: number;
  worksiteId: string;
  what: string;   // i18n key of the kind of write
  detail: { key: string; values: Record<string, string | number> }; // never an amount
  state: PendingState;
  retryNow?(): void;
  discard?(): void;
  openHref?: string;
}
```

- **Le moteur commun** (`useWriteQueue`) gagne :
  - `retryNow(key)` ;
  - une option `describe(item) => Omit<PendingRow, 'state' | 'retryNow' | 'discard' | 'source' | 'queuedAt'>`. Le moteur en déduit l'**état**, à partir de `refused`, de `attempts > 0 && nextTryAt > now` et du blocage par photo, puis publie les lignes dans le registre sous sa `source`. Les cinq files du moteur n'écrivent donc que leur `describe`.
- **Le pointage** reste à part. Une tape n'a pas de clé : sa clé de ligne est `worksiteId/date/workerId`, comme `sameTap`. Il publie lui-même ses lignes :
  - le nom de l'ouvrier vient du jour gardé (`readDay`) ; à défaut, la ligne dit « un ouvrier » ;
  - **« Abandonner »** n'est proposé que pour une tape refusée. Une tape en attente se corrige en pointant à nouveau, sur l'écran du pointage.
- **Le nom du chantier** :
  - il vient de la liste gardée pour le pointage (`readWorksites`) ou de `worksiteName` quand la file le garde (dépenses) ;
  - à défaut, la ligne affiche « Chantier » sans le nom, jamais l'id.
- **Le registre est par compte** : un `Map` en mémoire, vidé par `stopWrites` comme le compteur, et dont une ligne sort dès qu'elle est envoyée ou abandonnée. Il ne contient jamais une ligne d'une file d'un autre compte : c'est testé par un changement de compte avec des lignes dans deux files. Rien de plus n'est écrit sur le téléphone.

## 3. Ce que l'écran ne montre pas

- **Aucun montant** : ni le montant d'une dépense, ni une avance, ni un tarif, ni un prix. La saisie gardée contient le montant, mais cet écran rassemble tout en un seul endroit, à un tap du menu : il reste sans argent. Le montant reste lisible sur l'écran des dépenses, à qui l'a saisi.
- **Pas le texte des notes du journal**, seulement leur sorte et le nombre de photos : une note peut nommer quelqu'un.
- **Pas d'id technique** (clé, `clientId`, id d'ouvrier ou de fichier), ni de code d'erreur brut : seulement la raison traduite.

## 4. Accessibilité, arabe et RTL

- **Une ligne = un bloc de texte lu d'un seul trait**, avec un `accessibilityLabel` composé (« Dépense, Carburant, RN7 nord, refus : … »). Ce bloc est le **frère** des boutons, jamais leur parent : un conteneur `accessible` regroupe ses enfants en un seul élément, et sur iOS ses boutons deviennent inatteignables. Un test retrouve chaque bouton par son nom à l'intérieur d'une ligne.
- Les boutons ont chacun un nom complet (« Abandonner la dépense Carburant du 7 décembre »). La date y passe par `formatDay`, dans la locale, jamais `2026-12-07`.
- **Le label lu n'a pas d'isolats bidi**, qui sont parfois prononcés. Ils restent dans le texte affiché.
- **Le résultat de « Réessayer maintenant »** est annoncé (`AccessibilityInfo.announceForAccessibility`) : « Envoi fait » ou le nouvel état. Le texte d'état porte aussi `accessibilityLiveRegion="polite"` (Android), pour dire un changement qui arrive après l'annonce.
- **La confirmation** d'abandon s'affiche **dans la ligne** (`accessibilityRole="alert"`), comme `UnsentConfirm`, et non dans une fenêtre à part : **écart** de la PR 2, accepté par le tech lead (7 décembre 2026). Elle est annoncée (`announceForAccessibility`) et le focus du lecteur d'écran y va (`sendAccessibilityEvent(…, 'focus')`). Le bouton qui détruit est nommé, jamais « OK ».
- **Les noms** (ouvrier, chantier, tâche, fournisseur) sont entourés d'isolats bidi (U+2068 … U+2069), pour qu'un nom latin dans une phrase arabe ne déplace pas la ponctuation.
- **La mise en page** utilise start/end, jamais left/right. Le chevron d'« Ouvrir » est retourné en RTL.
- **L'heure** passe par `siteTime`, dans la locale.
- **Les pluriels arabes** du compteur ont leurs six formes.

## 5. Découpage et tests

1. **PR 1, moteur et registre**, environ 150 lignes :
   - `retryNow`, `describe`, publication dans le registre ;
   - tests sur le moteur, chacun avec son contrôle négatif : l'état déduit ; `retryNow` renvoie sous la même clé ; aucun `retryNow` sur un refus ; le registre est vidé en quittant le compte.
2. **PR 2, écran et accès**, environ 250 lignes :
   - l'écran ; les `describe` des cinq files ; la ligne du menu ;
   - tests d'écran : tri, états, « Réessayer » puis envoi, abandon confirmé, **aucun montant affiché** (vérifié sur le texte de l'écran), fr et ar.
3. **PR 3, le pointage** : ses lignes, et l'abandon d'une tape refusée.

## 6. Décisions

- **Pas de montant** sur une dépense en attente (tech lead, 7 décembre 2026). La nature, le libellé, le chantier et le jour suffisent à la reconnaître.
- **Le lien « Voir » dans le bandeau hors réseau** : prévu dès la PR 2, puis abandonné faute de bandeau global (voir §1) ; la ligne du menu en tient lieu.
- **Les remarques de la relecture du front** (états neutres, hors réseau d'abord, bloc lu frère des boutons, label sans isolats, région vivante, date du bouton d'abandon, chevron en RTL, date de tri du pointage) sont reprises ci-dessus.
