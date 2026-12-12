# Lire un DAO avec l'IA : le socle `dao_imports` (note de conception, avant le code)

Étape 6 de [`28`](28-chantier-depuis-un-dao.md), l'**API C**. C'est le socle LIA de [`05`](05-roadmap.md), avec la lecture du DAO pour première fonction. Note validée par le tech lead le 2026-12-08, avec les conditions de la section « Conditions du tech lead ».

**Provisoire** : toute décision marquée ainsi est prise sans le PO, pour avancer ; elle se revoit après.

## Ce qui existe déjà, et qu'on reprend

- **Les fichiers** (`files`) : stockage isolé par entreprise, type vérifié par le contenu (`sniffFileType` reconnaît `%PDF-` et le zip d'un `.xlsx`), URL signée pour la lecture.
  - **Mais `files.worksite_id` est obligatoire** : un fichier appartient toujours à un chantier. Un DAO déposé n'en a pas encore (voir « Les fichiers du brouillon »).
- **L'import Excel du bordereau** (B1 à B3) : lecteur de feuilles, aperçu, chapitres, lignes à 0, alertes, totaux. Il lit l'Excel d'un DAO **sans IA**, et il **contrôle** ce que l'IA propose : les mêmes règles s'appliquent aux deux.
- **La fiche du marché** (#470, #478, #483) : les faits, les montants et leurs sources `{ fileId, page }`.
- **L'activation par entreprise** : `assistant_consents` et `organization.assistant.enabled` existent déjà (Paramètres › Entreprise). Sans consentement, aucun appel à l'IA ; le chemin Excel reste ouvert.
- **Les tâches planifiées** : `@nestjs/schedule` est déjà installé (purge quotidienne, démo).

## La table `dao_imports` (une seule migration)

Le brouillon d'initialisation : un par dépôt.

| Colonne | Rôle |
|---|---|
| `id`, `organization_id`, `created_by_id`, `created_at` | qui l'a déposé |
| `status` | `reading`, `ready`, `failed` (CHECK) |
| `failure` | motif d'un échec : une clé de `DAO_IMPORT_FAILURES` (`tooManyPages`, `unreadablePdf`, `encryptedPdf`, `unreadableXlsx`, `costCap`, `aiDisabled`, `providerError`, `invalidAnswer`), jamais un message du fournisseur |
| `attempts`, `lease_until` | la file de lecture (ci-dessous) |
| `lot` | le lot choisi, quand le DAO en a plusieurs |
| `proposal` | `jsonb` : ce qui a été lu, validé contre le schéma de shared, avec la source de chaque valeur |
| `prompt_version`, `models` | la version des consignes et les modèles qui ont lu, pour comparer les lectures |
| `cost_micro_usd`, `input_tokens`, `output_tokens` | le coût réel du brouillon |
| `worksite_id`, `validated_by_id`, `validated_at` | une fois validé : le chantier créé |

**`dao_import_files`** : les fichiers du brouillon (`dao_import_id`, `organization_id`, `storage_key`, `content_type`, `size`, `original_name`, `pages`). C'est la même boutique de blobs que `files`, avec des clés de la même forme : `<organizationId>/<daoImportId>/<id>`.

**`ai_usage_days`** : le coût par entreprise et par jour (`organization_id`, `day`, `cost_micro_usd`), avec une clé primaire sur les deux premiers champs, pour le plafond.

**Pas de nouvelle colonne d'activation** : on reprend `assistant_consents`.

### Qui voit un brouillon

Tant qu'il n'est rattaché à aucun chantier, un brouillon est visible par **son auteur** et par les personnes qui ont **`contract:manage` sur tous les chantiers** (provisoire, comme dans docs/28). Une fois validé, il suit les droits du chantier : `contract:read` dessus.

- **Déposer et valider** demandent `contract:manage` et `worksite:manage` sur tous les chantiers, puisque la validation crée un chantier (provisoire).
- **Supprimer** (`DELETE /dao-imports/:id`) demande le même droit que déposer, sur un brouillon qu'on voit. C'est définitif : les fichiers et la proposition corrigée partent ensemble.
  - Refusé (409) pendant la lecture, et une fois le brouillon validé : ses fichiers sont alors au chantier. Déjà supprimé : 404.
  - Le brouillon repasse d'abord à `uploading`, l'état que personne ne voit et que rien ne valide, puis ses fichiers sont effacés, puis sa ligne. Si un fichier ne part pas, la ligne reste et la purge de chaque nuit finit. Elle les passe tous, chaque nuit. Le journal technique dit quel compte a supprimé quel brouillon, par leurs identifiants seulement. Sa place n'est comptée libre qu'une fois la ligne partie.
  - Un envoi n'ouvre jamais un brouillon qui a déjà été lu : un brouillon en cours de suppression ne revient donc pas.
- Une permission propre à la fonction (`assistant:dao`), comme LIA le prévoit, est **proposée pour plus tard**, pour ne pas toucher au catalogue dans le socle.

## Les fichiers du brouillon

**Proposé** : une table à part, `dao_import_files`, plutôt que de rendre `files.worksite_id` facultatif.
- Le chantier obligatoire est un invariant que toutes les lectures de fichiers supposent : signature d'URL, contrôle des droits par chantier, purge. Le casser touche tous les modules.
- À la validation, chaque fichier **devient un `files`** du chantier créé, de type `dao_document`, **sans recopier le blob** : la même `storage_key` passe d'une table à l'autre, dans la transaction.
- Les sources de la fiche (`worksite_contract_sources.file_id`) pointent alors sur ces fichiers. La page est celle du PDF d'origine, jamais celle des pages envoyées (voir « Les pages utiles »).
- **Les fichiers d'origine d'un DAO ne sont pas proposés au téléchargement ; leur filtrage à l'envoi est une défense partielle.** On sert le texte extrait, la fiche et les exports. Les proposer un jour demandera une décision du PO.

**Fichiers rattachés, le point UNCLAIMED de la #470** :
- `dao_document` n'est pas un type purgé (`CLAIMED_FILE_KINDS`) : il appartient au chantier dès sa création.
- Par précaution, la condition `UNCLAIMED` de `file.repository.ts` est étendue à tous les types : **un fichier cité par une source de la fiche n'est jamais purgé**. Aujourd'hui, une source peut citer un fichier `report` envoyé à la main.
- Un brouillon jamais validé **sera** supprimé 30 jours après sa dernière modification, ses blobs avec lui (provisoire). **Cette purge n'est pas encore écrite** : aujourd'hui, seuls les envois coupés sont effacés chaque nuit, et un brouillon reste tant que personne ne le supprime. Elle sera livrée éteinte, en comptant seulement ce qu'elle effacerait, et ne s'allumera qu'avec l'accord du PO.

### Le dépôt

- `POST /dao-imports` en multipart : 1 à 5 PDF, et au plus 1 `.xlsx`.
- **Types vérifiés par le contenu** : `%PDF-` pour un PDF, le zip et l'extension `.xlsx` pour l'Excel, comme aujourd'hui. Le nom et le `Content-Type` envoyés ne comptent pas.
- **Tailles** :
  - **22 Mo au plus par PDF** : une fois en base64, il tient dans les 32 Mo d'une requête à l'API d'Anthropic.
  - **600 pages au plus par PDF**, la limite du fournisseur, comptées à l'extraction.
  - L'Excel garde les limites de `CONTRACT_IMPORT_LIMITS`.
  - Le brouillon pèse au plus 60 Mo.
  - Au-delà : refus au dépôt, 400 `daoImport.errors.tooLarge` (une erreur de dépôt, pas un motif d'échec), et la personne dépose les pièces une à une, comme le dit docs/28.
- **Lecture en flux** : les fichiers sont lus en flux vers le stockage, et jamais plus d'un fichier n'est en mémoire. L'instance Render gratuite a 512 Mo.
- **Réponse immédiate** : la route répond 201 avec le brouillon à l'état `reading`. L'écran 0 le relit toutes les 3 s tant que l'onglet est visible (provisoire).

## La file de lecture, sans service externe

- **La file est la table `dao_imports` elle-même**. Une boucle `@Interval` de 5 s, dans l'API, prend un brouillon à la fois :

  ```sql
  UPDATE dao_imports SET lease_until = now() + interval '10 minutes', attempts = attempts + 1
  WHERE id = (SELECT id FROM dao_imports
              WHERE status = 'reading' AND (lease_until IS NULL OR lease_until < now()) AND attempts < 3
              ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING id, organization_id;
  ```

- **Reprise après un redémarrage de Render**, qu'il s'agisse d'un déploiement ou d'un réveil après mise en veille : le bail expire et la boucle reprend le brouillon. Après 3 tentatives, le brouillon passe à `failed` avec le motif `providerError`. Un nouveau dépôt n'est jamais nécessaire : un bouton « Relire » remet le brouillon à `reading` avec `attempts = 0`.
- **Une lecture ne garde que ce qui porte son bail** : `claim` pose un `lease_id` aléatoire, et `finish` comme `release` l'exigent. Une lecture dont le bail a expiré, et que d'autres ont reprise, n'écrit rien. Une lecture dure au plus 8 min (provisoire, sous le bail de 10 min) : au-delà, l'instance passe à la suivante et le lecteur reçoit un signal d'arrêt.
- **Un tour par entreprise** : aucun brouillon d'une entreprise n'est pris pendant qu'un autre des siens est sous bail, et l'entreprise servie depuis le plus longtemps passe d'abord (`claimed_at`), puis le brouillon le plus ancien dans sa file (`queued_at`). « Relire » remet le brouillon au bout de la file, 3 fois au plus (409 `readAgainSpent`), au rythme des imports par compte et par entreprise (429). Deux instances ne prennent jamais deux brouillons d'une même entreprise en même temps : `claim` passe par `pg_try_advisory_xact_lock` sur l'entreprise. Un brouillon rendu parce que la porte de l'Excel était prise rend aussi son tour à l'entreprise. La lecture du stockage reçoit le signal d'arrêt.
- **Plusieurs instances** : `SKIP LOCKED` garantit qu'un brouillon n'est lu qu'une fois. Une seule lecture tourne à la fois par instance, pour la mémoire.
- **Mise en veille** : une instance gratuite s'endort au bout de 15 minutes sans requête. L'écran 0 ne relit pas un brouillon quand l'onglet est caché : il ne garde donc pas l'instance éveillée. Un brouillon laissé en cours reprend au réveil suivant.
- **Sans contexte de tenant** : la boucle tourne hors d'une requête. Elle ouvre le contexte de l'entreprise du brouillon (`TenantContext.run`) avant toute lecture ou écriture, comme la purge quotidienne. Un test le vérifie : aucune ligne d'une autre entreprise n'est lue.
- **Pas de Message Batches** (moitié prix, mais jusqu'à 24 h) : la personne attend devant l'écran 0. À reconsidérer pour une relecture de nuit.

## Le chemin le moins cher, d'abord sans IA

1. **Un Excel est fourni** : il est lu par le lecteur existant (B1 à B3), sans IA. Il fait foi pour le bordereau. L'IA ne lit alors que les pages du CCAP et du CCTP, pour la fiche du marché et pour les besoins plus tard.
2. **Un PDF avec du texte** : le texte est extrait **sur le serveur**, page par page (`unpdf` 3.0.0, licence MIT, l'enveloppe sans canvas de `pdfjs-dist` ; version épinglée). Les pages utiles sont repérées par mots clés, en français et en arabe :
   - **bordereau / détail estimatif** : « Bordereau des prix », « Détail estimatif », un en-tête N°/Désignation/Unité/Quantité, جدول الأثمان ;
   - **CCAP** : آجال التنفيذ, الضمان النهائي, الحجز بعنوان الضمان, غرامات التأخير, « délai d'exécution », « pénalités », « retenue de garantie » ;
   - **la page de garde et l'avis** : objet, numéro d'appel d'offres, lots.

   Un PDF réduit à ces pages est fabriqué avec `pdf-lib` 1.17.1 (licence MIT ; version épinglée), avec la table de correspondance entre page envoyée et page d'origine.
3. **Ces pages sont lues par Claude Sonnet 5.5** (`claude-sonnet-5-5`). Les totaux du bordereau lu sont recalculés par `contractTotals` (shared) et comparés aux totaux imprimés lus. **S'ils diffèrent**, seules les pages du bordereau sont relues par **Claude Opus 5.5** (`claude-opus-5-5`). Si l'écart demeure, il est gardé comme une alerte `totalMismatch`, pour que la personne tranche à l'écran 2.
4. **Un PDF scanné** (moins de 50 caractères extraits sur plus de 80 % des pages) est envoyé **entier**, dans les limites de 22 Mo et 600 pages.

**Ordre de grandeur**, à mesurer sur le jeu d'essai avant d'ouvrir à tous :
- **Tarifs** : Sonnet 5.5 coûte 2 $ par million de jetons en entrée et 10 $ en sortie ; Opus 5.5, 4 $ et 20 $.
- **Lecture courante** : un DAO avec du texte, une soixantaine de pages utiles et 300 articles, coûte environ 0,5 à 1 $.
- **Relecture par Opus** : environ 0,5 à 1 $ de plus.
- **DAO scanné** : un DAO de 200 pages coûte environ 1,5 à 3 $.

## L'appel à l'IA, derrière une interface

La clé API n'existe pas encore : le PO doit créer le compte sur console.anthropic.com. Tout passe donc par un port.

```ts
interface DaoReader {
  read(input: { pdf: Uint8Array; pageMap: number[]; part: 'all' | 'contract' | 'schedule' }, model: DaoModel): Promise<DaoReading>;
}
// DaoReading : la réponse brute validée par le schéma, et l'usage (jetons d'entrée, de sortie, lus dans le cache).
```

- **`AnthropicDaoReader`** : le SDK officiel `@anthropic-ai/sdk`, en flux (`messages.stream(...).finalMessage()`), avec `max_tokens: 64000` puisqu'un bordereau long produit beaucoup de sortie.
  - **Format de sortie** : `output_config.format` impose un schéma JSON tiré du contrat de shared. Une sortie qui ne s'y conforme pas, ou une fin `max_tokens`, donne `invalidAnswer`, sans nouvel essai automatique.
  - **Effort** : `output_config.effort: "medium"` pour commencer, à régler sur le jeu d'essai. La réflexion ne peut pas être coupée sur ces deux modèles.
  - **Aucun outil** n'est donné au modèle.
  - **Refus** : on vérifie `stop_reason` avant de lire la réponse. Un `refusal` donne `providerError`. Le repli côté serveur (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) est activé.
- **`FakeDaoReader`** pour les tests : il rend une lecture fabriquée, de la forme d'un DAO, ou une erreur choisie. **Aucun test n'appelle le fournisseur.**
- **Sans `ANTHROPIC_API_KEY`**, le module branche un `UnavailableDaoReader`. Un PDF passe alors à `failed` avec le motif `aiDisabled`, et le chemin Excel marche toujours.

### Les consignes, versionnées et en cache

- **Où** : `apps/api/src/app/dao/prompts/dao-reading.v1.md`, reprise de `var/dao/outils/contexte-dao.md`. On garde les règles de lecture et le vocabulaire français et arabe. **Le schéma JSON devient celui de shared**, en anglais comme le reste du contrat, et **les exemples sont fabriqués** : aucune donnée réelle, aucun nom de maître d'ouvrage, aucun montant d'un vrai DAO.
- **Version** : `DAO_PROMPT_VERSION = 1` est gardée sur chaque brouillon. Toute modification du texte crée un nouveau fichier, et un test vérifie que le fichier en usage correspond à sa version (empreinte).
- **Cache de prompt** : `cache_control` sur le bloc système. Le texte ne contient ni date ni identifiant, pour ne jamais invalider le cache.
  - **Limite** : le cache est propre à chaque modèle, et un prompt trop court n'est pas mis en cache, sans erreur. Les consignes font environ 1 500 jetons, ce qui est peut-être sous le minimum.
  - **Vérification** : `usage.cache_read_input_tokens` est relevé sur le jeu d'essai. Au volume du MVP, le gain est faible ; le cache comptera quand les consignes grandiront avec les exemples.
- **Le texte d'un DAO est une donnée, jamais une instruction** : les consignes le disent, la sortie est contrainte par le schéma, aucun outil n'est donné, et rien n'est écrit sans validation par une personne.

### La clé et le plafond de coût

- **La clé** : `ANTHROPIC_API_KEY` est une variable d'environnement **de Render uniquement**. Elle n'est jamais dans le dépôt, ni dans `.env.example` (seulement le nom de la variable, vide), ni dans un message de log. Les erreurs du SDK sont réduites à leur type avant d'être loguées.
- **Le plafond** : `AI_DAILY_COST_CAP_USD` par entreprise et par jour, 10 $ par défaut (provisoire). Avant chaque appel, dans une transaction avec le verrou `pg_advisory_xact_lock('ai:' || organization_id)` :
  1. on estime le coût maximal : les jetons d'entrée comptés par `messages.countTokens`, plus `max_tokens` au tarif de sortie ;
  2. si le coût du jour plus cette estimation dépasse le plafond, on n'appelle pas : `failed`, avec le motif `costCap` ;
  3. sinon, on réserve l'estimation dans `ai_usage_days`, puis on la remplace par le coût réel tiré de `usage` après l'appel.
- **Les tarifs** sont une table dans le code, par modèle, en micro-dollars par jeton : entrée, sortie, écriture et lecture du cache. On la met à jour avec le fournisseur.

## La validation du brouillon

L'écran 0 montre la proposition, puis les écrans 1 et 2 la font corriger. La validation est **une seule transaction** :

1. **Créer le chantier**, au nom tiré de l'intitulé du marché, modifiable.
2. **Rattacher les fichiers** : chaque `dao_import_files` devient un `files` du chantier, de type `dao_document`, avec la même clé de stockage.
3. **Écrire la fiche du marché** : les faits, puis le montant HT, chacun avec sa source `{ fileId, page }` traduite vers la page d'origine.
4. **Écrire le bordereau** : chapitres et articles, par `createItems`. Les lignes sont revalidées par les règles de l'import Excel, et une ligne en erreur refuse tout, comme aujourd'hui.
5. **Marquer le brouillon** : `worksite_id`, `validated_by_id`, `validated_at`.

Les dépôts de la fiche et du bordereau ouvrent aujourd'hui leur propre transaction. Ils reçoivent une variante qui prend la transaction en argument, sans dupliquer leurs règles : le même code est appelé par les routes et par la validation. L'ordre des verrous reste celui de l'étape 5 : le chantier, puis la fiche.

**Règles retenues pour la validation** (PR 6b, validées par le tech lead le 2026-12-10) :
- **Idempotence** : `requestId` est une clé propre à l'entreprise. La même clé avec le même corps rend le chantier déjà créé. La même clé avec un autre corps donne une 409 `requestIdTaken`. Un brouillon validé avec une autre clé donne une 409 `alreadyValidated`. L'état du brouillon est relu sous verrou, au début de la transaction.
- **Ordre des refus** : 403 sans les droits, puis 404 hors de portée. Viennent ensuite les 409, dans cet ordre : validé (ou la clé reprise), non prêt, changé entre-temps, puis la 403 des prix sans `budget:read` (champ `proposal`, `pricesNeedBudget`), un numéro de ligne en double (champ `items`, `params.indexes`), et en dernier un code déjà pris (champ `worksiteCode`). Un refus ne crée rien : ni chantier, ni fichier, ni fiche.
- **Les fichiers** : un fichier d'un DAO validé ne se supprime pas seul, il appartient au chantier. Aucune route ne supprime un fichier, `POST /files` refuse le type `dao_document`, et `GET /files/:id` ne le sert pas. Ni la purge des envois abandonnés ni celle des fichiers non rattachés ne le prennent. Un chantier n'est jamais supprimé pour de vrai (`deletedAt`) : la seule suppression réelle est la remise à zéro de la démo, qui supprime d'abord ses brouillons. Elle ne supprime pas encore les objets du stockage, comme pour les photos de la démo : c'est une suite possible après le MVP.
- **Le quota** : une seule fonction, `spaceUsed`, compte les fichiers et les brouillons non validés, pour le refus d'un DAO et pour la lecture de l'espace utilisé. Une photo ou un reçu n'est refusé que sur les fichiers : un brouillon oublié ne bloque jamais le chantier. Les brouillons d'une entreprise ont aussi **leur propre plafond**, 200 Mo en tout (provisoire), soit trois dossiers de la plus grande taille : au-delà, l'envoi est refusé (409 `daoImport.errors.draftsFull`) tant qu'un brouillon n'est pas supprimé ou validé. Valider n'est jamais refusé faute de place ; mais les fichiers du brouillon comptent alors avec ceux des chantiers, et une photo peut être refusée. Le brouillon lu le dit donc avant : `storageAfter`, l'état des fichiers après sa validation (`ok`, `low` ou `full`), sans aucun chiffre. À la validation, les octets passent du compte des brouillons (non validés) à celui des fichiers, dans la même transaction. Ils ne sont jamais comptés deux fois et ne sortent jamais du quota.
- **Les sources** : une source garde son unité (`unit`), `page` pour un PDF et `part` pour un Word. Une valeur lue dans l'Excel n'a pas de page : elle est gardée sans source, comme une valeur saisie.

**Les montants de la proposition** (prix, montant HT, totaux) ne sont lus **que sous `budget:read`**, comme l'aperçu de l'import. Sans ce droit, la proposition rendue n'en contient aucun. La personne qui valide avec des prix doit avoir `budget:read` sur tous les chantiers (provisoire).

## Le jeu d'essai

- **Où** : les vrais DAO restent **hors du dépôt**, sous `var/dao`.
- **Mesure** : un script local, lancé à la main avec la clé, compare la lecture à des réponses de référence établies à la main. Il ne fait pas partie de la CI.
- **Ce qu'il mesure** : la part de champs justes, d'articles justes, de totaux concordants, et le coût par DAO.
- **Résultats** : seuls les chiffres agrégés vont dans une PR, jamais un extrait de DAO.

## Découpage, 400 lignes hors tests au plus par PR

1. **shared** : le contrat du brouillon (`IDaoImport`, états, motifs, limites), le schéma de la proposition et sa validation pure `daoProposalOf(json)`. Elle borne, nettoie le texte et tient les pages dans le fichier. **Aucun appel à l'IA.**
2. **API, le dépôt** : la migration (`dao_imports`, `dao_import_files`, `ai_usage_days`), `POST /dao-imports`, `GET /dao-imports`, `GET /dao-imports/:id`, les types vérifiés par le contenu et la visibilité. **Aucun appel à l'IA.**
3. **API, la file et le chemin sans IA** : la boucle avec bail et reprise, l'Excel lu par le lecteur existant, `ready` ou `failed`, et « Relire ». L'IA est absente : `UnavailableDaoReader`.
4. **API, l'extraction (4a) puis les pages utiles (4b)**. **4a** lit chaque PDF dans un processus à part, sans environnement, sa mémoire et son temps de calcul bornés par le système (`ulimit -d`, 224 Mo, dont 128 Mo de tas ; `ulimit -t`), sans fichier core, le premier que le noyau arrête si la mémoire manque, et tué après 60 s. pdf.js y tourne sans évaluation de code, sans polices ni XFA, sans journal. Le nombre de pages est vérifié avant toute page ; un PDF chiffré est refusé, même s'il s'ouvre sans mot de passe ; le texte est plafonné par page et au total. Le nombre de pages est gardé sur `dao_import_files.pages`. L'échéance du brouillon (`stop`) arrête aussi le processus en cours. Un `.docx` ne passe jamais par ce lecteur. **4b**, d'abord : le processus borné devient `runBounded`, commun aux lecteurs. Puis le Word et l'Excel s'ouvrent dans un processus borné de la même façon, par `node:zlib` seul. L'index de l'archive est lu, puis l'en-tête local de chaque partie ouverte. Seules `[Content_Types].xml` et `word/document.xml` sont décompressées, bornées en taille et en ratio, leur taille et leur CRC vérifiés. DOCTYPE et entités sont refusés, et les macros aussi. Le texte d'un Word est découpé en **parties** d'environ 3 000 caractères, entre deux paragraphes, comptées sur `pages` (600 au plus ; au-delà, le texte est coupé, jamais refusé, et le plafond du texte vaut 600 × 3 000 caractères). Une source y désigne une partie ; un Excel est cité sans page (`daoSourceUnit` : `page`, `part`, `none`). Le classeur n'est lu par le lecteur de l'import qu'une fois l'archive vérifiée. Les règles de l'archive sont dans un seul fichier, `zip-layout.cjs` (CommonJS sans dépendance), que le lecteur de l'import utilise directement et que le processus borné charge par son chemin : les deux lisent les mêmes parties. Le texte que rend le processus de lecture, celui d'un PDF comme celui d'un Word, est nettoyé dans l'API avant tout usage, et donc avant l'IA de la PR 5. Ce lecteur tourne encore dans le processus de l'API, un import à la fois : le passer par `runBounded` est une étape suivante. **4c** : un Word 97-2003 (`.doc`) est accepté comme document, dans les mêmes bornes. Il est reconnu à l'envoi par son fichier composé (CFB) : l'en-tête est vérifié, chaque chaîne de secteurs est bornée par ce que demande sa taille, et le flux `WordDocument` doit se trouver à la racine. Sont refusés un fichier sans document Word, les macros, un document protégé par mot de passe, un Word antérieur à Word 97, et un modèle (`.dot`). Les objets incorporés courants (un tableau Excel collé, par exemple) sont acceptés, car c'est courant dans un DAO, mais un objet empaqueté est refusé. **Décision prise avec la sécurité.** Le fichier composé est lu dans les limites de sa propre taille, quoi que dise son en-tête. Le lecteur (`cfb.cjs`, en CommonJS sans dépendance) est le même dans l'API et dans le processus borné, qui le charge par son chemin. La construction vérifie qu'il est dans `dist`. En **4c-1**, le `.doc` est stocké, et son texte n'est pas lu : le lecteur IA le reçoit sans texte et le dit non lu. En **4c-2**, son texte est lu dans `runBounded`, par la table des pièces (CLX) que désigne le FIB. Chaque pièce y est lue en Windows-1252 ou en UTF-16, dans l'ordre depuis le premier caractère, chaque position vérifiée contre son flux. 10 000 pièces au plus, 64 champs imbriqués au plus. Le code d'un champ est écarté, son résultat gardé. Puis le texte est découpé en parties comme un `.docx`, et nettoyé dans l'API. Le plafond du texte compte aussi les sauts de ligne entre paragraphes : un document trop long est coupé, jamais refusé pour sa longueur (vrai aussi pour un `.docx`). **Ensuite** : le repérage, le PDF réduit et la table des pages, et la détection d'un scan. Tout se teste avec des PDF fabriqués. **Aucun appel à l'IA.** **Suivi des alertes** : pdf.js est embarqué dans `unpdf` (3.0.0 embarque pdf.js 6.5.438), donc invisible pour `pnpm audit` et Dependabot. À chaque montée d'`unpdf`, relire les alertes de sécurité de la version de pdf.js qu'il embarque.
5. **API, le lecteur IA** : `AnthropicDaoReader` derrière le port, les consignes v1, le schéma de sortie, la relecture par Opus, le plafond et le coût. Les tests passent par `FakeDaoReader`. Elle s'active quand la clé existe, et passe après la 6 (voir l'ordre revu).
6. **API, la validation** : la transaction ci-dessus, le rattachement des fichiers et la règle `UNCLAIMED` étendue.

**Web D** (le front) peut commencer l'écran 0 après la PR 2, et suivre l'état réel après la 3.

### Ordre revu (PO, 2026-12-09) : d'abord sans IA

Il n'y a **pas de clé API** pour l'instant : le PO teste avec son compte Claude, sans API.

- **L'ordre devient 3, 4, 6, puis 5.** Un DAO en Excel va du dépôt à la validation **sans aucune clé**.
- **La PR 3 est coupée en deux** :
  - **3a**, l'envoi durci : au moins un PDF, l'Excel reconnu par l'index de son archive, un envoi à la fois par entreprise et deux en tout, la connexion coupée après 30 s sans octet reçu ou 15 min en tout (provisoire, `DAO_IMPORT_LIMITS` : une ADSL envoie à environ 1 Mbit/s), et les montants cachés par une liste de ce qui se montre (shared) ;
  - **3b**, le débit minimal (64 Kio par tranche de 30 s passée à attendre le corps), et rien de gardé après une coupure ;
  - **3c**, la file, l'Excel et « Relire » ;
  - **3d, le Word** (demande du PO, le 10 décembre 2026, provisoire) : un brouillon prend de 1 à 5 documents, PDF ou Word `.docx` (`documentFiles`, 22 Mio chacun), et au plus un Excel, jamais seul. Un `.docx` est reconnu par l'index de son archive, lu sans rien décompresser : `[Content_Types].xml` et `word/document.xml`. Un `.doc` binaire, un zip renommé, ou une archive à la fois classeur et document sont refusés en `fileType`. Sans IA, un `.docx` est gardé, pas lu (`aiDisabled`). Son texte sera extrait dans la PR 4, avec une décompression bornée (taille, ratio, entrées, `word/document.xml` seul), relue par la sécurité. À la validation, il deviendra un fichier `dao_document` du chantier, comme un PDF.
  - **Suites de la 3d** (relecture de la #516) :
    - une seule prise à la fois, sous `pg_advisory_xact_lock` dans une transaction : l'UPDATE, une requête à part, voit le bail de la prise précédente, validé ;
    - `open` est un seul UPDATE, borné par `uploadMaxMs` pour ne jamais croiser la purge. Une fois `open` tenté, l'envoi ne reprend plus rien, et `remove` ne touche qu'un brouillon `uploading` ;
    - un brouillon rendu garde `claimed_at`, et son entreprise attend un tour ;
    - une archive qui liste `word/vbaProject.bin` ou `xl/vbaProject.bin` est refusée.
  - **3d, la clé de stockage** (décision du tech lead, le 10 décembre 2026) : `org/<organisation>/dao/<brouillon>/<fichier>.<ext>` dans le bucket privé `chantia-files`. `<ext>` est le `kind` reconnu par le contenu (`pdf`, `docx`, `xlsx`), jamais le nom envoyé, qui reste en base. Le CHECK `ck_dao_import_files_storage_key` exige cette forme exacte, extension comprise. Un brouillon envoyé avant garde sa clé de l'ancienne forme, exacte elle aussi : un objet n'est jamais déplacé, et l'ancienne forme partira avec la purge de 30 jours (PR 6). La purge des envois abandonnés supprime les clés que le registre nomme, sous le préfixe du brouillon, sans jamais lister le stockage.
  - **3d**, un registre plutôt qu'une liste : le brouillon est écrit en `uploading` avant le premier octet, et chaque fichier avant le sien. Aucun objet du stockage n'est donc sans ligne qui le désigne, et le stockage n'est jamais listé. Un envoi abandonné (requête coupée, serveur tombé, suppression en échec) est retiré par la purge quotidienne après une heure, ses octets d'abord, sa ligne seulement quand tous sont partis. Un brouillon `uploading` n'est ni montré ni lu.
- **Le chemin Excel, sans IA (3c, provisoire)** : quand le DAO a un `.xlsx`, seul le bordereau est lu, par le lecteur et les règles de l'import. La fiche du marché reste vide, et la personne la remplit à l'écran 2 ; l'IA la lira dans les PDF quand la clé existera. Comme l'import, c'est tout ou rien : une ligne que l'import refuserait fait échouer la lecture en `unreadableXlsx`, au lieu d'être perdue sans le dire.
- **Sur dev, `UnavailableDaoReader` reste actif** : un PDF sans Excel finit en `aiDisabled`, avec un texte clair à l'écran.
- **Les consignes `dao-reading.v1.md`** se mettent au point en local, avec Claude Code sur le compte du PO, sur `var/dao` hors dépôt. Seuls des chiffres agrégés vont en PR. **Le serveur n'utilise jamais un compte d'abonnement** : il lui faudra une vraie clé, plus tard.

## Décisions provisoires (tech lead, 2026-12-08)

1. **Les dépendances** : `unpdf` 3.0.0 et `pdf-lib` 1.17.1, toutes deux sous licence MIT, versions épinglées. **Aucune autre dépendance PDF.**
2. **Le plafond** : 10 $ par entreprise et par jour, réglable par `AI_DAILY_COST_CAP_USD`.
3. **Les droits pour déposer et valider** : `contract:manage` et `worksite:manage` sur tous les chantiers, plus `budget:read` pour les prix. Une permission `assistant:dao` viendra plus tard.
4. **Les fichiers** : la table `dao_import_files` est à part, et la clé de stockage est reprise à la validation. L'invariant « un fichier appartient à un chantier » est gardé.
5. **La conservation d'un brouillon non validé** : 30 jours après sa dernière modification (la purge reste à écrire).

## Conditions du tech lead

1. **Un PDF qui vient de dehors, lu sur 512 Mo.**
   - **Avant l'extraction** : le nombre de pages est vérifié (600 au plus). Un PDF chiffré est refusé.
   - **Pendant l'extraction** : elle a une durée maximale par fichier, 60 s (provisoire), et le texte extrait est plafonné par page (20 000 caractères) et au total (2 millions de caractères).
   - **En cas d'échec** : le brouillon passe à `failed`, avec un code (`unreadablePdf`, `tooManyPages`, `encryptedPdf`). L'instance ne tombe jamais : l'erreur est attrapée, et la durée maximale coupe une extraction qui ne finit pas.
   - **Tests** avec des PDF fabriqués : des pages en très grand nombre, un texte énorme, un fichier tronqué, un fichier qui n'est pas un PDF, un PDF chiffré.
2. **L'isolation entre entreprises.**
   - `dao_imports`, `dao_import_files` et `ai_usage_days` passent par l'extension tenant (`TENANT_SCOPED_MODELS`).
   - La clé de stockage d'un fichier est préfixée par l'entreprise : `<organizationId>/<daoImportId>/<id>`, la forme des clés de `files` (trois identifiants, rien de ce que l'expéditeur a choisi).
   - **Test** : le compte d'une autre entreprise reçoit 404 sur le brouillon, sur ses fichiers et à la validation.
   - La file ne prend jamais un brouillon hors du contexte de son entreprise, et un test le vérifie.
3. **La sortie de l'IA ne s'écrit jamais telle quelle.** La revalidation de shared (`daoProposalOf`) :
   - borne les longueurs : les libellés à 500, et le nombre d'articles et de chapitres comme l'import Excel (`CONTRACT_IMPORT_LIMITS`) ;
   - borne les champs de la fiche par `WORKSITE_CONTRACT_LIMITS` ;
   - nettoie le texte comme `PlainText` et `cleanImportedText` ;
   - rejette tout numéro de page hors du fichier d'origine.
4. **Un brouillon purgé emporte ses blobs**, et un test le vérifie. **Un brouillon validé n'est jamais purgé** : ses fichiers sont devenus ceux du chantier.
5. **Les logs** ne contiennent aucune ligne du DAO ni de la réponse de l'IA : seulement le type d'erreur et les identifiants.
6. **La sécurité relit** les PR 2, 4, 5 et 6.
7. **Une seule migration ouverte à la fois** : celle de la PR 2.
