# Initialiser un chantier depuis un DAO (note de conception, avant le code)

Statut : **note à relire** (back, front, mobile). Décisions du PO et du tech lead du 2026-12-08. Les points marqués **provisoire** peuvent encore changer. Aucune ligne de code avant que cette note soit fusionnée.

Elle complète [02-mvp-perimetre.md](02-mvp-perimetre.md) (§1, règles 6 et 8 ; §3.14), [05-roadmap.md](05-roadmap.md) (lot L1b), [16-bibliotheque-plans.md](16-bibliotheque-plans.md) et [22-edition-du-planning.md](22-edition-du-planning.md).

## Le but

Un conducteur de travaux vient de gagner un lot d'un appel d'offres. Il a dans les mains le **DAO** (dossier d'appel d'offres) : le bordereau des prix et le détail estimatif en Excel, les pièces administratives et le CCTP. **En une demi-heure, il doit avoir un chantier prêt à suivre** : la fiche du marché, le bordereau, un planning et les besoins, sans tout ressaisir.

## Décisions du PO (2026-12-08)

1. **Un lot gagné = un chantier.** Un DAO à trois lots donne au plus trois chantiers, souvent à des entreprises différentes.
2. **Chantia sert l'entreprise qui exécute.** Ni le bureau d'études qui rédige le DAO, ni le maître d'ouvrage qui le publie, pour le MVP.
3. **L'initialisation commence par le dépôt du DAO en PDF.** C'est la forme sous laquelle l'entreprise reçoit le dossier. L'Excel du bordereau reste accepté, en complément ou à la place.
4. **Les rendements s'apprennent du chantier.** Une valeur de départ, puis le rendement réel de chaque équipe, calculé au fil des jours (§ « Les rendements appris »).

**Conséquence** : le socle de l'assistant IA (LIA, docs/05) passe devant. La décision du 2026-12-07, qui renvoyait l'import PDF à LIA, tient toujours : c'est LIA qui avance, avec ce parcours pour première fonction.

## Ce qu'on trouve dans un vrai DAO

Relevé sur deux DAO réels de voirie communale, en Tunisie (rendus anonymes ici) :

- **Plusieurs lots, un même bordereau.** Mêmes articles et mêmes prix unitaires, quantités différentes. Un fichier Excel par lot, ou un fichier avec une colonne par lot.
- **Des chapitres.** « A – Construction des chaussées », « B – Trottoirs », « C – Divers » : des lignes sans unité ni quantité, au-dessus des articles qu'elles regroupent.
- **Des numéros libres.** `1`, `9-a`, `A-1`, `B-5`.
- **Des quantités par voie.** Une colonne par rue ou par impasse, puis une quantité calculée, puis une « quantité Maj » arrondie, qui est celle du marché.
- **Des totaux HT, TVA 19 %, TTC**, imprimés en bas.
- **Des défauts, toujours** : une feuille venue d'un autre projet, des cellules `#REF!`, des articles à quantité nulle dans un lot, un arrondi anormal (+69 % sur un article), des fautes dans les libellés.
- **Les clauses du marché**, dans le CCAP (souvent en arabe) : délai d'exécution, caution définitive (3 %), retenue de garantie (5 %), pénalités (1/2000 du montant par jour de retard, plafonnées à 5 %), délai de garantie (un an).
- **La technique**, dans le CCTP (souvent en français) : structure de chaussée (fondation de 20 cm, base de 15 cm), dosages (tricouche : 16, 10 et 6 l/m² de gravillons ; liant 1,2, 1,0 et 0,8 kg/m²), matériel exigé (répandeuse, gravillonneur, finisseur, plaque vibrante).

## Ce qui existe déjà

- Un chantier : code, nom, client, adresse, dates prévues, budget.
- Le démarrage d'un planning depuis la bibliothèque de plans.
- **L'import d'un bordereau Excel avec aperçu** (`POST /worksites/:id/contract-items/import/preview`, puis `…/import`) : en-têtes reconnus en français et en arabe, nombres saisis à la tunisienne. **Seule la première feuille est lue.**
- Le lien article ↔ tâche, avec quantité prévue, tronçon par PK et cadence journalière (`daily_rate`), qui donne la durée.

## Le parcours « Nouveau chantier depuis un DAO »

Un dépôt, puis quatre écrans, sur le web. **Rien n'est créé tant que la personne n'a pas validé l'écran** (règle 8 de docs/02 : l'IA propose, une personne valide).

### 0. Déposer le DAO

- **Ce qu'on dépose** : un ou plusieurs PDF (le DAO entier, ou ses pièces : avis, règlement, CCAP, CCTP, bordereau), et facultativement l'Excel du bordereau. Un PDF scanné est accepté.
- **Où il va** : dans le stockage des fichiers existant, isolé par entreprise, rattaché à un **brouillon d'initialisation** (`dao_imports`), pas encore à un chantier. Le brouillon garde les fichiers, ce que l'IA a proposé, qui a validé quoi et quand.
- **La lecture est asynchrone** : le dépôt rend tout de suite le brouillon, à l'état `reading` ; il passe ensuite à `ready` ou `failed` (avec un motif). L'écran interroge le brouillon jusqu'au résultat. Une **liste des brouillons** de l'entreprise permet de reprendre une initialisation laissée en cours.
- **Qui voit un brouillon**, tant qu'il n'est rattaché à aucun chantier : son auteur, et les personnes qui ont `contract:manage` sur **tous** les chantiers (**provisoire**). Une fois le chantier créé, le brouillon suit les droits du chantier.
- **La lecture** : un module de l'API envoie le DAO au fournisseur d'IA, côté serveur uniquement, et reçoit une réponse **structurée, validée contre un schéma** avant d'être proposée :
  - la fiche du marché (écran 1) ;
  - la liste des lots, et pour le lot choisi : chapitres, articles (numéro, désignation, unité, quantité, prix unitaire), totaux imprimés (écran 2) ;
  - la structure de chaussée, les dosages et le matériel exigé, tirés du CCTP (écran 4) ;
  - **pour chaque valeur, sa source** `{ fileId, page }` (le fichier déposé et sa page, à partir de 1), affichée à côté pour que la personne vérifie.
- **Le lot** : si le DAO en a plusieurs, la personne choisit le sien avant la lecture détaillée.
- **Quand l'Excel est fourni**, il fait foi pour le bordereau : l'IA ne lit le PDF que pour la fiche du marché et le CCTP, et l'écran 2 signale les écarts entre les deux.
- **Lire le moins possible, avec le modèle le moins cher qui suffit** (décision provisoire du tech lead, à confirmer par le jeu d'essai) :
  1. **l'Excel, quand il est fourni, est importé sans IA** ; l'IA ne lit alors que les pages du CCAP et du CCTP ;
  2. sinon, **le texte du PDF est extrait sur le serveur, sans IA**, pour repérer les pages du bordereau, du CCAP et du CCTP ; seules ces pages partent au fournisseur ;
  3. ces pages sont lues par **Claude Sonnet 5.5** (`claude-sonnet-5-5`) ; si le total recalculé du bordereau diffère du total imprimé, le bordereau est relu par **Claude Opus 5.5** (`claude-opus-5-5`) ;
  4. **un PDF scanné** (sans texte extractible) est lu en entier.
  Les instructions fixes (comment se lit un DAO tunisien, le vocabulaire français et arabe, les règles de lecture, des exemples rendus anonymes) sont **versionnées dans le dépôt** et envoyées avec le cache de prompt. Un PDF jusqu'à 600 pages et 32 Mo par requête ; au-delà, le dépôt est refusé avec ce motif, et la personne dépose les pièces une à une.
- **Le coût** est suivi par entreprise (docs/05, LIA). Ordre de grandeur attendu : quelques dixièmes de dollar par DAO, à mesurer sur les DAO réels avant d'ouvrir à tous.
- **L'activation** se fait par entreprise, dans Paramètres › Entreprise (question 12 de docs/02). Sans IA activée, le parcours commence directement à l'écran 1, avec l'import Excel.
- **Ce qui part chez le fournisseur** : le DAO seul. C'est un document public (publié par le maître d'ouvrage). Jamais la paie, les marges ni les prix de l'entreprise.

### 1. La fiche du marché

Pré-remplie par la lecture du DAO, sinon saisie. Les champs du chantier, plus ceux du marché :

| Champ | Exemple | Sert à |
|---|---|---|
| Maître d'ouvrage | une commune (le client) | existe : `client_id` |
| Numéro de l'appel d'offres, intitulé, lot | « AO 03/2027 – lot 2 » | l'en-tête des documents |
| Montant du marché HT et taux de TVA | 700 000,000 DT HT, 19 % | contrôle du total importé (écran 2) |
| Délai d'exécution, en jours | 120 | la date de fin contractuelle (L3b) |
| Date de l'ordre de service de commencer | 2027-02-01 | point de départ du délai ; vide tant qu'il n'est pas donné |
| Retenue de garantie, caution définitive | 5 %, 3 % | les situations de travaux (L8) |
| Pénalité de retard par jour, plafond | 1/2000, 5 % | l'estimation des pénalités (L3b) |
| Délai de garantie, en mois | 12 | la réception définitive |

- **Une table à part**, `worksite_contracts` (une ligne par chantier au plus), plutôt que des colonnes de plus sur `worksites` : ces champs n'ont de sens que pour un chantier issu d'un marché. Tous facultatifs sauf l'intitulé.
- **Les taux** en millièmes entiers (`retention_permille = 50`), la pénalité en fraction (`penalty_per_day_divisor = 2000`), pour rester dans la règle des entiers (docs/02, règle 5, et docs/10).
- **Droit** : `worksite:manage` pour créer le chantier, `contract:manage` pour modifier la fiche du marché et le bordereau.
- **Deux lectures, comme le bordereau (docs/20)** : les faits (numéro, intitulé, délai, date de l'ordre de service, taux, délai de garantie) sous `contract:read` ; **les montants** (montant HT, caution, pénalités en dinars) dans une lecture à part, sous `budget:read`. Pas une seule fiche masquée selon le rôle.

### 2. Le bordereau

Les articles lus dans le PDF, ou l'import Excel existant, élargi. Dans les deux cas, le même aperçu et les mêmes alertes :

- **Choisir la feuille.** L'aperçu liste les feuilles du classeur, avec le nombre de lignes reconnues comme articles dans chacune ; la plus probable est proposée.
- **Choisir la colonne de quantité** quand il y en a plusieurs : par lot (« Lot 1 », « Lot 2 », « Lot 3 »), ou « Quantité » contre « Quantité Maj ». La personne choisit ; la plus à droite est proposée (**provisoire**).
- **Les chapitres.** Une ligne avec une désignation mais sans unité ni quantité, entre deux articles, est un **chapitre**. Elle devient une ligne de `contract_sections` (numéro, intitulé, position), et chaque article retient son chapitre. Une ligne « Total », « TVA » ou « TTC » n'est pas un chapitre : elle est lue comme total imprimé (ci-dessous).
- **Les quantités nulles** : l'article est proposé décoché, avec la mention « quantité nulle dans ce lot ». Cochée, la ligne est importée à 0.
  - **Livré (B2)** : un seul choix pour tout le fichier, l'option `includeZeroRows`, la même pour l'aperçu et l'import (**provisoire** : pas encore de choix ligne par ligne).
  - **Par défaut**, les lignes à 0 sont sautées et comptées (`zeroQuantityRows`). Une ligne sautée ne prend pas de numéro : elle ne peut pas être refusée pour un numéro déjà pris.
  - **Avec l'option**, elles sont importées à 0 et marquées `zeroQuantity`.
- **Les alertes**, affichées dans l'aperçu, sans rien refuser. Au plus 200, dans l'ordre de la feuille ; au-delà, `warningsTruncated` donne le nombre d'alertes non listées.
  - une cellule en erreur (`#REF!`, `#VALUE!`…) sur la ligne d'un article, **hors des colonnes lues** : un total, une note, la colonne « Chapitre ». Dans une colonne lue, c'est un refus de la ligne, comme aujourd'hui ;
  - **écart avec ce document** : un numéro d'article en double reste **un refus**, pas une alerte. Le bordereau ne peut pas garder deux articles du même numéro, puisque l'index unique l'interdit ;
  - une unité inconnue (l'unité est gardée telle qu'écrite, comme aujourd'hui). « م٢ » vaut « م2 » ;
  - un chapitre du fichier dont le numéro existe déjà sur le chantier sous un autre intitulé : l'intitulé du chantier est gardé, et l'alerte le donne ;
  - **le total recalculé** (Σ quantité × prix unitaire, puis TVA et TTC) qui diffère du total imprimé dans la feuille ou du montant saisi à l'écran 1 : les deux montants sont affichés côte à côte.
    - **Livré (B3)**, sous `budget:read` seulement :
      - **Totaux imprimés** : les lignes « Total HT », « TVA », « TTC » et leurs équivalents arabes sont lues dans la colonne « Montant », ou à défaut sur le nombre le plus à droite de la ligne. Si une même ligne revient, la dernière compte.
      - **Sous-totaux** : un « Sous-total » ou un « Total du chapitre » n'est ni un total général ni un chapitre.
      - **Totaux recalculés** : la TVA vient du taux de la fiche du marché ; sans taux, elle n'est pas calculée.
      - **Comparaison avec le montant de l'écran 1** : l'écart est signalé par une alerte sans ligne, avec `source: 'sheet'`.
    - **Sans `budget:read`** : aucun total, aucun écart, et la fiche du marché n'est même pas lue.
- **La règle de calcul des totaux** est une fonction pure de shared, la même pour l'API, le web et le contrôle de ce que lit l'IA : chaque montant de ligne arrondi au millime, le HT en est la somme, la TVA est calculée **sur le HT total** et arrondie au millime le plus proche (moitié vers le haut), le TTC est HT + TVA (**provisoire**, à vérifier sur les DAO réels).
- **Pas de quantités par voie** dans cette première livraison : seule la colonne choisie est importée. Les colonnes par voie sont l'objet de la deuxième livraison.

### 3. Le planning proposé

À partir des chapitres et des articles importés, l'API **propose** un planning, que la personne modifie avant de valider :

- **Un chapitre devient une phase**, un article devient une tâche du bas, liée à son article avec toute sa quantité (`task_contract_items.planned_quantity = contract_quantity`). Sans chapitre, une seule phase « Travaux ».
- **L'ordre et les dépendances viennent d'un modèle de la bibliothèque de plans**, choisi à l'écran (« Voirie – chaussée neuve » par exemple). Un article est rapproché d'une étape du modèle par des mots de sa désignation (« ouverture », « fondation », « base », « imprégnation », « tricouche », « enrobé », « bordure », « caniveau »…). Un article qui ne ressemble à aucune étape va en fin de phase, sans dépendance, et l'écran le signale.
- **La durée** : quantité ÷ cadence quand le modèle en donne une pour cette étape, sinon la part prévue par le modèle (docs/16). La date de départ est celle de l'ordre de service, ou à défaut le début prévu du chantier.
- **Les cadences par défaut sont vides (provisoire).** Le PO ne les a pas encore données ; on n'en invente pas. Une cadence se saisit sur la tâche, ou dans le modèle de l'entreprise.
- **Sans modèle choisi**, le regroupement se fait sans la bibliothèque : un chapitre donne une phase ; sans chapitre, une phase par famille reconnue aux mots de la désignation (chaussée, trottoirs, assainissement, signalisation), et « Travaux » pour le reste. Pas de dates tant qu'il n'y a ni cadence ni date de départ. C'est **la première livraison** : elle marche sur tout bordereau déjà importé, sans IA ni fiche du marché.
- **La proposition est calculée par l'API sans rien écrire**, gardée par le web pendant que la personne la modifie, puis **renvoyée entière** avec la **version du bordereau** sur laquelle elle a été calculée. L'API revalide tout ; si le bordereau a changé entre-temps, 409 et une nouvelle proposition.
- **Validation** : une seule transaction crée les phases, les tâches et leurs liens. Refusée (409) si le chantier a déjà un planning : on ne fusionne pas deux plannings.

### 4. Les besoins proposés

À partir des tâches et de leurs quantités, l'API propose :

- **Les matériaux**, par un **dosage** porté par l'étape du modèle : « Tricouche » → 0,032 m³ de gravillons et 3,0 kg de liant par m² ; « Couche de fondation » → 1,0 m³ de grave par m³, plus un foisonnement. Les dosages de la bibliothèque commune sont **provisoires** (repris d'un CCTP réel) ; l'entreprise les corrige dans son propre modèle. Le résultat devient les quantités prévues par tâche, qui existent déjà (`task_materials`), **sans prix** tant que la personne n'en saisit pas.
- **Les engins**, par la liste du matériel de l'étape : « Tricouche » → répandeuse, gravillonneur, compacteur à pneus. Ce sont des **besoins**, pas des affectations : la liste s'affiche, la personne affecte ses engins ensuite.

Cet écran peut être passé : on y revient depuis le chantier.

## Les rendements appris

**Une valeur de départ, puis le réel.**

- **La valeur de départ** est une cadence par étape du modèle de planning (« Tricouche : m² par jour »), marquée **à confirmer**. Peu de chiffres fiables sont publics ; la bibliothèque commune n'en donne que quand une source les étaye, et l'entreprise les corrige dans son propre modèle.
- **Le rendement réel d'une équipe** se calcule à partir de ce que Chantia enregistre déjà, chaque jour et pour chaque tâche : les quantités réalisées (`quantity_entries`), qui était pointé dessus (pointage) et quels engins y étaient affectés. Pour une sorte de travail (l'étape du modèle) : quantité réalisée ÷ jours travaillés, avec la composition de l'équipe ce jour-là (« 4 ouvriers et 1 tracteur : 850 m² par jour »).
- **Une équipe n'est pas la somme de ses membres.** Quand une machine mène le travail (répandeuse, finisseur, niveleuse et compacteur), c'est elle qui fixe la cadence ; quand le travail est manuel (bordures, pavés), il suit le nombre d'ouvriers, avec un plafond. On ne calcule donc pas un rendement d'équipe en additionnant des rendements individuels : on **mesure** l'équipe.
- **Ce qui s'en sert** : la durée proposée d'une tâche, au planning d'un chantier suivant (écran 3), prend le rendement réel le plus proche (même sorte de travail, équipe semblable) quand il existe, sinon la valeur de départ.
- **Le rendement par ouvrier ou par engin** n'est **pas** dans le MVP. Il ne se mesure pas directement quand plusieurs personnes travaillent ensemble ; il s'estimerait plus tard, sur beaucoup de journées, et serait visible sous un droit dédié, réservé à la direction (décision à prendre par le PO le moment venu).

## Ce qui n'est pas dans la première livraison

| Sujet | Quand |
|---|---|
| **Les quantités par voie**, devenues des tronçons, chaque rue avec son propre axe et son PK 0 | deuxième livraison. Chantia ne connaît aujourd'hui qu'un axe par chantier : c'est le changement de modèle à étudier d'abord |
| **Les dosages et le matériel** de l'écran 4 | deuxième livraison, si la première tarde |
| **Le DAO en Word** | après le PDF ; un Word s'enregistre en PDF en attendant |
| **Les avenants** : un second bordereau (DAO2 contre DAO1, quantités revues) | L1b, avenants et prix nouveaux |
| Les contrôles et essais tirés du CCTP | L4 |

## Découpage proposé

Chaque PR sous 400 lignes hors tests, une migration ouverte à la fois. **On commence par le planning proposé** (décision du PO, 2026-12-08) : il sert dès aujourd'hui, sur tout bordereau importé.

1. **shared + API, le planning proposé** (écran 3, sans modèle) : le contrat de la proposition, la proposition calculée sans rien écrire, puis sa validation en une transaction. Pas de migration.
2. **Web A** : l'écran 3, depuis le bordereau d'un chantier sans planning.
3. **shared + API B** : l'aperçu et l'import Excel élargis (feuille, colonne, chapitres, alertes, totaux, règle de calcul dans shared), avec la migration `contract_sections`. Ils servent aussi de contrôle à ce que l'IA propose. Le planning proposé reprend alors les chapitres.
4. **Web B** : l'aperçu élargi (écran 2).
5. **API A** : migration `worksite_contracts`, routes de la fiche du marché (deux lectures) ; **web C** : écran 1.
6. **API C, le socle IA** : le module qui appelle le fournisseur, la validation contre le schéma, le brouillon `dao_imports` asynchrone, le coût par entreprise, l'activation. Note de conception propre avant le code, et **jeu d'essai de vrais DAO** (rendus anonymes, hors du dépôt public) pour mesurer la fiabilité. **Web D** : écran 0.
7. **API D + web E** : le rapprochement avec un modèle de la bibliothèque (ordre, dépendances, cadences), puis les besoins (écran 4).
8. **Plus tard** : les rendements réels par équipe, une fois qu'un chantier aura tourné quelques semaines.

Le mobile n'est pas concerné : il lit le chantier, les tâches et les quantités comme aujourd'hui.

## Ce que la sécurité regarde

- **Le texte d'un DAO est une donnée, jamais une instruction** : la réponse de l'IA est validée contre le schéma, rien n'est créé sans validation par une personne, et l'IA n'a aucun outil qui agisse sur les données.
- Le PDF est stocké comme les autres fichiers (isolé par entreprise) et n'est lisible que sous `contract:read`.
- L'import lit un fichier envoyé par l'utilisateur : les limites de `CONTRACT_IMPORT_LIMITS` restent, et valent pour toutes les feuilles lues, pas seulement la première.
- Aucune formule n'est évaluée : seule la valeur mise en cache par Excel est lue, comme aujourd'hui.
- Les montants du marché ne sortent que sous `budget:read`.

## Questions ouvertes

1. **Les cadences de départ** : sans valeur donnée par le PO, les durées viennent des parts du modèle, puis des rendements appris.
2. **Les dosages** : ceux du CCTP relevé conviennent-ils comme valeurs de départ pour toutes les entreprises ?
3. **Le sous-détail des prix** : l'entreprise a-t-elle besoin, dès le MVP, de décomposer un prix unitaire en main-d'œuvre, matériaux et engins ? Proposé : non, plus tard (L6).
