# 02 — Périmètre fonctionnel du MVP

*Réécrit le 8 novembre 2026. Remplace le périmètre d'origine, centré sur la route et limité
aux chantiers, dépenses et pointage. Révisé le 4 décembre 2026 après une revue métier, du
point de vue d'un ingénieur-conseil et d'un chef de chantier (§9).*

> **Chantia suit un chantier de bout en bout, pour les entreprises tunisiennes, quel que soit
> le type de chantier** : bâtiment, routes, réseaux, terrassement.
>
> Le MVP doit permettre de **voir les retards et les contrôles mal faits avant qu'ils ne
> coûtent**, et de connaître le **coût réel de chaque chantier, tâche par tâche**.

Le découpage en lots et l'ordre de construction sont dans [`05-roadmap.md`](05-roadmap.md).

## 1. Principes

Ces huit règles traversent tous les modules. Les changer après coup coûte cher.

1. **La tâche relie tout.** Une heure pointée, une tonne consommée, un jour d'engin, une
   photo et un contrôle sont rattachés à une tâche d'un chantier. Le planning et le coût sont
   une seule et même donnée.
2. **Le prévu et le réel sont deux choses distinctes.** Le planning et le budget initiaux
   sont conservés quand le réel s'en écarte. Sans cela, un retard ne se mesure pas.
3. **Le passé ne bouge pas.** Un taux, un prix ou un mode de paie sont figés au moment du
   travail. Modifier la fiche d'un ouvrier ne réécrit pas le coût d'un chantier terminé. La
   règle existe déjà pour les affectations d'engins.
4. **Une photo a toujours un contexte.** Chaque photo est liée à un chantier, une tâche et,
   quand il existe, un plan et un résultat de contrôle. L'IA prévue après le MVP (§8) a
   besoin de cet historique, et il ne se reconstitue pas après coup.
5. **Un montant est un nombre entier de la plus petite unité de la devise** : des millimes pour
   le dinar, des centimes pour l'euro (`BIGINT`). La devise de l'organisation lui donne son
   sens, elle ne change donc plus dès qu'il y a des données ([`10`](10-conventions-base-de-donnees.md), §5 bis).
6. **Le marché donne les quantités.** Une entreprise est payée aux quantités exécutées,
   multipliées par les prix du bordereau (BPU, DQE). Une tâche se rattache à un ou plusieurs
   articles du bordereau, avec une quantité au marché et une quantité réalisée. Quand une
   tâche a une quantité, **son avancement se calcule à partir d'elle**, et non d'un
   pourcentage saisi. L'avancement, le coût prévu et la situation de travaux viennent de la
   même donnée.
7. **Un ouvrage linéaire se localise.** Sur une route ou un réseau, ce qui est fait, mesuré
   ou contrôlé l'est entre deux points kilométriques (PK). Une quantité réalisée, un contrôle
   et une photo y portent leur tronçon : « couche de base, PK 0+000 à 2+350 », et pas
   seulement « 60 % ».
8. **L'IA propose, une personne valide.** Ce que l'IA lit ou rédige (bon de livraison,
   bordereau, PV, rapport, courrier) arrive comme un **brouillon** ; rien n'entre dans les
   données du chantier ni ne part chez un tiers sans qu'une personne l'ait relu et accepté.
   On garde qui a validé, quand, et ce que l'IA avait proposé.

## 2. Rôles

| Rôle | Dans l'API | Accès principal |
|---|---|---|
| **Admin / Direction** | `admin` | Web et mobile |
| **Conducteur de travaux** | `site_manager` | Web et mobile |
| **Chef de chantier** | `foreman` | Mobile |
| **Ouvrier** | `worker` | Mobile ; aucun écran à lui dans le MVP (« mes heures », « ma paie ») : après le MVP (PO, 2026-12-11) |
| **Intervenant extérieur** : maître d'ouvrage, maître d'œuvre ou bureau d'études, bureau de contrôle, laboratoire | à créer | Web et mobile, sur invitation, limité aux chantiers où il est invité |

Un intervenant extérieur n'appartient pas à l'entreprise. Il **lit** le chantier où il est
invité (planning, journal, contrôles, métrés) et **vise** ce qui lui revient : un contrôle, une
réception de couche, un attachement, un PV. Son visa est daté, nominatif et ne se modifie plus.
C'est ce qui donne une valeur aux validations faites dans Chantia, puisqu'en pratique c'est
souvent lui qui autorise à passer à la couche suivante.

Les droits suivent la matrice statique de `packages/shared`. Chaque nouveau module y ajoute
ses permissions.

## 3. Les modules

L'état est celui du dépôt au 8 novembre 2026.

| # | Module | État |
|---|---|---|
| 3.1 | Comptes, organisations, invitations | Fait côté API ; écrans de comptes et profil à faire |
| 3.2 | Clients et chantiers | Fait |
| 3.3 | Planning et tâches | À faire |
| 3.4 | Équipes, affectations, pointage | Fiches ouvriers faites ; le reste à faire |
| 3.5 | Paie et charge salariale | À faire |
| 3.6 | Application mobile | À faire |
| 3.7 | Contrôle qualité | À faire |
| 3.8 | Dépenses, matières, achats, stock | Table des dépenses seule, sans code |
| 3.9 | Parc matériel | Catalogue, engins, coût par jour et affectations faits |
| 3.10 | Sous-traitants | À faire |
| 3.11 | Coût total, prévisions, alertes | Coût des engins seulement |
| 3.12 | Argent client | À faire |
| 3.13 | Rapports et saisie vocale | À faire |
| 3.14 | Marché, bordereau et métrés | À faire — ajouté le 4 décembre 2026 |
| 3.15 | Journal de chantier et vie contractuelle | À faire — ajouté le 4 décembre 2026 |
| 3.16 | Sécurité (HSE) | À faire — ajouté le 4 décembre 2026 |
| 3.17 | Intervenants extérieurs | À faire — ajouté le 4 décembre 2026 |
| 3.18 | Assistant IA | À faire — ajouté le 4 décembre 2026 |

### 3.1 Comptes

- Organisations isolées, rôles, invitations par lien et par email, connexion : en place.
- À faire : liste des comptes, changement de rôle, désactivation, profil.

### 3.2 Clients et chantiers

- Clients personnes physiques ou morales, contacts, adresse de facturation.
- Chantiers : code, client, adresse, position GPS, dates prévues, statut.
- À faire : type de chantier (bâtiment, routes, réseaux, terrassement, autre).

### 3.3 Planning et tâches

- Hiérarchie sur trois niveaux à l'intérieur d'un chantier (§7, question 2 sur les noms).
- Dates prévues et réelles, avancement, dépendances entre tâches, jalons.
- Avancement calculé à partir des quantités réalisées quand la tâche est liée au bordereau
  (§1, règle 6 ; §3.14) ; saisi en pourcentage sinon.
- **Durée calculée à partir d'un rendement** : quantité ÷ cadence de l'atelier (m³ par jour,
  tonnes par jour, mètres par jour). Les pourcentages de la bibliothèque de plans restent une
  valeur de départ quand il n'y a ni quantité ni rendement.
- Sur une route ou un réseau, **vue linéaire** (dite « chemin de fer ») : les PK en abscisse,
  le temps en ordonnée, une bande par couche ou par atelier, prévu contre réel.
- Attribution d'une tâche à une ou plusieurs personnes.
- Budget par tâche.
- Diagramme de Gantt prévu contre réel, liste, vue calendrier.
- Sur téléphone, une vue simple « ma journée ».
- Détection des retards : tâche non commencée à sa date, tâche qui dépasse sa fin prévue,
  impact sur les tâches qui en dépendent.

### 3.4 Équipes, affectations, pointage

- Fiche ouvrier : nom, téléphone, qualification, tarifs par défaut (heure, jour).
- Affectation d'un ouvrier **à une tâche**, avec son mode de paie pour cette tâche.
- Affectation d'un engin à une tâche, en prolongeant l'affectation au chantier existante.
- Pointage quotidien par le chef de chantier : présence, heures, tâche.
- **Le pointage part de la veille** : l'équipe d'hier, sur les mêmes tâches, est proposée par
  défaut ; le chef ne corrige que les écarts. Une équipe entière se pointe en un geste.
- Un ouvrier peut travailler sur plusieurs tâches le même jour.
- Hors ligne : saisie sans réseau, synchronisation au retour du réseau, sans doublon.
- Position GPS au moment du pointage, comme preuve de présence.
- Auto-pointage de l'ouvrier, activable par entreprise.
- Validation et verrouillage par le conducteur.

### 3.5 Paie et charge salariale

- **Le mode de paie se règle par ouvrier et par tâche** : le même ouvrier peut être payé à la
  tâche sur l'une, à l'heure ou au jour sur une autre.
- Calcul de ce qui est dû à chaque ouvrier sur une période.
- Avances sur salaire, déduites du montant dû.
- Coût employeur : le salaire plus un coefficient de charges paramétrable.
- Exports vers le comptable.

Le calcul légal (CNSS, impôt, conventions) n'est pas encore spécifié : voir §7, question 4.

### 3.6 Application mobile

Une application Expo, décidée le 27 septembre 2026 (voir `14-etat-des-lieux.md`, priorité 4),
pour iOS et Android.

- Connexion, « ma journée », pointage, photos, contrôles, bons de livraison.
- Corriger une quantité déjà saisie reste sur le web : le profil de chef de chantier n'a pas ce
  droit (tech lead, 12 décembre 2026).
- Fonctionne hors ligne pour tout ce qui se saisit sur le terrain.

### 3.7 Contrôle qualité

- Modèles de listes de contrôle, réutilisables d'un chantier à l'autre.
- Points de contrôle attachés aux tâches.
- Plans du chantier, versionnés.
- Pour chaque point : plan de référence, photos avant et après, résultat, auteur, date.
- **Une tâche ne se termine pas tant que ses contrôles obligatoires ne sont pas validés.** Un
  admin peut passer outre, en donnant un motif qui reste tracé.
- Contrôles en retard ou refusés visibles dans les alertes (§3.11).

> **Réalisé (API, décembre 2026).** Un contrôle porte sur une ligne du planning marquée
> contrôle : `POST /worksite-tasks/:id/control-checks` (`progress:record`), résultat accepté
> ou refusé, 1 à 6 photos envoyées d'abord comme `control_photo` (images seulement), un
> commentaire obligatoire pour un refus. Il n'est jamais modifié : un nouveau s'ajoute, le
> dernier fait foi — accepté, la ligne passe à 100 %, refusé à 0 %, sauf si son avancement
> vient des quantités. Une ligne contrôle ne prend plus d'avancement à la main (400
> `controlByCheck`). Renvoyé avec la même clé et la même requête, le contrôle est rendu tel
> quel (200), l'heure du téléphone comprise dans l'empreinte ; elle est ramenée entre la
> réception et huit jours avant, sans refus. L'historique (`GET`, `worksite:read`) et le
> dernier contrôle de chaque ligne dans le planning (`lastCheck`) suffisent au MVP ; les
> listes de contrôle et le passage outre de l'admin viendront après. L'historique se lit sur le
> web ; le mobile enregistre un contrôle mais ne relit pas les anciens (décision provisoire du
> tech lead, 12 décembre 2026).
>
> **Décision provisoire (tech lead, décembre 2026)** : les intervenants extérieurs invités sur
> le chantier (maître d'œuvre, bureau de contrôle, laboratoire…) lisent l'historique des
> contrôles, photos comprises, sous `worksite:read` : c'est leur métier. Ils n'en enregistrent
> pas sans `progress:record`.

### 3.8 Dépenses, matières, achats, stock

- Catalogue de matières (zeft, 7jar, trab, sable, ciment, fer, briques…) avec unités, extensible
  par chaque entreprise.
- Fournisseurs et comparaison de leurs prix.
- Bons de commande.
- **Bon de livraison pris en photo** par le chef de chantier, rapproché de la commande et de la
  facture : commandé, livré, facturé.
- Stock par chantier, transferts entre chantiers.
- **Consommation prévue contre réelle** par tâche, pour faire ressortir pertes et vols.
- Dépenses diverses avec justificatif en photo.
- **Matériaux en vrac, comptés comme sur le terrain** : en voyages de camion et en tickets de
  pont-bascule (pesée), pour les granulats, la grave et les enrobés. Le tonnage livré se
  rapproche du **tonnage théorique** (surface × épaisseur × densité) sur le tronçon exécuté :
  c'est là qu'apparaissent les écarts.

### 3.9 Parc matériel

- En place : catalogue de 74 types en 11 catégories, engins, mode d'acquisition, coût par jour,
  affectations sans double réservation, prix figé, jours passés verrouillés.
- À faire : gasoil par engin, entretien, échéances (assurance, visite technique).
- À faire, **en priorité pour les entreprises de route et de terrassement**, où les engins et
  le gasoil sont le premier poste de coût :
  - relevé de l'horomètre, heures de marche, de présence et de panne ;
  - gasoil délivré par engin, consommation en litres par heure, écart signalé ;
  - rendement constaté (m³ par heure, tonnes par jour), qui alimente les durées du §3.3 ;
  - location avec ou sans chauffeur, facturée à l'heure, au jour ou au mois.

### 3.10 Sous-traitants

- Fiche, travaux confiés par tâche, avancement constaté, montants dus et payés.

> **Décision provisoire (tech lead, 12 décembre 2026)** : l'avancement d'un sous-traitant se
> constate sur le web seulement pour le MVP, pas depuis le téléphone.

### 3.11 Coût total, prévisions, alertes

- Coût réel par tâche et par chantier : main-d'œuvre, matières, engins, sous-traitance, divers.
- Budget contre réel, alerte le jour même d'un dépassement.
- **Prévision de fin** : au rythme actuel, date et coût finaux, marge attendue.
- Alertes : retard, dépassement, surconsommation, contrôle manquant ou refusé.
- Tableau de bord par chantier et pour la direction.
- **Droits** (docs/20) : les grandeurs (avancement, retards, contrôles) se lisent avec l'accès au chantier ; les quantités reçues, avec la lecture des achats du chantier ; les montants, avec `budget:read`. Les droits des catalogues (bibliothèque de plans, catalogue de matières) sont ceux de l'entreprise et n'ouvrent rien sur un chantier.

### 3.12 Argent client

- Devis, qui devient le budget du chantier sans ressaisie.
- Situations de travaux, **produites à partir des attachements** (§3.14) : quantités cumulées
  × prix du bordereau, moins les situations précédentes, retenue de garantie et avances.
- Encaissements et trésorerie par chantier : qui doit quoi.
- Facture électronique (El Fatoora, Tunisie TradeNet).

### 3.13 Rapports et saisie vocale

- Rapport journalier (avancement, photos, incidents) envoyé au client sur WhatsApp, rédigé
  par l'assistant IA à partir des données du jour (§3.18).
  La première version est un texte court, relu et partagé depuis le téléphone, sans photo ni
  incident ([`38`](38-rapport-du-jour-partage.md)).
- Note vocale en tounsi transformée en saisie (§3.18).

### 3.14 Marché, bordereau et métrés

La colonne vertébrale contractuelle d'un chantier, et la base de son avancement (§1, règle 6).

- **Bordereau du marché** : articles numérotés, désignation, unité, prix unitaire, quantité
  au marché (BPU et DQE). Import depuis Excel, la forme sous laquelle il arrive en pratique.
- Lien entre les articles et les tâches du planning : une tâche peut couvrir plusieurs
  articles, un article peut se répartir entre plusieurs tâches.
- **Quantités réalisées**, saisies au jour le jour par le chef de chantier, avec leur tronçon
  (PK de début et de fin) sur un ouvrage linéaire.
- **Métrés et attachements** : relevé contradictoire des quantités sur une période, établi par
  le conducteur, visé par le maître d'œuvre (§3.17). Un attachement visé ne bouge plus.
- Quantités supplémentaires et prix nouveaux, tracés séparément du marché initial (avenants).
- Écart entre quantité au marché et quantité réalisée, par article, visible en permanence.

### 3.15 Journal de chantier et vie contractuelle

Ce qui protège l'entreprise en cas de réclamation, et ce sur quoi l'ingénieur-conseil passe son
temps.

- **Journal de chantier**, une page par jour : météo, journées d'intempéries, effectifs, engins
  présents, travaux faits, livraisons, visites, incidents. Pré-rempli à partir du pointage, des
  affectations d'engins et des bons de livraison ; le chef n'ajoute que ce qui manque.
- Le fil d'activité de l'application **est** ce journal : chaque publication est horodatée, géolocalisée, et ne se modifie plus après la
  clôture de la journée. Une correction s'ajoute, elle n'efface pas.
- **Ordres de service** : démarrage, arrêt, reprise, modification. Ils fixent les délais
  contractuels ; un arrêt suspend le délai, une reprise le relance.
- **Délai contractuel** calculé : date de démarrage + délai du marché + prolongations
  (intempéries, ordres d'arrêt), comparé à la fin prévue du planning. **Pénalités de retard**
  estimées selon la formule du marché.
- **Réunions de chantier** : participants, décisions, actions avec un responsable et une
  échéance, PV diffusé aux intervenants.
- **Réserves** : émises à une visite ou à la réception, localisées (tâche, plan, PK), photos,
  levée tracée. La réception définitive attend la levée de toutes les réserves.

### 3.16 Sécurité (HSE)

Souvent exigée par les marchés, et absente jusqu'ici.

- Accidents et presqu'accidents : déclaration depuis le mobile, photos, victime, gravité,
  suites données.
- Contrôle des équipements de protection et de la signalisation temporaire, sous forme de
  listes de contrôle (mêmes modèles que §3.7).
- Causeries sécurité : date, sujet, participants (repris du pointage).

### 3.17 Intervenants extérieurs

- Invitation d'une personne extérieure sur un ou plusieurs chantiers, avec un rôle : maître
  d'ouvrage, maître d'œuvre ou bureau d'études, bureau de contrôle, laboratoire (§2).
- Lecture du chantier ; **visa** de ce qui lui revient : contrôle, réception de couche,
  attachement, PV de réunion, levée de réserve.
- Le laboratoire dépose ses résultats d'essais (densité, portance, carottes) sur le point de
  contrôle concerné.
- Un intervenant ne voit jamais les coûts internes, la paie ni les marges de l'entreprise.

### 3.18 Assistant IA

L'IA de Chantia ne demande pas à l'utilisateur de rassembler et coller ses données dans un
outil à part : **elle part de ce que le chantier contient déjà** (pointage, journal, ordres de
service, quantités, photos, livraisons). C'est ce qui la distingue d'un assistant générique.
Toutes ses sorties suivent la règle 8 du §1 : un brouillon, validé par une personne.

**Lire** — transformer un document en données :
- **Bon de livraison photographié** : fournisseur, matière, quantité, unité, numéro de camion,
  date ; proposé au chef, rapproché de la commande (§3.8). *Première fonction à construire.*
- **Ticket de pont-bascule** : tonnage net, comparé au tonnage théorique du tronçon (§3.8).
- **Bordereau du marché** (PDF ou Excel) : articles, unités, prix, quantités (§3.14).
- **Note vocale en tounsi** : « couche de base PK 1+200 à 1+650, 230 m³ » devient une saisie
  de quantité ; la transcription est à prototyper d'abord (question 7).

**Rédiger** — produire un document à partir des données :
- Brouillon du **journal de chantier** du jour (§3.15).
- **PV de réunion** à partir de notes prises en vrac ou d'une note vocale (§3.15).
- **Rapport** journalier, hebdomadaire ou mensuel pour le client ou la direction (§3.13).
- **Demande de prolongation de délai** à partir du journal : intempéries, ordres d'arrêt,
  retards imputables au maître d'ouvrage, avec les dates et les pièces (§3.15).
- **Courriers aux sous-traitants** : mise en demeure, constat de défaut (§3.10).
- **Commentaire des écarts** budget contre réel et de la prévision de fin, pour la direction
  (§3.11).

**Règles propres à l'IA :**
- Une référence à un article de loi, du CCAG ou du marché n'est jamais inventée : l'assistant
  ne cite que les textes et clauses présents dans les données du chantier, et le signale
  quand il en manque un.
- Les documents sont rédigés selon le cadre tunisien (marchés publics, CCAG), pas selon FIDIC
  ou NEC ; les modèles de documents sont relus par un ingénieur-conseil (question 11).
- Langues : français et arabe pour les documents officiels ; tounsi accepté en entrée.
- **N'envoyer que ce que la fonction utilise.** Lire un bon de livraison n'a besoin ni de la
  paie, ni des tarifs des ouvriers, ni des marges ; aucune fonction n'envoie au fournisseur
  d'IA des données de paie ou de marge. C'est la même règle que pour les intervenants
  extérieurs (§3.17).
- **Chaque fonction a sa permission** dans le catalogue des permissions
  (`PERMISSION_CATALOG`), par exemple `assistant:delivery-read` ou
  `assistant:draft-documents`, que l'admin range dans ses profils. **Valider** un brouillon
  exige en plus la permission métier de ce qu'il crée : enregistrer une livraison lue par
  l'IA demande le même droit que la saisir à la main.
- Le coût de l'IA est suivi par entreprise et par fonction, dès la première fonction.
- Chaque fonction a son jeu d'essai de vrais documents (bons, tickets, bordereaux), et sa
  fiabilité est mesurée avant d'être ouverte aux clients.
- Aucune donnée n'est envoyée au fournisseur d'IA sans que l'entreprise l'ait accepté
  (question 12). L'activation se règle dans **Paramètres › Entreprise**.

*Source d'idées : une formation en ligne sur Claude pour les conducteurs de travaux
recense une cinquantaine de documents qu'un assistant peut rédiger ; elle a servi de
catalogue de besoins, à adapter au droit tunisien.*

## 4. User stories

```
En tant que direction,
je veux voir qu'un chantier va finir en retard et à quel coût,
afin de réagir tant qu'il est encore temps.

En tant que conducteur de travaux,
je veux qu'une tâche ne soit pas close sans son contrôle validé,
afin qu'un défaut ne soit pas recouvert par la tâche suivante.

En tant que conducteur de travaux,
je veux payer le même ouvrier à la tâche ici et au jour là,
afin de refléter ce qui a été convenu avec lui.

En tant que chef de chantier,
je veux pointer mon équipe sans réseau,
afin de ne perdre aucune heure et d'éviter les litiges.

En tant que chef de chantier,
je veux photographier le bon de livraison du camion,
afin que ce qui est arrivé soit comparé à ce qui a été commandé.

En tant que direction,
je veux voir qu'une tâche a consommé plus de ciment que prévu,
afin de repérer une perte avant la fin du chantier.

En tant qu'ouvrier,
je veux voir où je travaille cette semaine et ce qui m'est dû,
afin de ne pas avoir à le demander.

En tant que conducteur de travaux,
je veux que la situation de travaux sorte des quantités réalisées et du bordereau,
afin de facturer sans ressaisie et sans oublier une quantité.

En tant que chef de chantier,
je veux noter « couche de base, PK 1+200 à 1+650, 230 m³ » en fin de journée,
afin que l'avancement et le métré se fassent seuls.

En tant qu'ingénieur-conseil,
je veux viser une réception de couche depuis mon téléphone,
afin que l'entreprise puisse passer à la suivante sans attendre un papier.

En tant que direction,
je veux voir les jours d'intempéries et les ordres d'arrêt de chaque chantier,
afin de justifier un retard et d'éviter les pénalités.

En tant que direction,
je veux voir qu'un engin consomme plus de gasoil par heure que d'habitude,
afin de repérer une panne ou un détournement.
```

## 5. Règles de gestion

- **Coût main-d'œuvre d'une tâche** = somme, par ouvrier, de ce que produit son mode de paie
  sur cette tâche :
  - à l'heure : heures pointées × tarif horaire figé ;
  - au jour : jours pointés × tarif journalier figé ;
  - à la tâche : le forfait convenu (§7, question 3 sur le moment où il compte).
- **Unicité du pointage** : un ouvrier, une tâche, une date.
- Une dépense appartient toujours à un chantier ; elle est rattachée à une tâche, sauf frais
  généraux du chantier.
- Un pointage verrouillé ne se modifie que par un conducteur ou un admin.
- Un engin n'est jamais sur deux chantiers le même jour (règle en place).
- Le planning initial est figé au démarrage du chantier. Le replanifier crée une nouvelle
  référence et garde l'ancienne.
- Seuils d'alerte paramétrables par entreprise.
- **Avancement d'une tâche liée au bordereau** = quantité réalisée ÷ quantité prévue pour
  cette tâche, plafonné à 100 % ; un dépassement de quantité est une alerte, pas un
  avancement au-delà de 100 %.
- **Situation de travaux** = Σ (quantité cumulée attachée × prix unitaire) − situations
  précédentes − retenues prévues au marché.
- Un attachement, un visa ou une journée du journal clôturée ne se modifient plus ; une
  correction s'ajoute avec son motif.
- **Délai contractuel** = délai du marché + prolongations accordées ; les jours couverts par
  un ordre d'arrêt ne comptent pas.
- Une quantité réalisée sur un ouvrage linéaire porte ses PK de début et de fin ; deux
  saisies sur le même tronçon et la même couche se signalent comme doublon.
- Un intervenant extérieur ne lit aucun montant interne : coûts, paie, marges, prix d'achat.

## 6. Critères de réussite

Chacun se mesure sur un vrai chantier.

- Un retard est visible **le jour où il apparaît**, avec son effet sur la date de fin.
- Aucune tâche sous contrôle obligatoire ne se clôt sans validation ou exception tracée.
- Un chef de chantier pointe son équipe, même de 40 ouvriers, en **moins de 2 minutes par
  jour**, en partant de la veille.
- Le pointage fonctionne **sans réseau** et se synchronise sans perte ni doublon.
- Le coût d'un chantier, tâche par tâche, correspond à ce que l'entreprise a réellement payé.
- Un écart entre commandé, livré et facturé est signalé dès la livraison.
- L'entreprise abandonne le papier et Excel sur ce que Chantia couvre.
- Une situation de travaux sort de Chantia **sans ressaisie**, et le maître d'œuvre la
  reconnaît comme la sienne.
- Sur une route, on lit en un coup d'œil **jusqu'à quel PK** chaque couche est faite.
- Un retard contesté se justifie depuis le journal : intempéries, ordres de service, réserves.

## 7. Questions ouvertes

| # | Question | Recommandation |
|---|---|---|
| 1 | Inscription libre, ou demande d'accès avec invitation ? | Demande d'accès au début |
| 2 | Noms des trois niveaux | **Décidé le 9 novembre 2026 : Phase / Tâche / Sous-tâche** |
| 3 | Un forfait à la tâche compte-t-il au prorata de l'avancement, ou à la validation de la tâche ? | Prorata pour le coût affiché, validation pour ce qui est dû à l'ouvrier |
| 4 | Règles légales de paie : CNSS, retenues, convention applicable | À établir avec un expert-comptable tunisien avant de construire le calcul |
| 5 | Facture électronique : quelles entreprises sont concernées, et par quelle voie se raccorder ? | À valider avec le même expert ; les sources publiques consultées se contredisent |
| 6 | Rapport WhatsApp : API officielle (validation, coût par message) ou simple partage depuis le téléphone ? | Partage depuis le téléphone d'abord |
| 7 | La note vocale en tounsi est-elle assez fiable ? | Prototype sur de vrais enregistrements avant de s'y engager |
| 8 | Sous quelle forme arrivent les bordereaux (BPU, DQE) des marchés publics tunisiens : Excel, PDF, numérotation des articles ? | Recueillir trois vrais bordereaux auprès d'entreprises avant de fixer l'import |
| 9 | Le journal de chantier de Chantia peut-il remplacer le cahier papier, ou seulement le doubler ? | Le doubler d'abord ; l'export PDF signé suffit à le produire en cas de litige |
| 10 | Les intervenants extérieurs comptent-ils dans l'offre payante de l'entreprise ? | Gratuits et illimités : ce sont eux qui font connaître l'application à d'autres entreprises |
| 11 | Pénalités et retenues : quelles formules dans les cahiers des clauses administratives (CCAG) tunisiens ? | À établir avec un ingénieur-conseil avant de calculer quoi que ce soit |
| 12 | Données envoyées à un fournisseur d'IA : quel accord demander à l'entreprise, et que dire dans les conditions d'utilisation ? | Activation explicite par entreprise dans Paramètres › Entreprise, et mention dans les conditions avant la première fonction ouverte aux clients |
| 13 | Le coût de l'IA est-il compris dans l'abonnement, ou facturé à l'usage au-delà d'un quota ? | Un quota mensuel compris, à fixer d'après le coût mesuré sur le premier chantier réel |

## 8. Hors MVP

- **IA au-delà de l'assistant du §3.18** : analyse approfondie des photos de chantier,
  détection des défauts d'exécution à partir des plans.
- BIM et métrés sur plans.
- Suivi GPS des engins.
- Signature électronique.
- Intégrations directes avec les logiciels comptables, au-delà des exports.

## 9. Revue métier du 4 décembre 2026

Une relecture du produit du point de vue d'un ingénieur-conseil et d'un chef de chantier
routier. Ce qui tenait déjà : la tâche qui relie tout, le prévu séparé du réel, le passé
figé, le mode de paie par tâche, le bon de livraison en photo, et l'ordre des travaux du
modèle « Route neuve ». Ce qui manquait, et qui est désormais au périmètre :

| Manque | Où il est traité |
|---|---|
| Le marché (bordereau, quantités, attachements) absent ; avancement en pourcentage saisi | §1 règle 6, §3.3, §3.14, §3.12 |
| Les ouvrages linéaires suivis sans PK | §1 règle 7, §3.3 (vue linéaire) |
| Ordres de service, journal, intempéries, réunions, réserves | §3.15 |
| Maître d'œuvre, bureau de contrôle et laboratoire sans place | §2, §3.17 |
| Engins comptés au jour seulement, sans horomètre ni gasoil | §3.9 |
| Matériaux en vrac sans voyages ni tickets de pesée | §3.8 |
| Durées des modèles en pourcentage, sans rendement | §3.3 |
| Aucune sécurité (HSE) | §3.16 |
| Pointage trop long pour une grande équipe | §3.4 |
| Aucun chantier réel n'a encore utilisé l'application | [`05`](05-roadmap.md), ordre de travail |
