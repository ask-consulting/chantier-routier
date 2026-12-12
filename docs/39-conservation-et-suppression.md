# 39 — Conservation des données et suppression d'un compte

*Note de conception du 12 décembre 2026. Documentation seulement : le code vient après la
validation du tech lead et les réponses du PO (§9).*

Chantia promet deux choses sur www.chantia.tn et dans l'application
([`32`](32-confidentialite-des-magasins.md)) :

1. **Supprimer un compte** sur demande, sous 30 jours.
2. **Garder les données d'une entreprise 3 ans** après la fin de son utilisation, puis les rendre
   anonymes.

Cette note dit comment le serveur les tient, table par table.

## 1. Les décisions

| Sujet | Décision | Par qui |
|---|---|---|
| Durée | 3 ans après la fin d'utilisation, puis **anonymisé, pas effacé** | PO, 2026-12-11 |
| Suppression d'un compte | sur demande, sous 30 jours, identité vérifiée par l'e-mail du compte | PO, 2026-12-11 |
| Ce que la personne a saisi | reste dans les registres de l'entreprise, sans son nom | PO, 2026-12-11 |
| Décompte signé | garde la date et l'identifiant du compte, pas le nom | PO, 2026-12-11 |
| **Point de départ des 3 ans** | une date de fin **enregistrée à la main** (§4.1) | **provisoire**, au PO |
| Texte saisi librement | **effacé**, jamais trié (§4.2) | **provisoire**, au PO |
| Accident du travail | la règle générale ([`36`](36-securite-hse.md) §8) | **provisoire**, avis juridique |

**Priorité.** La suppression d'un compte peut être demandée dès la première vraie entreprise.
L'anonymisation automatique ne servira pas avant 2029. La première passe donc devant.

## 2. Supprimer un compte

### 2.1 La demande

1. La personne écrit à contact@chantia.tn depuis l'adresse de son compte. La page
   « Supprimer son compte » le dit déjà.
2. On lui répond à cette adresse. Sa réponse confirme la demande : c'est la seule preuve
   d'identité demandée. Jamais de mot de passe ni de pièce d'identité.
3. Une personne autorisée par le PO lance la commande, puis confirme par e-mail. Cet e-mail part
   **avant** l'effacement de l'adresse.

| Cas | Réponse |
|---|---|
| Elle n'a plus accès à son e-mail | Un administrateur de son entreprise confirme la demande. |
| Elle a un compte dans plusieurs entreprises | La demande vaut pour la **personne** : tous ses comptes. Pour quitter une seule entreprise, l'administrateur désactive le compte. |
| Elle est le seul administrateur | La commande refuse : l'entreprise nomme d'abord quelqu'un, ou met fin à son utilisation (§4.1). Le délai de 30 jours court quand même : on le lui dit dès la première réponse. |
| Elle a des dépenses non remboursées | La commande l'affiche et continue. L'entreprise est prévenue : la ligne reste due, sans nom. |
| C'est un ouvrier sans compte | Sa fiche appartient à son employeur : on lui transmet la demande. Ses jours et sa paie restent jusqu'au §4. |

### 2.2 Ce que fait la commande

`pnpm account:erase <e-mail>` affiche ce qu'elle va faire, en nombres par table, sans rien changer,
et donne un code. `--confirm <code>` l'exécute, en **une seule transaction**. **Aucune route** ne
l'appelle.

- **L'affichage à blanc est obligatoire.** Le code résume ces nombres : s'ils ont changé depuis, la
  commande refuse et demande un nouvel affichage.
- **Elle agit sur la base hébergée : le PO donne son accord à chaque demande**, après avoir lu
  l'affichage. Un accord ne vaut pas pour la demande suivante.

| Table | Ce qui se passe |
|---|---|
| `people` | supprimée : e-mail, nom, langue, mot de passe |
| `app_users` | tous ses comptes supprimés, avant la personne |
| `refresh_tokens`, `invitations` reçues | supprimées avec le compte (déjà en cascade) |
| `user_accesses`, `user_access_worksites` | supprimés par la commande : aucune clé vers le compte |
| `invitations` envoyées | l'auteur passe à NULL (clé existante) |
| Auteur lu dans l'annuaire : `payroll_months`, `payroll_line_validations`, `activity_events`, déclarations HSE, leurs versions, leurs suites et leurs clôtures, causeries, sous-traitance | l'identifiant passe à NULL (clé existante) ; l'écran n'affiche plus de nom |
| Identifiant seul, sans clé : pointages validés, commandes, réceptions, quantités saisies, budgets, changements de tarif, marché, `files` | l'identifiant reste et ne mène plus à personne |
| Nom recopié, table modifiable : `expenses`, `control_checks`, `journal_days`, `journal_entries`, `timesheet_corrections`, `quantity_corrections`, `dao_imports`, `assistant_consents` | le nom devient « — », sur les lignes de ce compte seulement. Aucune migration. |
| Nom recopié, table figée : `material_consumptions`, `expense_reimbursements`, `task_completions`, `measurement_statements` | la colonne du nom disparaît, il se lit dans l'annuaire (§5) |
| `workers` | la fiche reste : c'est un registre de l'employeur, pas un compte |

**Un texte libre peut citer la personne** (« vu avec Sami »). Il reste à l'entreprise jusqu'au §4 :
on ne sait pas le trouver de façon sûre. La réponse envoyée à la personne le dit.

**Un téléphone encore connecté** au compte supprimé reçoit 401 à sa requête suivante : sa connexion
n'existe plus, et l'API le vérifie à chaque requête. Ses envois en attente ne partent donc jamais.
Ils restent sur le téléphone pour ce seul compte, 7 jours au plus, ou jusqu'à ce que la personne
quitte le compte. La réponse envoyée à la personne lui dit d'envoyer ce qui attend **avant**.

### 2.3 La trace

Une table `identity.erasures` garde la sorte (`account` ou `organization`), l'identifiant effacé,
le jour de la demande et le jour où c'est fait. Ni nom, ni e-mail. Elle sert à deux choses :

- prouver le délai de 30 jours ;
- **refaire les effacements après la restauration d'une sauvegarde**, qui ramènerait le compte.

**La restauration.** La table est elle-même dans la sauvegarde : elle revient sans ses dernières
lignes. La liste à jour est donc aussi **dans le stockage privé des fichiers**, hors de la base : la
commande y écrit un objet par effacement (`erasures/<identifiant>.json`, avec les mêmes champs)
juste avant de valider sa transaction. La personne qui restaure la base, avec l'accord du PO, lance
`pnpm erasures:replay` **avant de rouvrir l'API**. La commande lit ces objets et refait ce qui
manque.

## 3. Ce que d'autres gardent

| Où | Quoi | Règle |
|---|---|---|
| Téléphone | ce qui attend le réseau | 7 jours au plus, effacé en quittant le compte |
| Brevo | journal des e-mails envoyés | durée à lire dans le compte, par le PO |
| Suivi des erreurs | 30 jours ([`18`](18-suivi-des-erreurs.md)) | rien à faire |
| Render | journaux techniques | durée à lire dans le compte, par le PO |
| Supabase | sauvegardes de la base | durée à lire dans le compte, par le PO, puis §2.3 |
| `access_requests` | téléphone laissé sur le site | effacé après 12 mois par la purge quotidienne (**provisoire**) |

## 4. Trois ans après la fin d'utilisation

### 4.1 Le point de départ

`organizations` gagne trois dates :

| Colonne | Sens |
|---|---|
| `ended_on` | dernier jour d'utilisation |
| `anonymise_on` | jour prévu : `ended_on` + 3 ans |
| `anonymised_at` | posée quand tout est fini, fichiers compris |

**Décision provisoire : la fin est enregistrée à la main**, sur un message de l'entreprise ou à la
fin de son contrat. Rien ne la déduit seul, car l'opération ne se défait pas. Une entreprise dont
personne ne s'est servi depuis 12 mois est signalée au PO, qui la contacte.

- Enregistrer la fin désactive les comptes. L'entreprise est prévenue avant, et prend ses exports.
- Si elle revient avant l'échéance, la date est effacée et ses comptes sont réactivés.
- Elle est prévenue une dernière fois 30 jours avant l'échéance.
- **Une entreprise qui demande l'effacement de toutes ses données** (la page le propose) suit le
  même chemin, avec `anonymise_on` sous 30 jours au lieu de 3 ans.

**Les pièces comptables.** La
[loi 96-112, article 25](https://www.cmf.tn/sites/default/files/pdfs/reglementation/textes-reference/loi_96-112_301296_fr.pdf)
impose à l'entreprise de les garder dix ans au moins. Nous comprenons que c'est son obligation, pas
celle de Chantia, qui n'est pas son archive : **à confirmer par le juriste**. Le message de fin
d'utilisation doit le lui dire, pour qu'elle prenne ses exports.

### 4.2 La règle

- **Effacé** : tout ce que quelqu'un a écrit (noms, téléphones, e-mails, adresses, libellés,
  notes, motifs), toute photo et tout fichier, la position d'un chantier.
- **Gardé** : les nombres, les montants, les dates, les unités et les codes choisis dans une liste.
- **L'entreprise elle-même perd son nom.** Sans lui, un montant ou une date ne mène à personne.

On ne trie pas les textes : un libellé de tâche peut contenir un nom. Une colonne qui ne peut pas
être vide reçoit « — » ; une colonne qui doit être unique reçoit l'identifiant de sa ligne. Les
empreintes de contenu (`request_digest`) sont effacées aussi : celle d'un texte court permettrait
de le retrouver par essais.

### 4.3 Table par table

| Tables | Effacé | Gardé |
|---|---|---|
| `organizations` | nom, raison sociale, matricule fiscal, adresse, téléphone, e-mail | devise, dates |
| `app_users`, `people`, accès, invitations | les comptes ; la personne si elle n'a pas d'autre entreprise | rien |
| `workers` | nom, qualification | mode et montant de paie |
| `clients`, `client_contacts`, `suppliers` | contacts supprimés ; le reste vidé | la sorte de client |
| `worksites` | nom, adresse, position | dates, état |
| `worksite_tasks`, marché, plans et profils de l'entreprise, matériaux propres | libellés, numéros d'appel d'offres | dates, avancement, quantités, prix |
| `timesheets`, affectations | rien d'autre que l'auteur | jours, heures, présence |
| `quantity_entries`, `material_consumptions` | note | quantités, dates |
| Corrections (pointage, quantité, tarif) | motif, auteur | avant, après, date |
| `expenses`, `expense_reimbursements` | libellé, motif, justificatif | montant, date, catégorie |
| Commandes, réceptions, sous-traitance | notes, motifs, libellés, numéro et photo du bon | quantités, montants, dates |
| `journal_entries`, `journal_days` | les notes et leurs photos supprimées ; le motif d'intempérie | météo, jour |
| `control_checks` | commentaire, photos | résultat, date |
| `activity_events` | toutes les lignes | rien |
| `dao_imports`, `dao_import_files` | toutes les lignes et leurs fichiers | rien |
| `equipment`, `equipment_assignments` | notes, numéros de parc, de série et d'immatriculation | type, dates, tarifs |
| `files` | toutes les lignes et leurs fichiers, quand plus rien ne les cite | rien |

**La paie close**
- `payroll_month_lines` : le nom de l'ouvrier est vidé. Les heures et les montants restent.
- `payroll_month_lump_sums` : le libellé de la tâche et le nom du chantier sont vidés.
- `payroll_line_validations` : le motif est vidé.
- Avant l'échéance, rien ne bouge : la suppression d'un compte ne change pas un bulletin.

**Les décomptes signés** : les motifs, le nom du signataire et les notes des lignes sont vidés.
Les quantités, les dates et l'état restent.

**La sécurité** (déjà conçu dans [`36`](36-securite-hse.md) §7)
- Déclarations : la description, le lieu, les mesures et les motifs sont vidés. **Les versions, les
  victimes et les photos sont supprimées.** La sorte, la gravité et la date restent.
- Causeries : le sujet libre et les notes sont vidés, la feuille signée et les participants sont
  supprimés. Le sujet choisi dans la liste et le jour restent.
- Actions : le texte et le motif de retrait sont vidés, l'échéance et l'état restent. La clôture perd
  son motif et garde sa date.
- La photo d'une feuille signée : la causerie la lâche, et **la purge quotidienne** des fichiers que
  rien ne cite l'efface ensuite (testé). La tâche du §4.5 n'a pas à le faire elle-même.

### 4.4 Les tables figées

Un déclencheur interdit de modifier ces lignes. L'exception suit le modèle de la HSE.

- Une fonction `anonymising_organization(org)` est vraie **à deux conditions** : le réglage local à
  la transaction nomme cette entreprise, **et** son `anonymise_on` est passé. La date est lue en
  base : une commande lancée trop tôt est refusée.
- Chaque déclencheur compare toute la ligne sauf les colonnes prévues, et exige que celles-ci
  soient vides ou « — ». Il n'autorise la suppression que pour les tables dites supprimées.
- `purging_organization` ne change pas : elle reste réservée à la démonstration.
- Seule la tâche de conservation pose ce réglage. Un test cherche son nom dans le code.

### 4.5 La tâche

1. Chaque nuit, après la purge quotidienne, **une entreprise au plus**, sous un verrou sur sa ligne.
2. Une transaction en SQL vide et supprime selon le §4.3. Pour la sécurité, elle **verrouille la
   déclaration avant ses suites et sa clôture**, comme l'API : une suite ajoutée au même moment est
   vidée avec les autres, ou refusée. Après, l'API refuse toute suite et toute clôture sur une
   déclaration anonymisée (409 `stale`).
3. Puis les fichiers : tout ce qui est sous `org/<entreprise>/`. C'est le préfixe de tous les
   fichiers, DAO compris.
4. `anonymised_at` n'est posée que lorsque ce préfixe est vide. Une coupure reprend la nuit suivante
   là où elle s'est arrêtée.
5. Le journal technique dit des nombres, jamais un nom.

**À faire avant elle** : l'API refuse aussi de corriger ou d'annuler une déclaration anonymisée. Une
correction y remettrait un texte et des noms après l'effacement.

Elle est livrée **éteinte** : elle liste ce qu'elle ferait. Le PO l'allume après avoir lu un premier
essai sur une entreprise fictive.

## 5. Découpage en PR

| # | Contenu | Migration | Classe |
|---|---|---|---|
| 1 | Cette note | — | — |
| 2 | `material_consumptions`, `expense_reimbursements`, `task_completions` : nom lu dans l'annuaire | oui | modifie des données et une règle |
| 3 | `measurement_statements` : même chose, option choisie par le PO | oui | modifie des données et une règle |
| 4 | `identity.erasures`, les commandes `account:erase` et `erasures:replay` | oui | ajoute seulement |
| 5 | `access_requests` effacées après 12 mois | non | — |
| 6 | Dates de fin sur `organizations`, commande de fin d'utilisation, signalement à 12 mois | oui | ajoute seulement |
| 7 | `anonymising_organization` et les exceptions des déclencheurs | oui | modifie une règle |
| 8 | La tâche, éteinte, et l'effacement des fichiers par préfixe | non | — |

- **Les PR 2 à 4 sont à finir avant l'essai avec une vraie entreprise.**
- Une seule migration ouverte à la fois. Les PR 2 à 4 viennent après la paie B (tech lead,
  12 décembre 2026) ; les PR 6 à 8, après le MVP.
- Dans les PR 2 et 3, le nom de l'auteur peut devenir `null` dans le contrat : à convenir avec le web et le mobile
  avant de pousser. Ils savent déjà afficher une ligne sans nom, dans le fil d'activité par exemple.
- Les PR 4, 7 et 8 passent par la sécurité.

## 6. Les tests

1. **Aucune colonne oubliée.** Un test lit la liste des colonnes de la base et exige que chacune
   soit classée : gardée, vidée ou supprimée. Une colonne ajoutée plus tard sans classement fait
   échouer la CI. C'est ce test qui tient la promesse dans le temps.
2. **Aucune trace.** Une entreprise est remplie avec un mot unique dans chaque texte. Après la tâche,
   ce mot n'est plus nulle part en base, ni son fichier dans le stockage.
3. **Les totaux ne bougent pas** : la somme des paies et des dépenses est la même avant et après.
4. **Rien ailleurs** : une deuxième entreprise est identique, ligne à ligne.
5. **Trop tôt** : avec le réglage posé et une date à venir, la base refuse. Pour chaque déclencheur,
   changer une colonne de plus est refusé.
6. **Coupure** entre la base et les fichiers : la nuit suivante finit le travail.
7. **Suppression d'un compte** : ce qu'il a saisi se relit par HTTP, sans son nom ni son e-mail. Un
   compte de la même personne dans une autre entreprise est supprimé aussi. Le seul administrateur
   est refusé, et rien n'est écrit.
8. **Téléphone encore connecté** : avec le jeton d'avant, une écriture en attente reçoit 401 et rien
   n'est écrit ; le renouvellement de la connexion est refusé aussi.
9. **Nombres changés** : une dépense ajoutée entre l'affichage et `--confirm` fait refuser la commande.
10. **Restauration** : le compte et sa ligne `erasures` remis en base, `erasures:replay` efface le
    compte à nouveau ; lancée deux fois, elle ne change rien.

## 7. Ce que les pages publiques devront dire

À changer avec les PR, jamais avant :

- « pièces comptables : prenez vos exports avant de partir » (§4.1) ;
- un texte qui cite une personne reste à l'entreprise jusqu'à l'échéance (§2.2) ;
- les déclarations d'accident sont gardées comme preuve, puis rendues anonymes
  ([`36`](36-securite-hse.md) §8).

## 8. Hors de cette note

- L'envoi à une personne d'une copie de ses données : fait à la main, sur demande.
- Un bouton « supprimer mon compte » dans l'application. À revoir avant la publication dans les
  magasins, qui peuvent le demander.

## 9. Questions

**Au PO**

| Question | En attendant |
|---|---|
| À quoi servent les données gardées après 3 ans ? Si à rien, **tout effacer** serait plus simple et plus sûr. Je le recommande. | anonymiser, comme décidé |
| La fin d'utilisation est-elle bien une date enregistrée à la main ? | oui (§4.1) |
| L'entreprise garde-t-elle une lecture seule après sa fin ? | non, elle prend ses exports avant |
| Qui lance la commande, et depuis quelle machine ? | le PO, ou une personne qu'il nomme |
| 12 mois pour le téléphone laissé sur le site ? | oui |

**Au juriste** (la loi 2004-63 n'a pas été relue pour cette note)

- Les 3 ans et les 30 jours conviennent-ils ?
- Les dix ans de l'article 25 pèsent-ils seulement sur l'entreprise ?
- Des jours et des montants sans nom, ni entreprise, ni chantier, sont-ils bien anonymes ?
- Combien de temps garder la preuve d'un accident du travail ?
