# 05 — Roadmap et découpage en lots

*Réécrit le 8 novembre 2026. Révisé le 4 décembre 2026 après la revue métier
([`02`](02-mvp-perimetre.md), §9). Le périmètre est dans [`02-mvp-perimetre.md`](02-mvp-perimetre.md).*

> **La vitrine `chantia.tn` se fait en premier (§2, LV).** Tous les lots suivants font partie du
> MVP. Leur ordre vient des dépendances entre modules, puis de la valeur : les retards arrivent
> dès le lot 1, les contrôles au lot 4.

**Pas de durées ici.** Les estimations de la version précédente ne reposaient sur aucune
mesure. Le lot 1 donnera une première vitesse réelle ; les durées des lots suivants en
découleront. La taille indiquée (S, M, L, XL) compare les lots entre eux.

## Ordre de travail actuel

Décidé le 9 novembre 2026 : **le but immédiat est d'initialiser complètement un projet.** Le reste
du L0 (préproduction, suivi des erreurs, stockage des fichiers) passe après, ou juste avant le lot
qui en a besoin.

1. Créer le planning d'un chantier depuis la bibliothèque, l'afficher en Gantt. *(fait)*
2. Suivre l'avancement : saisi sur les sous-tâches, calculé au-dessus, pondéré par la durée.
   « Mes chantiers » en page d'accueil *(fait)*. Depuis les PR #76 et #77, l'accueil est le
   chantier courant, et ce que chacun voit suit la portée de ses accès (profils, sur tous les
   chantiers ou sur une liste).
3. Affecter le personnel et le matériel aux tâches, avec le mode de paie propre à chaque
   affectation (à la tâche, au jour, à l'heure) et un tarif figé. *(fait)*
4. Gérer les matières premières :
   - catalogue commun (zeft, 7jar, trab, sable, ciment…) et matières propres à chaque
     entreprise, quantités prévues par tâche avec un prix unitaire attendu ; *(en cours)*
   - puis les achats réels : fournisseurs, bons de commande, livraisons, rapprochés des
     quantités prévues.
5. Prendre des notes sur le projet, les phases, les tâches et le personnel.
6. **Relier les tâches au bordereau du marché** (lot L1b) : articles, quantités au marché,
   quantités réalisées avec leurs PK, avancement calculé. À faire tôt, parce que c'est le
   modèle de la tâche qui change : plus il y a de données, plus la reprise coûte.
7. **Un premier chantier réel, sans attendre la fin de L3.** Le pointage mobile existe déjà :
   avec le pointage « comme hier », les quantités du jour et les photos de bons de livraison,
   un vrai chef de chantier peut l'utiliser deux semaines. Ses retours réordonnent la suite.
8. **Le socle de l'assistant IA et la lecture du bon de livraison** (lot LIA), avec les
   livraisons de l'étape 4 : la fonction la plus utile sur le terrain, et la plus facile à
   vérifier, puisque le chef confirme ou corrige ce que l'IA a lu.

> **Pourquoi ce changement d'ordre.** La revue du 4 décembre l'a dit sans détour : la base
> technique est solide, mais aucun chantier n'a encore servi, et le premier essai n'était
> prévu qu'après le lot L3. Deux semaines d'usage réel apprendront plus que les lots suivants.

## 1. Vue d'ensemble

```
LV Vitrine chantia.tn
 └─ L0 Socle
 └─ L1 Tâches et planning (retards)
     ├─ L1b Marché, bordereau, métrés, PK ─┐
     └─ L2 Équipes, pointage, paie         │
         └─ L3 Application mobile ───── premier test sur un vrai chantier (avancé, voir l'ordre de travail)
             ├─ L3b Journal de chantier, ordres de service, HSE
             ├─ L4 Contrôle qualité, intervenants extérieurs
             ├─ L5 Dépenses, matières, achats
             │   └─ L6 Coût total, prévisions, alertes
             │       └─ L8 Argent client ◄─────┘ (situations depuis les attachements)
             ├─ L7 Engins complets, sous-traitants
             └─ L9 Rapports, saisie vocale

LIA Assistant IA : le socle avec L5b, puis une fonction livrée avec chaque lot qui la porte
```

| Lot | Contenu | Taille | Dépend de |
|---|---|---|---|
| **LV** | Vitrine `chantia.tn` | M | — |
| **L0** | Socle : montants, fichiers, observabilité | M | — |
| **L1** | Tâches, planning, Gantt, retards | L | L0 |
| **L1b** | Marché, bordereau, métrés, PK, vue linéaire | L | L1 |
| **L2** | Équipes, affectations, pointage, paie | L | L1 |
| **L3** | Application mobile et hors-ligne | XL | L2 |
| **L3b** | Journal de chantier, ordres de service, réunions, réserves, HSE | L | L3 |
| **L4** | Contrôle qualité, intervenants extérieurs | L | L1, L3 |
| **L5** | Dépenses, matières, achats, stock | XL | L1, L3 |
| **L6** | Coût total, prévisions, alertes | M | L2, L5 |
| **L7** | Engins complets, sous-traitants | M | L1 |
| **L8** | Devis, situations, trésorerie, facture électronique | L | L1b, L6 |
| **L9** | Rapports WhatsApp, saisie vocale en tounsi | M | L3 |
| **LIA** | Assistant IA : socle, puis une fonction par lot | M, puis S par fonction | L0 (fichiers), L5b pour la première fonction |

## 2. Les lots

Chaque lot se livre en plusieurs PRs courtes vers `develop`.

### LV — Vitrine `chantia.tn` (M)

- Page interactive en tounsi (lettres arabes et latines) et en français.
- Démo du chantier : Gantt, coûts, alertes, mode de paie, contrôle.
- Inscription ou demande d'accès (`02`, question 1), liens vers les applications.
- Nom de domaine, déploiement, référencement, mentions légales.
- Tant que le produit n'est pas livré, la page dit clairement qu'il est en construction.

**Sortie :** `chantia.tn` est en ligne, et une demande envoyée depuis la page arrive réellement.

### L0 — Socle (M)

Ce qui doit être juste avant que le reste s'appuie dessus.

- Stocker tous les montants en entiers, dans la plus petite unité de la devise : `worksites.total_budget`,
  `workers.hourly_rate`, `expenses.amount`.
- Stockage des fichiers (photos, plans) isolé par organisation.
- Suivi des erreurs en production (`14-etat-des-lieux.md`, §3.1).
- Journaux structurés (§3.2) et tâche planifiée pour `deleteExpired()` (§3.5).
- Préproduction, restauration de sauvegarde testée (§3.3 et §3.4).
- Écrans de comptes et de profil (§5.3).

**Sortie :** un fichier envoyé par une entreprise est inaccessible aux autres ; une erreur en
production est visible sans qu'un utilisateur la signale.

### L1 — Tâches et planning (L)

- Hiérarchie Phase / Tâche / Sous-tâche, type de chantier.
- Démarrage d'un chantier depuis la [bibliothèque de plans](16-bibliotheque-plans.md).
- Dates prévues et réelles, avancement, dépendances, jalons.
- Planning initial conservé, replanification qui garde l'ancienne référence.
- Attribution à des personnes, budget par tâche.
- Gantt web prévu contre réel, liste, calendrier.
- Détection des retards et propagation aux tâches dépendantes.

**Sortie :** un conducteur planifie un chantier ; une tâche qui glisse apparaît en retard, avec
son effet sur la date de fin.

### L1b — Marché, bordereau et métrés (L)

Ajouté le 4 décembre 2026 ([`02`](02-mvp-perimetre.md), §1 règles 6 et 7, §3.14).

- Bordereau du chantier : articles, unités, prix unitaires, quantités au marché ; import Excel.
  L'import depuis un PDF sort de L1b et passe à LIA (décision provisoire du 7 décembre 2026,
  tech lead) : lire un PDF demande l'IA, dont le socle n'existe pas encore.
- Lien articles ↔ tâches ; avancement calculé à partir des quantités réalisées.
- Saisie des quantités du jour, avec PK de début et de fin sur un ouvrage linéaire.
- Durée d'une tâche calculée à partir d'un rendement (quantité ÷ cadence).
- Vue linéaire « chemin de fer » pour les routes et les réseaux, prévu contre réel.
- Métrés et attachements par période, figés une fois visés ; avenants et prix nouveaux à part.

**Sortie :** sur une route, on lit jusqu'à quel PK chaque couche est faite, et l'avancement du
chantier sort des quantités, pas d'un pourcentage saisi.

**Bloqué par :** question 8 de `02` (forme réelle des bordereaux).

### L2 — Équipes, affectations, pointage, paie (L)

- Tarifs par défaut sur la fiche ouvrier.
- Affectation ouvrier et tâche, avec mode de paie et tarifs figés.
- Affectation d'un engin à une tâche.
- `timesheets` rattaché à la tâche, unicité par ouvrier, tâche et date.
- Pointage web, validation et verrouillage.
- Calcul de ce qui est dû, avances, coefficient de charges, exports.

**Sortie :** le même ouvrier, payé à la tâche ici et au jour là, reçoit le bon montant, et une
hausse de son tarif ne change pas le passé.

**Bloqué par :** question 3 de `02`, et question 4 pour tout calcul légal.

### L3 — Application mobile et hors-ligne (XL)

Le lot le plus risqué : à prototyper dès son ouverture, sur le pointage seul.

- `apps/mobile` en Expo, jeton de session dans le stockage sécurisé.
- « Ma journée », pointage, position GPS, auto-pointage activable.
- Base locale et file de synchronisation idempotente.
- Prise de photo rattachée à une tâche, envoi différé.
- Publication sur App Store et Google Play.

**Sortie :** un chef de chantier pointe son équipe sans réseau, et tout remonte sans perte ni
doublon. Les boutons de la vitrine reçoivent leurs vrais liens.

**Jalon proposé :** dès la fin de ce lot, une entreprise peut essayer Chantia sur un vrai
chantier, sans attendre les lots suivants, pour corriger le reste du MVP avec de vrais retours.
*Avancé le 4 décembre 2026 : l'essai commence dès le pointage mobile et les quantités du jour
(voir l'ordre de travail), sans attendre la fin du lot.*

À ajouter à ce lot : le pointage proposé à partir de la veille, et une équipe entière pointée
en un geste ([`02`](02-mvp-perimetre.md), §3.4).

### L3b — Journal de chantier et vie contractuelle (L)

Ajouté le 4 décembre 2026 ([`02`](02-mvp-perimetre.md), §3.15 et §3.16).

- Le fil d'activité devient le journal de chantier : une page par jour, pré-remplie par le
  pointage, les engins et les livraisons ; météo et intempéries ; clôture quotidienne.
- Ordres de service, délai contractuel calculé, estimation des pénalités.
- Réunions de chantier : décisions, actions, PV.
- Réserves localisées, levée tracée.
- Sécurité : accidents et presqu'accidents, listes de contrôle EPI et signalisation, causeries.
- Export PDF du journal sur une période.

**Sortie :** un retard contesté se justifie depuis Chantia, jour par jour, avec les intempéries
et les ordres de service.

**Bloqué par :** questions 9 et 11 de `02`.

### L4 — Contrôle qualité (L)

- Modèles de listes de contrôle, points de contrôle par tâche.
- Plans versionnés.
- Photos avant et après, liées au plan, à la tâche et au résultat.
- Clôture de tâche bloquée sans validation, exception admin motivée et tracée.
- Saisie sur mobile, hors ligne comprise.
- Contrôles localisés par PK sur un ouvrage linéaire.
- **Intervenants extérieurs** ([`02`](02-mvp-perimetre.md), §3.17) : invitation par chantier,
  lecture sans aucun montant interne, visa des contrôles, réceptions de couche, attachements
  et PV ; résultats d'essais déposés par le laboratoire.

**Sortie :** une tâche sous contrôle obligatoire ne se clôt pas sans validation ; chaque photo
est retrouvable depuis sa tâche, son plan et son résultat ; le maître d'œuvre vise une
réception de couche depuis son téléphone.

**Bloqué par :** question 10 de `02`.

### L5 — Dépenses, matières, achats, stock (XL)

Découpé en deux parties livrables séparément.

**L5a — Dépenses et matières**
- Module dépenses, justificatif en photo.
- Catalogue de matières et unités, fournisseurs.
- Quantités prévues par tâche, consommation réelle.
- Matériaux en vrac en voyages et en tickets de pesée ; tonnage livré rapproché du tonnage
  théorique du tronçon exécuté.

**L5b — Achats et stock**
- Bons de commande, bon de livraison en photo.
- Rapprochement commandé, livré, facturé.
- Stock par chantier, transferts, comparaison des prix fournisseurs.

**Sortie :** une tâche qui consomme plus que prévu est signalée ; un écart de livraison est
visible dès la réception du camion.

### L6 — Coût total, prévisions, alertes (M)

- Coût réel par tâche et par chantier, toutes sources réunies.
- Budget contre réel, prévision de date et de coût de fin, marge attendue.
- Centre d'alertes, seuils paramétrables, notifications.
- Tableau de bord chantier et direction.

**Sortie :** le coût d'un chantier réel correspond à ce que l'entreprise a payé, à l'écart près
de ce qui n'a pas été saisi.

### L7 — Engins complets et sous-traitants (M)

- Gasoil par engin, entretien, échéances et alertes.
- Horomètre, heures de marche, de présence et de panne ; consommation en litres par heure,
  écart signalé ; rendement constaté, qui alimente les durées de L1b.
- Location avec ou sans chauffeur, à l'heure, au jour ou au mois.
- Sous-traitants : travaux confiés, avancement, montants dus et payés.

Peut démarrer dès la fin de L1. Ces coûts rejoignent L6 quand il existe. **À avancer pour
les entreprises de route et de terrassement**, où les engins et le gasoil sont le premier
poste de coût.

**Sortie :** le gasoil d'un engin entre dans son coût réel ; une assurance qui expire déclenche
une alerte.

### L8 — Argent client (L)

- Devis transformé en budget.
- Situations de travaux produites depuis les attachements de L1b, sans ressaisie ;
  retenues et remboursement des avances.
- Encaissements, trésorerie par chantier.
- Facture électronique.

**Sortie :** la direction voit, par chantier, ce qui est facturé, encaissé et en attente ; une
situation sort de Chantia sans ressaisie.

**Bloqué par :** question 5 de `02`.

### L9 — Rapports et saisie vocale (M)

- Rapport journalier généré, partagé sur WhatsApp.
- Prototype de saisie vocale en tounsi, puis intégration s'il est assez fiable.

**Sortie :** un rapport part en moins d'une minute ; la saisie vocale est gardée ou écartée sur
la base de vrais enregistrements.

**Bloqué par :** questions 6 et 7 de `02`.

### LIA — Assistant IA (M, puis S par fonction)

Ajouté le 4 décembre 2026 ([`02`](02-mvp-perimetre.md), §1 règle 8 et §3.18).

**Le socle**, construit une fois avec la première fonction :
- un module de l'API qui appelle le fournisseur d'IA, côté serveur uniquement ;
- des réponses structurées, validées contre un schéma avant d'être proposées ;
- le brouillon et sa validation : ce que l'IA a proposé, qui l'a accepté ou corrigé, quand ;
- le coût suivi par entreprise et par fonction ;
- une permission par fonction dans `PERMISSION_CATALOG`, et la permission métier exigée pour
  valider un brouillon ;
- l'activation par entreprise dans Paramètres › Entreprise (question 12 de `02`) ;
- n'envoyer au fournisseur que les données dont la fonction a besoin, jamais la paie ni les
  marges ;
- un jeu d'essai de vrais documents par fonction, et la mesure de sa fiabilité.

**Les fonctions**, chacune livrée avec le lot qui porte ses données :

| Fonction | Livrée avec |
|---|---|
| Lecture du bon de livraison photographié — **la première** | L5b |
| Lecture du ticket de pont-bascule | L5a |
| Import du bordereau depuis un PDF (l'Excel, sans IA, est livré en L1b) | LIA, après son socle |
| Brouillon du journal de chantier, PV de réunion, demande de prolongation de délai | L3b |
| Courriers aux sous-traitants | L7 |
| Commentaire des écarts et de la prévision de fin | L6 |
| Rapports client, saisie vocale en tounsi | L9 |

**Sortie :** un bon de livraison photographié devient une livraison saisie, que le chef n'a
qu'à confirmer ; on sait ce que la fonction coûte par mois et à quel taux elle se trompe.

**Bloqué par :** questions 12 et 13 de `02`.

## 3. Règles de livraison

- Chaque PR remonte le cliquet de couverture des paquets touchés, jusqu'à 80 %.
- Une fonctionnalité n'est « faite » que fusionnée sur `develop` et vérifiée en production
  (`14-etat-des-lieux.md`, priorité 0).
- Une migration de données se relit à part du code qui l'utilise.
- Nouveaux modules API : suivre `06-api-conventions-ddd-cqrs.md`.

## 4. Risques

| Risque | Impact | Parade |
|---|---|---|
| Périmètre du MVP très large, sans utilisateur à ce jour | Élevé | Test réel dès L3, avant les lots suivants |
| Synchronisation hors ligne | Élevé | Prototype au début de L3, écritures idempotentes |
| Adoption sur le terrain | Élevé | « Ma journée » très simple, essai avec de vrais chefs de chantier |
| Règles légales de paie et de facturation mal comprises | Élevé | Expert-comptable tunisien avant L2 et L8 |
| Fiabilité de la saisie vocale en tounsi | Moyen | Prototype avant engagement |
| Coût du stockage des photos | Moyen | Compression à l'envoi, suivi de la consommation dès L0 |
| Le périmètre grossit encore avec la revue du 4 décembre (L1b, L3b, intervenants) | Élevé | Essai réel dès maintenant ; ne construire de L3b que ce que le premier chantier réclame |
| Le bordereau arrive tard et force à reprendre le modèle des tâches | Élevé | L1b juste après les matières, avant que les données s'accumulent |
| Formules contractuelles (pénalités, retenues) mal comprises | Moyen | Ingénieur-conseil consulté avant L3b et L8 (question 11 de `02`) |
| L'IA lit ou rédige faux (quantité mal lue, clause inventée) | Élevé | Brouillon toujours validé par une personne ; jeu d'essai et taux d'erreur mesuré avant ouverture ; aucune référence de texte hors des données du chantier |
| Coût de l'IA qui dérape avec l'usage | Moyen | Coût suivi par entreprise et par fonction dès le socle ; quota (question 13 de `02`) |
| Confidentialité des données envoyées au fournisseur d'IA | Moyen | Activation explicite par entreprise, mention dans les conditions d'utilisation |
| Limites des offres gratuites d'hébergement | Moyen | Surveillance, budget d'hébergement à prévoir avant le premier client |

## 5. Après le MVP

- Analyse approfondie des photos de chantier par l'IA, au-delà de la lecture de documents.
- Détection des défauts d'exécution à partir des plans.
- BIM et métrés sur plans, suivi GPS des engins, signature électronique.
- Intégrations comptables directes.
- Offre commerciale à définir.
