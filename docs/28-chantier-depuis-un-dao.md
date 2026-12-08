# Initialiser un chantier depuis un DAO (note de conception, avant le code)

Statut : **note à relire** (back, front, mobile). Décisions du PO et du tech lead du 2026-12-08. Les points marqués **provisoire** peuvent encore changer. Aucune ligne de code avant que cette note soit fusionnée.

Elle complète [02-mvp-perimetre.md](02-mvp-perimetre.md) (§1, règles 6 et 8 ; §3.14), [05-roadmap.md](05-roadmap.md) (lot L1b), [16-bibliotheque-plans.md](16-bibliotheque-plans.md) et [22-edition-du-planning.md](22-edition-du-planning.md).

## Le but

Un conducteur de travaux vient de gagner un lot d'un appel d'offres. Il a dans les mains le **DAO** (dossier d'appel d'offres) : le bordereau des prix et le détail estimatif en Excel, les pièces administratives et le CCTP. **En une demi-heure, il doit avoir un chantier prêt à suivre** : la fiche du marché, le bordereau, un planning et les besoins, sans tout ressaisir.

## Décisions du PO (2026-12-08)

1. **Un lot gagné = un chantier.** Un DAO à trois lots donne au plus trois chantiers, souvent à des entreprises différentes.
2. **Chantia sert l'entreprise qui exécute.** Ni le bureau d'études qui rédige le DAO, ni le maître d'ouvrage qui le publie, pour le MVP.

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

Quatre écrans, sur le web. **Rien n'est créé tant que la personne n'a pas validé l'écran** (règle 8 de docs/02, même sans IA).

### 1. La fiche du marché

Les champs du chantier, plus ceux du marché :

| Champ | Exemple | Sert à |
|---|---|---|
| Maître d'ouvrage | une commune (le client) | existe : `client_id` |
| Numéro de l'appel d'offres, intitulé, lot | « AO 03/2027 – lot 2 » | l'en-tête des documents |
| Montant du marché HT et taux de TVA | 709 890,000 DT HT, 19 % | contrôle du total importé (écran 2) |
| Délai d'exécution, en jours | 120 | la date de fin contractuelle (L3b) |
| Date de l'ordre de service de commencer | 2027-02-01 | point de départ du délai ; vide tant qu'il n'est pas donné |
| Retenue de garantie, caution définitive | 5 %, 3 % | les situations de travaux (L8) |
| Pénalité de retard par jour, plafond | 1/2000, 5 % | l'estimation des pénalités (L3b) |
| Délai de garantie, en mois | 12 | la réception définitive |

- **Une table à part**, `worksite_contracts` (une ligne par chantier au plus), plutôt que des colonnes de plus sur `worksites` : ces champs n'ont de sens que pour un chantier issu d'un marché. Tous facultatifs sauf l'intitulé.
- **Les taux** en millièmes entiers (`retention_permille = 50`), la pénalité en fraction (`penalty_per_day_divisor = 2000`), pour rester dans la règle des entiers (docs/02, règle 5, et docs/10).
- **Droit** : `worksite:manage` pour créer le chantier, `contract:manage` pour la fiche du marché et le bordereau. **Aucun de ces champs n'est lu sans `budget:read`** : ce sont des montants.

### 2. Le bordereau

L'import existant, élargi :

- **Choisir la feuille.** L'aperçu liste les feuilles du classeur, avec le nombre de lignes reconnues comme articles dans chacune ; la plus probable est proposée.
- **Choisir la colonne de quantité** quand il y en a plusieurs : par lot (« Lot 1 », « Lot 2 », « Lot 3 »), ou « Quantité » contre « Quantité Maj ». La personne choisit ; la plus à droite est proposée (**provisoire**).
- **Les chapitres.** Une ligne avec une désignation mais sans unité ni quantité, entre deux articles, est un **chapitre**. Elle devient une ligne de `contract_sections` (numéro, intitulé, position), et chaque article retient son chapitre. Une ligne « Total », « TVA » ou « TTC » n'est pas un chapitre : elle est lue comme total imprimé (ci-dessous).
- **Les quantités nulles** : l'article est proposé décoché, avec la mention « quantité nulle dans ce lot ». Cochée, la ligne est importée à 0.
- **Les alertes**, affichées dans l'aperçu, sans rien refuser :
  - une cellule en erreur (`#REF!`, `#VALUE!`…) dans une colonne lue ;
  - un numéro d'article en double ;
  - une unité inconnue (l'unité est gardée telle qu'écrite, comme aujourd'hui) ;
  - **le total recalculé** (Σ quantité × prix unitaire, puis TVA et TTC) qui diffère du total imprimé dans la feuille ou du montant saisi à l'écran 1 : les deux montants sont affichés côte à côte.
- **Pas de quantités par voie** dans cette première livraison : seule la colonne choisie est importée. Les colonnes par voie sont l'objet de la deuxième livraison.

### 3. Le planning proposé

À partir des chapitres et des articles importés, l'API **propose** un planning, que la personne modifie avant de valider :

- **Un chapitre devient une phase**, un article devient une tâche du bas, liée à son article avec toute sa quantité (`task_contract_items.planned_quantity = contract_quantity`). Sans chapitre, une seule phase « Travaux ».
- **L'ordre et les dépendances viennent d'un modèle de la bibliothèque de plans**, choisi à l'écran (« Voirie – chaussée neuve » par exemple). Un article est rapproché d'une étape du modèle par des mots de sa désignation (« ouverture », « fondation », « base », « imprégnation », « tricouche », « enrobé », « bordure », « caniveau »…). Un article qui ne ressemble à aucune étape va en fin de phase, sans dépendance, et l'écran le signale.
- **La durée** : quantité ÷ cadence quand le modèle en donne une pour cette étape, sinon la part prévue par le modèle (docs/16). La date de départ est celle de l'ordre de service, ou à défaut le début prévu du chantier.
- **Les cadences par défaut sont vides (provisoire).** Le PO ne les a pas encore données ; on n'en invente pas. Une cadence se saisit sur la tâche, ou dans le modèle de l'entreprise.
- **Validation** : une seule transaction crée les phases, les tâches et leurs liens. Refusée (409) si le chantier a déjà un planning : on ne fusionne pas deux plannings.

### 4. Les besoins proposés

À partir des tâches et de leurs quantités, l'API propose :

- **Les matériaux**, par un **dosage** porté par l'étape du modèle : « Tricouche » → 0,032 m³ de gravillons et 3,0 kg de liant par m² ; « Couche de fondation » → 1,0 m³ de grave par m³, plus un foisonnement. Les dosages de la bibliothèque commune sont **provisoires** (repris d'un CCTP réel) ; l'entreprise les corrige dans son propre modèle. Le résultat devient les quantités prévues par tâche, qui existent déjà (`task_materials`), **sans prix** tant que la personne n'en saisit pas.
- **Les engins**, par la liste du matériel de l'étape : « Tricouche » → répandeuse, gravillonneur, compacteur à pneus. Ce sont des **besoins**, pas des affectations : la liste s'affiche, la personne affecte ses engins ensuite.

Cet écran peut être passé : on y revient depuis le chantier.

## Ce qui n'est pas dans la première livraison

| Sujet | Quand |
|---|---|
| **Les quantités par voie**, devenues des tronçons, chaque rue avec son propre axe et son PK 0 | deuxième livraison. Chantia ne connaît aujourd'hui qu'un axe par chantier : c'est le changement de modèle à étudier d'abord |
| **Les dosages et le matériel** de l'écran 4 | deuxième livraison, si la première tarde |
| **Lire le DAO en PDF ou en Word** (CCAP, CCTP, bordereau scanné) | avec l'assistant IA (LIA), comme décidé le 2026-12-07 pour l'import PDF |
| **Les avenants** : un second bordereau (DAO2 contre DAO1, quantités revues) | L1b, avenants et prix nouveaux |
| Les contrôles et essais tirés du CCTP | L4 |

## Découpage proposé

Chaque PR sous 400 lignes hors tests, une migration ouverte à la fois.

1. **shared** : le contrat de `worksite_contracts`, des chapitres et de l'aperçu élargi (feuille, colonne de quantité, alertes, totaux).
2. **API A** : migration `worksite_contracts` + `contract_sections`, routes de la fiche du marché.
3. **API B** : l'aperçu et l'import élargis (feuille, colonne, chapitres, alertes, totaux).
4. **Web A** : la fiche du marché (écran 1).
5. **Web B** : l'aperçu élargi (écran 2).
6. **API C + web C** : le planning proposé (écran 3), puis les besoins (écran 4).

Le mobile n'est pas concerné : il lit le chantier, les tâches et les quantités comme aujourd'hui.

## Ce que la sécurité regarde

- L'import lit un fichier envoyé par l'utilisateur : les limites de `CONTRACT_IMPORT_LIMITS` restent, et valent pour toutes les feuilles lues, pas seulement la première.
- Aucune formule n'est évaluée : seule la valeur mise en cache par Excel est lue, comme aujourd'hui.
- Les montants du marché ne sortent que sous `budget:read`.

## Questions ouvertes

1. **Les cadences** : combien de m² de tricouche, de m³ de grave, de ml de bordures une équipe fait-elle par jour ? Sans réponse, les durées viennent des parts du modèle.
2. **Les dosages** : ceux du CCTP relevé conviennent-ils comme valeurs de départ pour toutes les entreprises ?
3. **Le sous-détail des prix** : l'entreprise a-t-elle besoin, dès le MVP, de décomposer un prix unitaire en main-d'œuvre, matériaux et engins ? Proposé : non, plus tard (L6).
