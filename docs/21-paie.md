# Paie complète (note d'écrans, avant contrat)

> Statut : **proposition**, à relire par le back, le mobile et le tech lead. Références : `02` §3.5, §5 et §7 (questions 3 et 4), et le ticket #203 (avances, et argent avancé de sa poche).
>
> Cette note part des écrans, sur le patron de `20`. Pour chaque chiffre affiché, elle dit d'où il vient dans ce qui existe, ce qui manque, et qui a le droit de le voir. Le back écrira ensuite la partie contrat.
>
> **Limite posée par `02` §7, question 4** : les règles légales (CNSS, retenue à la source, convention collective du BTP) sont « à établir avec un expert-comptable tunisien avant de construire le calcul ». Cette note **ne code aucun taux légal**. Elle prépare la place des charges, avec un **coefficient de charges paramétrable** (`02` §3.5), et liste ce que l'expert doit trancher (section « À faire confirmer »).

## Principes

1. **Le passé ne bouge pas** (`02` §1.3) : chaque jour garde le mode de paie et le taux figés à son enregistrement (`timesheets.pay_mode`, `rate`). Une augmentation ne réécrit rien. La paie d'un mois se calcule sur ces jours, jamais aux taux d'aujourd'hui.
2. **Ce qui est dû n'est pas ce qui coûte.** Le **coût** (docs/20) compte un forfait à la tâche au prorata de l'avancement ; ce qui est **dû** à l'ouvrier le compte à la validation de la tâche (`02` §7, question 3, recommandation retenue).
3. **Les calculs purs vont dans `packages/shared`** (`pay/`), comme `dayCost` et `monthPay` aujourd'hui. L'API calcule, le web et le mobile affichent. **Aucun client ne calcule une paie.**
4. **Un mois de paie se clôt.** Une fois clos, il ne change plus : une correction de pointage arrivée ensuite passe en régularisation sur le mois suivant, avec son motif. C'est la règle des journées closes du journal (`19`).
5. **Montants entiers**, en millimes.

## Ce qui existe déjà

| Élément | Où | État |
| --- | --- | --- |
| Mode de paie **par ouvrier et par tâche** (heure, jour, tâche) | `task_workers` (tâche), `worksite_workers` (chantier sans tâche) | en place |
| Historique des taux, avec date d'effet, motif et auteur | `worker_rate_changes`, `rateOn` | en place |
| Taux et mode **figés sur chaque jour pointé** | `timesheets.pay_mode`, `rate` | en place |
| Coût d'un jour : heures × taux, ou taux journalier au prorata des heures sur `HOURS_PER_DAY` (8) ; 0 pour un jour à la tâche | `dayCost` | en place |
| **Montant du mois d'un ouvrier sur un chantier**, et nombre de jours payés à la tâche, hors total | `monthPay`, route `GET /worksites/:id/workers/:id/attendance` (#189), écrans web (#209) et mobile (#190) | en place, sous `payroll:read` sur toute l'entreprise (`budget:read` seul ne le montre plus) ; chaque jour porte ses heures et ses heures au-delà de la journée normale |
| Pointage validé, et corrections tracées avec leur motif | `timesheets.validated_at`, `timesheet_corrections` | en place |
| Dépense `advance` (avance sur paie), et `paid_from: own_pocket` (payé de sa poche) | `expenses` | saisies, **sans effet sur la paie** (#203) |
| Lien entre un compte et un ouvrier | `app_users.worker_id` | en place |

## Ce qui manque

1. **Le mois de paie d'un ouvrier, tous chantiers réunis.** Aujourd'hui, le montant n'existe que par chantier.
2. **Les heures au-delà de la journée normale et leur majoration.** `HOURS_PER_DAY` vaut 8 pour tous, et rien ne distingue une heure supplémentaire.
3. **Le forfait à la tâche dans ce qui est dû** : il est compté 0 par jour, et rien ne le fait apparaître à la validation de la tâche.
4. **Les avances** (#203) : à qui elles sont versées, et leur déduction du mois.
5. **L'argent avancé de sa poche** (#203) : ce qui reste à rendre à la personne, et comment on le lui rend.
6. **Le relevé du mois** (le « bulletin ») et l'**export pour le comptable**.
7. **La charge salariale** : coefficient de charges, puis les règles légales confirmées.
8. **La paie dans le coût du chantier** : la ligne des charges, à côté de la main-d'œuvre (docs/20).

## Les écrans

### 1. La paie du mois (tous chantiers)

Hors chantier, dans **Paramètres › Paie** (`/settings/payroll`), sous **`payroll:read`** (nouvelle permission, voir Droits). Le mois et l'ouvrier sont dans l'adresse (`?month=YYYY-MM&worker=<id>`), pour qu'un mois ou un relevé s'envoie en lien.

*Décision du 2026-12-07, validée par le tech lead (#295)* : la paie se lit pour toute l'entreprise. Elle n'a donc rien à faire dans le menu principal, qui ne liste que les sections du chantier courant. Elle va dans Paramètres, à côté de la vue direction (docs/20).

- **Une ligne par ouvrier actif** ayant travaillé dans le mois, avec :
  - jours présents, heures, heures au-delà de la journée normale ;
  - **brut** : jours à l'heure et au jour, plus les forfaits des tâches validées dans le mois ;
  - **avances** déduites ;
  - **net à payer** ;
  - l'état : à vérifier, ou clos.
- **Avant la clôture**, l'écran signale ce qui fausse le mois :
  - jours non validés ;
  - jours sans taux ;
  - jours à la tâche sur une tâche non validée (dus plus tard).

  Chaque signal mène là où le corriger.
- **« Clore le mois »**, sous `payroll:manage` : fige les montants. Une correction de pointage arrivée ensuite apparaît en **régularisation** sur le mois suivant.
- **Export pour le comptable** (`02` §3.5) : un fichier par mois, une ligne par ouvrier, avec les colonnes que l'expert-comptable demandera (question 7). Provisoirement : CSV.

### 2. Le relevé d'un ouvrier pour le mois

Ouvert depuis la ligne de la paie du mois.

- **Chantier par chantier, puis tâche par tâche** : jours, heures, mode, taux figé et montant.
- **Les forfaits validés** dans le mois.
- **Les avances**, avec leur date et la personne qui les a versées.
- **Le net**, et les régularisations.
- **Imprimable.** Ce n'est **pas un bulletin de paie légal** tant que l'expert n'a pas validé son contenu : l'écran le dit (« relevé », pas « bulletin »).

### 3. Les avances et l'argent avancé (#203)

- **Avance** : la dépense de type `advance` gagne un champ **`workerId`**, obligatoire pour une nouvelle avance (l'ouvrier qui la reçoit). Les avances déjà saisies n'en ont pas : elles restent hors paie, et l'écran les signale. Elle est déduite du net du mois où elle est versée. Une avance plus grande que le net laisse un **reste dû par l'ouvrier**, reporté sur le mois suivant et affiché.
  - Côté coût du chantier, elle reste exclue (docs/20, question 2), puisque le pointage la paie déjà.
  - **Étape C (décision provisoire du tech lead)** : `workerId` est d'abord **facultatif**. Il devient obligatoire pour une nouvelle avance (400 `expenses.errors.workerRequired`, code déclaré dès le contrat) quand le web et le mobile l'envoient. Jusque-là, une avance sans ouvrier reste hors paie, comme les anciennes. **Pas avant 7 jours** après la sortie de la version mobile qui envoie `workerId` (remarque du mobile) : sinon, les avances déjà en file sur un téléphone, ou envoyées par une ancienne version, tomberaient en 400 définitif.
  - L'ouvrier est **rattaché à ce chantier**, aujourd'hui ou avant, actif ou non : rattaché au chantier ou à l'une de ses tâches, ou pointé sur ce chantier (un rattachement retiré ne laisse que ses pointages). Ainsi, on peut verser une avance à quelqu'un qui vient de partir. Un ouvrier jamais rattaché au chantier, celui d'une autre entreprise, un id inconnu, ou un `workerId` sur un autre type de dépense reçoivent tous le **même 400 `invalid`**, champ `workerId`, et rien n'est écrit. Sans cette règle, viser un ouvrier par son id dirait s'il existe (règle du tech lead).
  - Le sélecteur lit `GET /worksites/:worksiteId/expenses/workers` sous `expense:record` : `{ id, name }` des ouvriers actifs de l'équipe du chantier, plus le métier (`qualification`) de ceux qui portent le même nom, et `alike` pour celui que son métier ne distingue pas (`tellApart`). Le métier n'est jamais recopié dans la dépense. Le chef qui verse l'avance n'a pas `worker:read`.
  - **Le mois d'une avance** est celui de `spentOn`, pris comme un jour du calendrier, sans conversion de fuseau. Les avances annulées ne comptent pas. Un ouvrier qui n'a qu'une avance dans le mois, sans aucun jour, a quand même sa ligne, avec un reste dû.
  - **Une dépense ne se modifie pas** : elle s'annule et se ressaisit. Changer l'ouvrier d'une avance reste donc **hors périmètre jusqu'à D** ; une fois le mois clos, une avance ne bouge plus.
- **Argent avancé de sa poche** (`paid_from: own_pocket`) : un **solde par personne**, ce que l'entreprise lui doit. On le règle de deux façons :
  - par la **caisse du chantier**, avec une écriture de remboursement (qui, combien, quand) ;
  - par la **paie**, si la personne est aussi un ouvrier (compte lié à un ouvrier, `app_users.worker_id`) : ajouté à son net.
- **Écran « À rembourser »**, sous `expense:manage` : les soldes par personne et le bouton « Rembourser ».

### 4. La paie dans le coût du chantier

Elle complète le tableau de bord du chantier de docs/20, sous `budget:read`.

- La ligne **main-d'œuvre** reste la somme des jours (`dayCost`), plus le forfait au **prorata de l'avancement** (question 3 de `02`).
- Une ligne **« charges »** : main-d'œuvre × coefficient de charges de l'entreprise. Tant que le coefficient n'est pas réglé, la ligne indique « coefficient non réglé », et pas 0.
- **Jamais de détail par ouvrier dans le coût** : le relevé et la paie du mois sont les seuls endroits qui le montrent (docs/20, Droits).

### 5. Réglages de la paie

Dans Paramètres › Entreprise, sous `payroll:manage`.

- **Coefficient de charges** : un seul, en pour cent, sans valeur par défaut (question 5).
- **Journée normale**, en heures (8 provisoirement), et **semaine normale**.
- Les **majorations** des heures au-delà, désactivées tant que l'expert ne les a pas confirmées (question 2).

## Les droits : qui voit les salaires

- **`budget:read` sur un chantier** : les montants de **ce chantier** seulement. C'est le cas d'aujourd'hui : le montant du mois sur la fiche de l'ouvrier, et le coût de la main-d'œuvre.
- **La paie du mois et le relevé** rassemblent **tous les chantiers** d'un ouvrier. Ils demandent une permission d'entreprise, **`payroll:read`**, et non `budget:read` sur chaque chantier. Sinon, une personne qui ne voit que deux chantiers verrait un net qui comprend les autres.
  - Provisoirement, seul l'**admin** a `payroll:read` et `payroll:manage`.
  - Le conducteur garde `budget:read` sur ses chantiers.
- **`payroll:manage`** : clore un mois, régler le coefficient et la journée normale.
- **Deux permissions d'entreprise, sans portée par chantier** (relecture du back) : un profil limité à certains chantiers ne peut pas porter `payroll:read` ni `payroll:manage`. L'enregistrement d'un tel profil est refusé, avec un test.
- **Règle de non-fuite** : la paie du mois et le relevé ne regardent **que** `payroll:read`, jamais un cumul de `budget:read`. Un test d'intégration le vérifie : une personne qui a `budget:read` sur tous les chantiers, mais pas `payroll:read`, reçoit 403.
- **Le chef de chantier** ne voit aucun montant de paie, comme aujourd'hui.
- **L'ouvrier d'une avance** (`workerId`, `workerName`) se lit avec la dépense, sous le droit de lecture des dépenses du chantier (`expense:read`, ou son auteur), et **non sous `payroll:read`** : l'avance est déjà une dépense visible de ce chantier, avec son montant. Seuls la paie et le relevé, qui rassemblent tous les chantiers, demandent `payroll:read`.
- **L'ouvrier** ne voit pas sa paie dans cette étape (question 6).
- **Les intervenants extérieurs** : rien, jamais (`02` §5).
- **Le mobile** : rien de financier dans cette étape (même décision que docs/20), avec **une exception, déjà en place** : la fiche de l'ouvrier (#190) montre le montant du mois sur un chantier, seulement sous `budget:read` sur ce chantier. Ce montant est **lu en ligne seulement, jamais gardé** sur le téléphone.
- **L'exception historique au principe de docs/20** (« jamais une réponse unique avec des champs masqués selon le rôle ») : la route du mois d'un ouvrier (`GET /worksites/:id/workers/:id/attendance`, #189) renvoie `pay` ou non selon le droit (`withPay`, dans `attendance.controller`). Elle reste telle quelle, mais **aucune nouvelle route ne la prend pour modèle** : la paie du mois et le relevé ont leurs propres routes, sous `payroll:read`.
- **Hors réseau** : aucun montant de paie n'est gardé sur un appareil (docs/20, Droits).

## Contrat (back, décembre 2026)

Le contrat partagé est dans `packages/shared/src/interfaces/payroll.interface.ts` (types, routes et codes d'erreur), et les calculs purs dans `shared/pay`.

**Droits.**

- `payroll:read` et `payroll:manage` sont des **privilèges d'entreprise** (`COMPANY_PRIVILEGES`). `payroll:read` est la **seule lecture** de cette liste. Il y entre explicitement, parce que la paie rassemble tous les chantiers d'un ouvrier.
- Un profil qui en porte un ne se donne que sur **tous les chantiers**, et seulement par un administrateur.
- Un accès limité à une liste de chantiers est refusé à l'enregistrement (400 `access.errors.companyWideProfile`). Si une ligne en base le porte quand même, l'autorisation le retire.
- **Non-fuite** : `budget:read` sur tous les chantiers sans `payroll:read` donne 403 sur chaque route de la paie. Un test d'intégration le vérifie.

**Le taux d'un ouvrier**, celui de sa fiche, est de la paie (décision du tech lead) :

- `GET /workers` et `GET /workers/:id` ne l'envoient plus, quels que soient les droits de l'appelant. Le principe de docs/20 s'applique : une route à part plutôt qu'un champ masqué selon le droit. `IWorker.hourlyRate` reste dans le type, marqué déprécié, le temps que le web passe à la nouvelle route. Il sera retiré à l'étape suivante.
- `GET /payroll/rates` (`payroll:read`) renvoie `IWorkerRate[]` : tous les ouvriers non supprimés, actifs ou non, triés par nom. `null` veut dire « à fixer ». Un ouvrier absent de la liste n'est pas un ouvrier de l'entreprise.
- `GET /workers/:id/rate-history` passe sous `payroll:read`. L'historique couvre tous les chantiers ; un chantier que l'appelant ne voit pas reste nommé par son seul identifiant.
- Fixer un taux (`hourlyRate` à la création ou en `PATCH`) demande `payroll:manage`. Sans ce droit : 403 `form.errors.rateNeedsPayroll`.
- Le taux de la fiche proposé par défaut à l'affectation d'une tâche ou d'un chantier ne revient qu'à qui a `payroll:read`. Les autres donnent un taux, sous `budget:read` sur ce chantier, ou on le leur demande.
- Une fois copié sur une ligne d'équipe (tâche ou chantier), ce taux devient le taux de ce chantier : il est lisible sous `budget:read` de ce chantier, et c'est voulu. La paie protège le taux de la fiche et l'historique tous chantiers, pas le coût d'un chantier.

**Le mois de paie** :

- `GET /payroll/:month` : `IPayrollMonth`, avec `unassignedAdvances` pour les avances anciennes sans ouvrier.
- `GET /payroll/:month/workers/:workerId` : `IPayStatement`.
- `POST /payroll/:month/close` (`payroll:manage` et `payroll:read`, sur toute l'entreprise) :
  - 409 `payroll.errors.notReady` : mois pas fini, mois précédent ouvert, jours non validés ou sans taux, ou un autre mois clos entre la lecture et le verrou ;
  - 409 `payroll.errors.alreadyClosed` si le mois est déjà clos.
- Un mois mal formé ou pas encore commencé : 400 `payroll.errors.invalidMonth`.
- Le montant se calcule toujours sur le taux **figé sur la journée** (`timesheets.rate`), jamais sur celui de la fiche. Le mois est celui de l'horloge du chantier (Africa/Tunis).
- `payroll:read` montre le **nom de tous les chantiers et de toutes les tâches** du relevé, même ceux que l'appelant ne voit pas autrement (décision du tech lead) : c'est un privilège de toute l'entreprise, et payer quelqu'un demande de savoir où il a travaillé. L'historique des taux, qui ne nomme un chantier invisible que par son identifiant, pourra s'aligner plus tard.
- Une ligne du relevé porte `validated` : les jours non validés y figurent avec leur montant, mais n'entrent pas dans le brut. Un jour présent sans mode de paie a `payMode: null` et un taux nul ; il compte 0.
- **Première étape (lecture seule)** : avances et remboursements d'un ouvrier, report et régularisations valent 0, et `closedAt` vaut `null`, tant que les étapes suivantes ne les apportent pas (ouvrier sur une avance, mois clos). Les forfaits sont payés depuis la deuxième étape (question 3). `pendingLumpSumTasks` compte les tâches au forfait pointées dans le mois et pas encore à 100 %, ainsi que celles qui sont validées mais dont le montant n'est pas connu.
- Les calculs et la table `payroll_months` arrivent avec l'API du mois.

## Étape E : remboursements (décisions du tech lead, 7 décembre 2026)

Le contrat est dans `packages/shared/src/interfaces/reimbursement.interface.ts`. Il précise §3 (« Argent avancé de sa poche ») et la question 9.

**À qui l'entreprise doit de l'argent.**
- Une dépense `own_pocket` non annulée est due à **celui qui l'a saisie** (`recorded_by_id`) : celui qui saisit la dépense est celui qui l'a payée.
- Les anciennes dépenses `own_pocket` sans auteur ne sont dues à personne de connu. L'écran les compte à part (`unattributed`), comme les avances d'avant l'étape C.
- **Solde d'une personne** = ses dépenses `own_pocket` non annulées − ses remboursements non annulés. Les **premières dépenses sont remboursées d'abord** : `since` est la date de la plus ancienne dépense que les remboursements ne couvrent pas encore. Il peut devenir négatif si une dépense est annulée après son remboursement : on l'affiche tel quel, sans rien faire d'automatique.
- Une personne supprimée, ou dont le compte a été désactivé, garde son solde et reste remboursable à la main (`hand`).

**Portée : toute l'entreprise.**
- Lire demande `payroll:read` sur toute l'entreprise. Rembourser ou annuler demande `payroll:manage` **et** `payroll:read` sur toute l'entreprise, comme la clôture.
- Il n'y a pas de vue par chantier sous `expense:manage` dans E. Une vue filtrée par chantier pourra venir après.
- La lecture de son propre solde par l'intéressé (un chef qui veut savoir ce qu'on lui doit) n'est pas dans E. C'est une évolution prévue, pour le mobile.

**Les routes.**
- `GET /reimbursements/balances` donne les soldes de tous ceux qui ont une dépense `own_pocket`, plus `unattributed`.
- `GET /reimbursements/balances/:userId` donne le détail d'une personne :
  - ses dépenses, avec le nom du chantier (`worksiteName`) ;
  - ses remboursements, annulés compris ;
  - `since`, la date de la plus ancienne dépense pas encore remboursée.
- `POST /reimbursements` enregistre un remboursement :
  - `{ userId, amount, paidOn, via, clientId }` ;
  - un montant partiel est permis ;
  - **`via: 'hand' | 'payroll'`**. `hand` vaut pour un règlement en espèces comme pour un virement.
- `POST /reimbursements/:id/cancel` annule un remboursement, avec un motif obligatoire. **Un remboursement ne se modifie jamais** : il s'annule, puis se ressaisit.

**Les règles.**
- **Le montant** est un entier strictement positif en millimes, plafonné comme celui des dépenses (`EXPENSE_AMOUNT_MAX`).
- **La date** `paidOn` n'est jamais dans le futur, à l'heure de Tunis : sinon 400 `paidOnInFuture`.
- **`userId`** : une personne inconnue, d'une autre entreprise, ou sans dépense `own_pocket` reçoit la **même** réponse, 400 `invalid`. Elle ne dit jamais si la personne existe. Une personne dont toutes les dépenses ont été annulées a été due un jour : elle reste dans les soldes, et un remboursement de plus reçoit 409 `overOwed`, pas `invalid`.
- **L'idempotence** passe par `clientId`, avec l'empreinte de la requête, comme pour les dépenses. La même clé avec un autre corps donne 409 `clientIdTaken`. Un refus n'enregistre rien : la même clé repasse après une correction. Un rejeu qui retrouve un remboursement **annulé entre-temps** répond quand même 200 avec ce remboursement, tel qu'il est maintenant (`cancelledAt` renseigné) : la requête a bien été enregistrée une fois, et l'écran le montre annulé.
- **La date** `paidOn` n'est pas avant `REIMBURSEMENT_EARLIEST_DAY` (2020-01-01), sinon 400 `invalid` sur `paidOn`. Le même CHECK est posé en base.
- **En base** (E1) : un remboursement ne change jamais, sauf son annulation, une seule fois, et il n'est jamais supprimé (déclencheur `tg_expense_reimbursements_frozen` ; seule la purge de la démo passe). `via = 'payroll'` porte toujours l'ouvrier du compte tel qu'il était (`worker_id`).
- **Sous le verrou consultatif de l'entreprise**, le même que la clôture de la paie, se font :
  - le remboursement : 409 `overOwed` au-delà du dû, si bien que deux remboursements simultanés ne dépassent jamais le dû ensemble ;
  - l'annulation : 409 `alreadyCancelled` pour un remboursement déjà annulé.
  Une clôture et un remboursement passent ainsi l'un après l'autre.
- **`via: 'payroll'`** :
  - il faut que le compte soit lié à un ouvrier (`app_users.worker_id`), sinon 400 `notAWorker` ;
  - il faut que le mois de `paidOn` soit encore ouvert, sinon 409 `monthClosed`. Il en va de même pour annuler un remboursement `payroll` d'un mois clos.

**Dans la paie (E2).**
- Les remboursements `via: 'payroll'` non annulés d'un ouvrier, datés du mois (`paidOn`), alimentent `reimbursements` sur sa ligne. Ils lui donnent une ligne même sans jour, et sont figés à la clôture.
- Le relevé les liste en `{ id, paidOn, amount }`. Cette forme remplace `{ expenseId, date, amount }`, qui supposait qu'un remboursement était une dépense.
- **Le filet de D2** : la base recalculée d'un mois clos relit ses remboursements **depuis la table**, et non plus tels qu'ils ont été figés. Si un remboursement passait malgré les refus ci-dessus, il retomberait ainsi en régularisation au lieu de se perdre. Cette règle remplace « tels qu'ils ont été figés, jusqu'à l'étape E » (étape D2).

**Limite connue.** Un remboursement `hand` n'écrit rien dans la caisse du chantier : c'est un règlement tracé, qui sera relié à la caisse plus tard.

**Découpage.** Ce contrat d'abord, puis E1 (la table `expense_reimbursements`, sa migration, les soldes, le remboursement et l'annulation), puis E2 (la paie, le relevé, le filet de D2). La migration de E1 vient après celle des clés composites. La sécurité relit E1 et E2.

## Mode de paie : à l'heure, au jour ou au mois (note de conception, 7 décembre 2026)

> Statut : **validée par le PO le 2026-12-11**, sur ses décisions du 7 décembre (ci-dessous) et les deux décisions du tech lead du 10 décembre (ce que valide le comptable, et le net).

Demande du PO, relayée par le tech lead : payer un ouvrier à l'heure, au jour ou **au mois**. Pour un salarié au mois, ce qui compte n'est pas un prorata des jours pointés. Ce sont les **congés payés ou sans solde** et les **absences non justifiées**. Le montant calculé n'est qu'une **base** : le comptable **valide** chaque ligne du mois, en la corrigeant au besoin.

### Ce qui existe déjà, et ce que la note garde

- **L'heure et le jour existent déjà**, par ouvrier et par affectation : `worksite_workers.pay_mode` et `task_workers.pay_mode` valent `hour`, `day` ou `task`. Les taux ont un historique (`worker_rate_changes`) et le mode et le taux sont **figés sur chaque jour pointé** (`timesheets.pay_mode`, `rate`).
- **Au jour, rien ne change.** `dayCost` paie le taux journalier **au prorata des heures** sur 8 (`HOURS_PER_DAY`) : une journée de 4 h vaut la moitié. **Confirmé par le PO** : c'est le calcul de base, et la validation permet de le corriger.
- `workers.hourly_rate` n'est que le taux proposé par défaut sur la fiche. Le taux payé est celui de l'affectation. La note le remplace par une base et un montant (ci-dessous).

### Ce qui s'ajoute

1. **Le mois comme mode de paie** : `PayMode.MONTH = 'month'` (enum `pay_mode` en base), à côté de `hour`, `day` et `task`. Il entre dans shared **avec la migration**, pas avant : l'API valide `payMode` par son enum, et un `month` accepté avant que la base le connaisse finirait en erreur 500. Le contrat donne d'abord `PayBasis` (`hour` | `day` | `month`), pour la fiche. Un salarié au mois l'est pour l'entreprise et non pour un chantier. Le mode se pose donc sur **la fiche de l'ouvrier** :
   - `workers.pay_basis` (`hour` | `day` | `month`) et `workers.rate`, qui remplacent `hourly_rate` ;
   - pour `month`, `rate` est le **salaire mensuel**, et ses changements vont dans `worker_rate_changes` avec la portée de la fiche, déjà prévue (`RateChangeScope`) ;
   - une affectation d'un salarié au mois prend `pay_mode = month` et le salaire de la fiche ; elle ne peut pas porter un autre mode ;
   - un salarié au mois n'est **jamais payé à la tâche** : le forfait ne s'applique pas à lui ;
   - un autre mode demandé pour un salarié au mois (heure, jour, tâche), sur une affectation au chantier ou à une tâche : 400 `payroll.errors.monthlyWorkerMode`, champ `payMode`.
2. **L'absence typée, à la journée ou à la demi-journée, posée sur le pointage** :
   - `timesheets.absence`, un enum `absence_kind` (`paid_leave`, `unpaid_leave`, `unjustified`), nullable ;
   - `timesheets.absence_part`, un enum `absence_part` (`full`, `half`), présent si et seulement si `absence` l'est ;
   - CHECK : `absence IS NULL OR absence_part = 'half' OR present = false`. Une demi-journée d'absence peut accompagner une demi-journée pointée présente ; une journée entière, non.
   - Elle se saisit **là où l'on pointe déjà « absent »**, sur le web et le mobile : un choix de plus sous « Absent » (« Congé payé », « Congé sans solde », « Absence non justifiée »), puis « Journée » ou « Demi-journée ». Il n'y a ni table ni écran de congés à part : le pointage reste la seule vérité du jour.
   - **Sur le mobile, le choix n'apparaît que sous « Absent »** (règle du mobile, validée par le tech lead le 2026-12-11) : une demi-journée y garde `present = false`. Le cas « présent le matin, congé l'après-midi » reste sur le web pour l'instant (décision provisoire). Le PUT du pointage pourra accepter une demi-journée d'absence avec `present: true` pour le web, mais ce n'est pas obligatoire dans la première étape de l'API.
   - **Un champ absent du PUT veut dire « inchangé »**, jamais « remis à null » : c'est `absence: null` qui retire une absence. Un PUT sans `absence`, rejoué depuis une ancienne file du téléphone, garde donc un congé posé ensuite au bureau. Un test d'intégration de l'API le vérifie.
   - **Exception, jugée sur l'état qui en résulte** (arbitrage du tech lead, 2026-12-11, sur la proposition du mobile) : `present: true` sans `absence` **retire une absence d'une journée entière** et **garde une demi-journée** (`absenceAfter`, shared). Le retrait n'est pas muet : l'API le trace comme une correction du pointage, avec le motif automatique `attendance.reasons.presentOnAbsence` (« présent pointé sur un jour d'absence »), et la ligne du mois le compte (`absencesRemovedByPresence`) pour que le comptable le voie à la validation. Le 400 `absenceWhilePresent` ne vaut que pour une journée entière envoyée explicitement avec `present: true`. La base n'a donc jamais « présent » avec une journée entière d'absence. Raison : un refus définitif dans la file hors ligne bloquerait l'ouvrier sans recours, alors qu'un retrait tracé se corrige à la validation.
   - **Un congé n'est pas écrasé par le terrain** (règle retenue parmi les deux proposées) : remplacer un congé payé ou sans solde par `null` ou `unjustified` exige `expectedUpdatedAt` égal au `updatedAt` du jour lu, sinon 409 `form.errors.stale` (`absenceOverwriteNeedsVersion`, shared). Une ancienne app, qui n'envoie jamais `absence`, n'est pas touchée. La règle est tenue par l'API, pas par la discipline d'un client.
   - **Un « présent » ne retire pas un congé sans la version** (décision provisoire du tech lead, 2026-12-11, sur un cas trouvé par le front). La règle se juge sur ce que le jour devient (`absenceAfter`) : un congé payé ou sans solde **changé de quelque façon que ce soit** exige `expectedUpdatedAt`, sinon 409 `form.errors.stale` sur le champ `absence`. Cela vaut pour une autre sorte, une autre part, `null`, `unjustified`, et aussi pour un `{ present: true }` sans `absence` qui retirerait un congé d'une journée entière. Le même congé renvoyé, ou un PUT qui le laisse tel quel, ne demande rien. Une journée `unjustified` retirée par un « présent » reste retirée et tracée, sans version, comme plus haut. Côté mobile, ce 409 est un refus définitif, et le message dit au chef que le bureau a posé un congé ce jour-là. La règle est partagée : `leaveChangeNeedsVersion` (shared).
   - **Tracée sur tout jour** : le retrait automatique d'une journée d'absence par un « présent », que la demande taise l'absence ou dise `null`, est noté dans les corrections du pointage, avec l'absence d'avant et d'après (`timesheet_corrections.previous_absence`, `absence`). Le motif est le code automatique sur un jour non validé, et le motif saisi sur un jour validé, où il est déjà exigé. L'étape C compte `absencesRemovedByPresence` à partir de l'état des traces (avant : une journée entière d'absence, après : présent sans absence), jamais à partir du code du motif.
   - **Sur un jour validé**, poser ou retirer une absence est un changement : `reason` est exigé, comme pour toute correction. Le retrait automatique ci-dessus passe par la même trace, avec son motif automatique.
   - **Le type d'absence n'est pas un montant** : le mobile peut le garder dans sa file hors ligne. La réponse du pointage ne porte aucun montant.
3. **Un réglage d'entreprise, `salaryChangeRule`**, dans Paramétrage, rubrique Paie, sous `payroll:manage` :
   - `prorata` (par défaut) : l'ancien salaire jusqu'à la veille du changement, le nouveau à partir de sa date, sur la base de 26 jours ;
   - `wholeMonth` : le nouveau salaire sur tout le mois où il prend effet.
   - Le réglage en vigueur est **figé avec le mois** à sa clôture.
4. **La validation par le comptable**, obligatoire (ci-dessous), avec un nouveau droit **`payroll:validate`**.

### Le calcul du mois

- **À l'heure** : inchangé (heures × taux).
- **Au jour** : inchangé (taux × heures / 8, jour par jour).
- **Au mois** : salaire − retenues, avec **retenue = salaire × min(jours retenus, 26) / 26**, arrondie au millime.
  - Un **jour retenu** vaut 1 pour une date du mois où l'ouvrier a une absence `unpaid_leave` ou `unjustified` sur la journée entière et n'est présent nulle part (un ouvrier peut avoir une ligne par chantier). Il vaut **0,5** pour une telle absence sur une demi-journée.
  - Un **congé payé** ne retire rien. Un **jour férié** ne retire rien. Un **jour sans aucune ligne de pointage** ne retire rien : le salaire est dû en entier sauf absence posée.
  - Une **absence sans type** ne retire rien. Elle est comptée et montrée sur la paie du mois (« N absences à qualifier »), comme les jours non validés : on ne retient jamais sans le dire, et le comptable tranche en validant la ligne.
  - Le diviseur **26** est fixe, quel que soit le mois : c'est la pratique tunisienne des 26 jours ouvrables. À faire confirmer par l'expert-comptable.
  - **Un salaire changé en cours de mois**, selon `salaryChangeRule` :
    - `prorata` : salaire du mois = ancien × j / 26 + nouveau × (26 − j) / 26, où j est le nombre de jours ouvrables (lundi à samedi) du mois avant la date du changement, plafonné à 26 ;
    - `wholeMonth` : le nouveau salaire.
    - Dans les deux cas, une retenue se calcule sur le salaire en vigueur **le jour de l'absence**.
- **Les heures supplémentaires valent pour tous les modes**, avec les mêmes majorations qu'à l'heure. Le taux horaire de référence est le taux journalier / 8 au jour, et le salaire mensuel / (26 × 8) au mois. Le comptable confirmera.

### La validation de la paie par le comptable

- Chaque **ligne de paie du mois** (une personne, un mois) a un état : **proposée**, puis **validée**.
- **Valider** (`payroll:validate`) enregistre le **montant retenu** : soit le montant calculé tel quel, soit un montant corrigé, avec un **motif obligatoire**. La correction fait partie de la validation : il n'y a pas de second mécanisme. La trace garde qui a validé, quand, le montant calculé, le montant retenu et le motif.
- **Le corps de la validation**, `POST /payroll/:month/lines/:workerId/validate` : `{ computedAmount, retainedAmount, reason? }`.
  - `computedAmount` est le montant calculé **que le comptable a vu**. L'API le recalcule sous le verrou du mois ; s'il a changé entre-temps (un jour validé, un taux corrigé), elle répond 409 `payroll.errors.computedChanged`, champ `computedAmount`, avec `params: { computed }`, le nouveau montant. Rien n'est écrit, et l'écran relit la ligne (relecture du front).
  - `retainedAmount` différent de `computedAmount` sans motif : 400 `payroll.errors.reasonRequired`, champ `reason`. Un motif plus long que 500 caractères : 400 `payroll.errors.reasonTooLong`, avec `params: { max: 500 }`.
  - Un mois clos : 409 `payroll.errors.monthClosed`, champ `month` (un code de la paie, `PAYROLL_ERRORS.monthClosed` ; celui des remboursements reste le leur).
- **Si le calcul change après la validation** (un pointage corrigé, un taux modifié), la ligne **revient à « proposée »**. La correction reste proposée en suggestion, et l'écart entre l'ancien et le nouveau calcul est affiché.
- **La clôture du mois est refusée** tant qu'une ligne reste proposée : 409 `payroll.errors.linesToValidate`, champ `month`, avec `params: { workers: { workerId, workerName }[] }`, dans l'ordre des noms.
- **Ce que valide le comptable** (décision du tech lead, 10 décembre 2026) : `computedAmount` est **la base du mois** (brut + forfaits + remboursements − avances, la définition de D2), jamais le report ni la régularisation, qui viennent d'autres mois. Une ligne validée ne revient donc pas à « proposée » parce qu'un mois précédent a bougé.
- **Le net part de la base retenue** : `validation.retainedAmount` sur une ligne validée, `computedAmount` sur une ligne proposée, même revenue à « proposée » (son ancien retenu ne compte plus tant qu'elle n'est pas revalidée). `net` et `owedNext` se calculent ensuite comme avant : base retenue + régularisation − report, jamais un net négatif, le surplus en `owedNext`. Il n'y a pas de champ « payé » à part : `net` est ce qui est payé.
- **Les bornes de la validation** (`payrollValidationProblem`, shared, la même règle à l'écran et dans l'API) :
  - `retainedAmount` est un entier de millimes, de 0 à `PAYROLL_AMOUNT_MAX` (un million de dinars), sinon 400 `payroll.errors.retainedAmountInvalid` ;
  - le motif est un `PlainText` (ni caractère de contrôle ni marque de direction), d'au plus `PAYROLL_REASON_MAX` caractères comptés comme l'API les compte ;
  - **on ne valide pas sa propre ligne** : 403 `payroll.errors.ownLine` quand le compte appelant est lié à l'ouvrier de la ligne (décision provisoire du tech lead, 2026-12-11) ;
  - à la clôture, sous le verrou du mois, chaque ligne est recalculée : une ligne dont le calcul a changé redevient « proposée », et `linesToValidate` nomme celles qui restent à valider.
- **La paie sur la fiche** (`workerPayProblem`, shared) :
  - `hourlyRate` et `pay` envoyés ensemble : 400 `payAndHourlyRate`. `hourlyRate` sur un ouvrier au mois : 400 `hourlyRateOnMonthly`, il ne le refait jamais passer à l'heure ;
  - `rate` est un entier de millimes, > 0, au plus `PAYROLL_AMOUNT_MAX` (400 `rateInvalid`) ;
  - `effectiveFrom` se compte sur `siteToday` : un jour passé donne 400 `effectiveFromPast` ;
  - `reason` est obligatoire pour un changement, pas à la création.
- **Les régularisations de D2** (décision du tech lead, 10 décembre 2026) valent **le nouveau calcul moins le calcul figé à la clôture**, jamais le nouveau calcul moins le montant retenu : la correction du comptable reste acquise et ne s'efface pas au premier recalcul.
  - Exemple : un mois clos avec un calcul de 1 000 dinars, retenu à 900 par le comptable. Un jour corrigé ensuite porte le calcul à 1 100. La régularisation vaut 1 100 − 1 000 = **+100**, payée sur le premier mois ouvert : l'ouvrier aura reçu 900 + 100 = **1 000** en tout.
  - Un test unitaire du calcul reprendra cet exemple, quand le calcul viendra.
- **La migration** donne `payroll:validate` aux profils existants qui ont `payroll:manage`, pour ne bloquer aucune clôture le jour du déploiement. Le profil comptable et l'admin l'ont par défaut.

### Le coût du chantier (docs/20)

Un jour présent d'un salarié au mois coûte **salaire en vigueur ce jour / 26** au chantier où il est pointé : `dayCost` en mode `month`. La différence entre ce que les chantiers portent et le salaire versé (congés payés, jours fériés, jours sans pointage, correction du comptable) n'est imputée à aucun chantier. La paie du mois la montre sur une ligne « non imputé », comme la main-d'œuvre sans tâche. Aucune répartition cachée.

### Ce qui reste figé

- **Un mois clos garde tout** :
  - la base, le montant calculé, le montant retenu et la trace de la validation ;
  - le réglage `salaryChangeRule` en vigueur ;
  - les jours, avec leurs `pay_mode` et `rate` ;
  - l'**absence d'un jour d'un mois clos**, qui ne se modifie plus. Une correction passe par une régularisation, comme aujourd'hui.
- **La migration** :
  - reprend `hourly_rate` en `pay_basis = 'hour'` et `rate = hourly_rate` ;
  - laisse sans base une fiche qui n'avait pas de taux (`rate` null) ;
  - ajoute `month` à `pay_mode`, puis `timesheets.absence` et `absence_part`, vides pour tous les jours existants ;
  - ajoute le réglage `salaryChangeRule` (`prorata`), l'état des lignes de paie et `payroll:validate` ;
  - **garde `hourly_rate` une version** (relecture du front : le web le lit dans six fichiers). L'API l'écrit en même temps que `rate`, égal à `rate` pour une base `hour` et `null` sinon, et `IWorker.hourlyRate` reste dans le contrat, marqué déprécié. Une migration suivante le supprime, une fois que le web lit `payBasis` et `rate`. On évite ainsi une fusion conjointe contrat et web.
  - Les mois déjà clos sont considérés comme validés au montant calculé.
- La migration passe **après celle des consommations**, puisqu'une seule migration est ouverte à la fois.

### Découpage, une fois la note validée

1. **Contrat (shared)**, relu par le front et le mobile :
   - `PayBasis`, `AbsenceKind` et `AbsencePart` (`PayMode.MONTH` vient avec la migration, voir le point 1 plus haut) ;
   - `payBasis` et `rate` sur `IWorker`, à côté de `hourlyRate` (déprécié, une version) ;
   - les codes `payroll.errors.monthlyWorkerMode`, `computedChanged`, `reasonRequired`, `reasonTooLong` et `linesToValidate`, avec leurs `params` ;
   - `SalaryChangeRule` ;
   - `Permission.PAYROLL_VALIDATE` ;
   - l'état, le montant retenu et la trace sur la ligne de paie ;
   - le compteur `untypedAbsences` ;
   - `payrollValidationProblem` et `retainedBase`, pour la validation d'une ligne.
   Les règles `monthlyPay`, `dayCost` en mode mois et le taux horaire de référence arrivent dans shared avec le calcul de l'API, avec leurs tests (dont l'exemple chiffré de la régularisation).
2. **API** :
   - la migration, `PayMode.MONTH`, la fiche et l'absence au pointage, avec leurs tests d'intégration :
     - le PUT rejoué sans `absence` qui garde un congé ;
     - le retrait tracé d'une journée entière par un « Présent », et la demi-journée gardée ;
     - le congé remplacé par `null` ou `unjustified` : 409 sans `expectedUpdatedAt` à jour, accepté avec ;
     - la fiche lue avec `worker:read` seul, sans `payBasis` ni `rate` ;
   - `payroll:validate` donné aux profils qui ont `payroll:manage` **dans la migration ou après**, jamais avant : si un CHECK de la base porte sur les codes de droits, le code doit y être d'abord ;
   - le réglage ;
   - la validation (`POST /payroll/:month/lines/:workerId/validate`) ;
   - le refus de clôture ;
   - les régularisations sur le montant retenu.
3. **Web** : la fiche ouvrier, le choix sous « Absent », le réglage, la validation ligne par ligne et la ligne « non imputé ».
4. **Mobile** : le choix sous « Absent », à la journée ou à la demi-journée.

### Étape 2 : l'API en quatre PR (note validée par le tech lead, 11 décembre 2026)

L'API arrive en quatre PR, dans l'ordre **A → D → B → C**, une migration à la fois :

- **A, la fiche et le mois** :
  - la migration entière de la note (le mois dans `pay_mode`, `pay_basis` et `rate` sur la fiche, l'absence sur le pointage, le réglage, `payroll_line_validations`, `payroll:validate`) ;
  - la fiche (`pay` à la création et au changement) ;
  - les règles des affectations ;
  - `dayCost` en mode mois (salaire / 26), parce que l'enum l'exige dès qu'il connaît `month`.
- **D, le calcul du mois** dans shared (`monthlyPay`, retenues, `salaryChangeRule`), avec l'exemple 1 000 / 900 / 1 100 en test.
- **B, l'absence au pointage** (le PUT, le retrait tracé, le congé protégé par la version).
- **C, le réglage, la validation et la clôture** (`ownLine`, `absencesRemovedByPresence`, `linesToValidate`).

**C est coupée en deux PR empilées** (décisions provisoires, validées par le tech lead le 2026-12-11) :

- **C1, le mois calculé au mois** : le brut d'un salarié au mois est `monthlyPay(...).base`, sur l'historique de sa fiche et la règle de l'entreprise (`prorata` à défaut), plus le coût de ses jours dans un autre mode, d'avant son passage au mois. Il a une ligne même sans aucun pointage, dès qu'un salaire est en vigueur un jour du mois.
  - Chaque jour est payé une seule fois, selon le mode de la fiche ce jour-là : par le salaire quand elle paie au mois, sinon au taux figé du jour. Toutes les périodes au mois comptent : un ouvrier passé au jour puis revenu au mois est payé pour les deux. Une erreur corrigée le jour même ne change rien.
  - Le salaire n'est dû qu'à partir du jour où la fiche paie au mois, et jusqu'au jour où l'ouvrier est supprimé (inclus). Un mois qu'il ne couvre pas en entier est payé aux jours ouvrables couverts, divisés par 26, avec les deux règles.
  - Seuls les jours validés retiennent. Une absence non validée, de toute nature, compte dans `unvalidatedDays` un jour que la fiche paie au mois : elle bloque la clôture, comme un jour présent non validé.
  - Un mois clos se recalcule avec la règle figée à sa clôture (`payroll_months.salary_change_rule`) : changer la règle ensuite ne crée aucun écart.
  - La ligne porte `payBasis`, `untypedAbsences` (pour un salarié au mois seulement) et `absencesRemovedByPresence` (dates distinctes, d'après l'état des traces).
  - La lecture du mois fait le même nombre de requêtes, quel que soit le nombre de salariés au mois.
- **C2, le réglage, la validation et la clôture** : les routes `/payroll/settings`, `validate`, `linesToValidate`.

**L'état d'une ligne n'est jamais stocké.** Une ligne est « validée » si sa dernière validation porte un `computedAmount` égal au calcul du jour, et « proposée » sinon. La comparaison porte **sur le montant seul** : deux changements qui se compensent au millime près laissent la ligne validée. C'est accepté, puisque le montant payé est le même. La trace garde le `computedAmount` validé, le montant retenu, le motif, l'heure et le compte (`validated_by_id`). Le nom de ce compte se lit à la lecture, jamais figé en libellé. Une trace n'est jamais modifiée ni supprimée (trigger), sauf le compte remis à null quand il est effacé, et la purge de la démonstration.

**La fiche (A)** :

- `pay: { payBasis, rate, effectiveFrom?, reason? }` sous `payroll:manage`, contrôlé par `workerPayProblem`, la règle de l'écran. Un ancien client qui n'envoie que `hourlyRate` paie à l'heure. Sur un ouvrier au jour, `hourlyRate` donne 400 `hourlyRateOnDaily` : il ne le fait pas non plus passer à l'heure.
- `effectiveFrom` doit être un vrai jour `YYYY-MM-DD` avant toute comparaison. Ce refus vient des règles du corps, qui nomment le champ `pay`, pas `pay.effectiveFrom`. L'écran l'a déjà refusé avec la même règle.
- La ligne d'historique (portée de la fiche) prend le mode de la base, la date et le motif.
- `payBasis` et `rate` ne sont envoyés qu'avec `payroll:read` sur toute l'entreprise. Sans ce droit, ils sont **absents de la réponse**, jamais null. `GET /payroll/rates` les donne aussi.
- `hourly_rate` est écrit en même temps : le taux pour une base `hour`, null sinon.
- **La fiche ne porte que la paie en vigueur** (décision du tech lead, 2026-12-11). Un changement daté plus tard va seulement dans l'historique. La fiche, `GET /payroll/rates` et les affectations le lisent à sa date (`filePayInForce` : la dernière ligne de la fiche arrivée à échéance, sinon les colonnes), sans tâche planifiée. Une affectation créée avant cette date prend donc le salaire en vigueur, jamais le futur.
- **Une autre base commence aujourd'hui** : une base différente datée plus tard donne 400 `basisChangeFromToday`, champ `pay.effectiveFrom`. Seul le montant peut être daté plus tard. Sinon, les affectations faites dans l'intervalle dans l'ancien mode contrediraient la fiche à cette date.
- **`hourlyRate: null` est refusé** (400, champ `hourlyRate`) : il ne retire jamais la paie d'une fiche. Dans le domaine, un `hourlyRate` nul veut dire « inchangé ».
- **Reprise des fiches existantes** : une fiche qui avait un `hourly_rate` passe à l'heure avec ce taux, s'il est entre 1 et `PAYROLL_AMOUNT_MAX`. `hourly_rate` n'a jamais été borné. Une fiche dont le taux sort de ces bornes reste donc sans base, et sa paie est à ressaisir. La migration lève un `RAISE NOTICE` avec leur nombre, mais Prisma ne l'affiche pas. Après le déploiement, on le lit par `select count(*) from workers where hourly_rate is not null and pay_basis is null`. Pour la paie, un taux hors bornes vaut un taux absent, partout où on le lit, et l'historique, qui avait recopié ce taux tel quel, ne fait pas exception :
  - la fiche et `GET /payroll/rates` ne montrent aucune paie ;
  - une affectation n'en recopie pas le taux ;
  - le pointage compte le jour « sans taux », comme un jour sans tarif (décision du tech lead, 2026-12-11).
  
  Si la dernière ligne due de l'historique est hors bornes, la fiche n'a aucune paie : on ne reprend jamais une ligne plus ancienne à sa place.
- **À la première modification d'une fiche sans base**, quel que soit le champ, `hourly_rate` passe à NULL. C'est voulu : la paie est à ressaisir, et l'ancien taux hors bornes ne revient plus.
- **`hourlyRate` borné comme `pay.rate`** : au-dessus de 0, au plus `PAYROLL_AMOUNT_MAX`. Sinon, 400 `rateInvalid` sur le champ `hourlyRate`, au lieu du refus de `ck_workers_rate` par la base.
- **L'ancien chemin `hourlyRate`** (un nombre) sur un ouvrier à l'heure, sans motif, est toléré pour les anciens clients (**décision provisoire**). Il prend fin avec la migration qui supprime `hourly_rate`.
- **Le motif d'une validation**, en base : jamais vide, 500 caractères au plus (`ck_payroll_line_validations_reason_text`), et obligatoire si le montant retenu diffère du calcul.
- **Le nom du validateur** (`validated_by_id`) se lira dans l'annuaire filtré par entreprise (C).

**Les affectations (A)** :

- Un salarié au mois n'est affecté qu'au mois, et seul lui l'est (400 `monthlyWorkerMode`, champ `payMode`). L'affectation prend le salaire de la fiche, jamais un taux envoyé, et ne demande pas le budget.
- Le taux d'une affectation au mois ne se change pas, et une affectation ne passe pas au mois ni n'en sort par un changement de taux : le salaire est celui de la fiche.
- Changer la base d'une fiche affectée autrement donne 400 `monthlyWorkerMode`, champ `pay.payBasis` (**décision provisoire**). On retire d'abord l'ouvrier de ses affectations, puis on change la base, puis on le réaffecte.
- Le pointage fige le taux de l'affectation sur le jour. Pour un salarié au mois, ce taux reste celui de son affectation même après une hausse sur la fiche. **D lira donc le salaire en vigueur ce jour dans l'historique de la fiche**, et non sur le jour figé.

### Décisions du PO (7 décembre 2026)

Toutes les questions de la première version sont tranchées :
1. Le jour au prorata des heures sur 8 reste le calcul de base.
2. Une absence sans type : rien retenu, signalé, et le comptable tranche à la validation.
3. Un salaire changé en cours de mois : le réglage `salaryChangeRule`, `prorata` par défaut.
4. Les demi-journées d'absence comptent dès maintenant (0,5 jour).
5. Les heures supplémentaires valent pour tous les modes.
6. Le comptable valide chaque ligne, avec une correction motivée au besoin.

Le front a relu la note. Validée provisoirement par le tech lead le 2026-12-10, elle est validée par le PO le 2026-12-11.

## Pointage : un ancien appui ne remplace pas une correction plus récente (décision provisoire)

Validée par le tech lead le 12 décembre 2026, sur une note du mobile vue avec le back. À coder par-dessus l'étape B de la paie, pas avant.

**Aujourd'hui**, hors journée validée, la dernière demande arrivée gagne. Un appui fait hors réseau et envoyé des heures après remplace donc une correction faite entre-temps, sans que personne le sache. Le pointage sert à la paie : la personne doit le voir et choisir.

**La règle** : le client renvoie la version de la ligne qu'il a lue, `expectedUpdatedAt`. `null` veut dire « rien n'était saisi ». Ce n'est pas l'heure de l'appui, qui dépend de l'horloge du téléphone.

L'API décide dans cet ordre, sous le verrou de la ligne, dans la transaction qui écrit :
1. La journée validée, le motif, puis le congé : les règles de l'étape B ne changent pas. Un congé changé exige toujours la version, et son refus est sur le champ `absence`.
2. La ligne est déjà dans l'état demandé : 200, rien n'est écrit, la version ne change pas. Une demande renvoyée parce que sa réponse s'est perdue est donc sans effet. L'état se juge une fois la tâche et les heures déduites. Si seul le taux figé a changé, l'API l'écrit, sans refus.
3. La version n'est pas celle de la ligne, ou elle est `null` alors qu'une ligne existe, ou une version est envoyée alors qu'aucune ligne n'existe : 409 `form.errors.stale`, sur `expectedUpdatedAt`.
4. La version est absente : acceptée, comme aujourd'hui, pour les anciennes applications. Voir « Fin de la tolérance ».

La réponse du PUT porte en plus la version que l'API vient d'écrire, dans un champ optionnel de shared, `recordedUpdatedAt`, à côté de `entries`. Si l'état était déjà identique, c'est la version de la ligne, lue sous le même verrou : l'appui suivant en file en a besoin. **Le champ manque quand la ligne garde une absence que la demande n'a pas nommée et dont elle n'a pas envoyé la version** : personne au chantier ne l'a lue. La journée rendue avec elle est relue après l'écriture : elle peut déjà porter la correction de quelqu'un d'autre.

**Sur le téléphone**
- La version part seulement si la lecture de la journée a donné `updatedAt`, `null` compris : une API d'avant refuse un champ inconnu (400). Le téléphone garde donc la différence entre `null` et un champ absent.
- Après un envoi réussi, l'appui suivant en file sur le même ouvrier prend la version rendue par l'API dans ce champ. Si le champ manque, l'appui suivant garde la version qu'il avait, et son refus montre l'absence. Rien ne reprend seul la version d'une lecture (`entries[].updatedAt`) ou d'un refus.
- Un 409 ne touche que la ligne de cet ouvrier. Les autres appuis de la file continuent de partir.
- L'écran montre les deux valeurs, celle de l'appui et celle enregistrée, et propose « Garder » (la valeur enregistrée) ou « Remplacer ». Le refus ne porte aujourd'hui ni la valeur ni la version : le téléphone relit la journée pour les montrer, et « Remplacer » renvoie l'appui avec la version de la ligne affichée. Hors réseau, le choix attend cette lecture.
- L'auteur est montré si le contrat le dit. Aujourd'hui, il ne le dit que pour la correction d'une journée validée (`corrections`).

**Sur le web** : la même règle, dans une PR à part. Une page restée ouverte pose le même problème.

**Fin de la tolérance** : une version absente est acceptée jusqu'au premier build distribué qui envoie la version. Elle est refusée ensuite, une fois que le web l'envoie aussi.

**Tests exigés** : deux envois en même temps sur la même ligne, avec la même version et **deux états différents**, un seul écrit et l'autre reçoit 409 (avec le même état, le second reçoit 200) ; le même envoi deux fois, 200 sans écriture ; un refus au milieu de la file, les suivants partent ; « Remplacer » après une nouvelle correction, encore 409.

**Ordre** : shared et API avec l'étape B, puis le mobile, puis le web.

## Questions ouvertes (décisions provisoires)

1. **La période** : le mois civil, au jour du chantier (Africa/Tunis). Une quinzaine ou une semaine, courantes pour les journaliers, viendront ensuite par un réglage d'entreprise.
2. **Les heures au-delà de la journée normale** : comptées et affichées, **sans majoration** tant que l'expert n'a pas confirmé les règles applicables (seuils et taux). Le réglage existe, désactivé.
3. **Le forfait à la tâche dans ce qui est dû** : dû en entier le jour où la tâche est **validée** (`02` §7, question 3). Une tâche jamais validée ne doit rien, et l'écran le signale.
   - **Une tâche validée est une tâche à 100 %** (décision provisoire du tech lead). La date est `worksite_tasks.completed_at`, tenue par un trigger SQL, quel que soit ce qui écrit l'avancement : saisie, quantités ou contrôle. À 100, la date est posée une fois ; sous 100, elle est effacée (un contrôle refusé remet à 0) ; un retour à 100 la repose. Le mois du forfait est celui de cette date, sur l'horloge du chantier.
   - **Chaque ouvrier reçoit son propre forfait, en entier** (décision provisoire du tech lead, **à confirmer par le PO**). Le forfait est stocké par affectation, pas par tâche. Son montant est le taux de l'affectation en mode « à la tâche ». Si l'affectation a été retirée, c'est le dernier taux figé de ses jours à la tâche. Sans aucun des deux, le forfait reste « en attente » et n'est jamais inventé. Seules les tâches du plus bas niveau paient un forfait.
   - Un forfait **commun** à plusieurs ouvriers, réparti au prorata des jours pointés (`lumpSumShares`, méthode du plus fort reste, dans `shared/pay`), attend que le modèle sache le dire. La fonction reste dans `shared`, inutilisée d'ici là.
   - Un forfait déjà payé dans un **mois clos** ne bouge plus si la tâche redescend sous 100 : les lignes figées du mois clos le gardent.
   - **Condition pour la clôture (étape D)** : un forfait (ouvrier, tâche) déjà payé dans un mois clos n'est **jamais repayé**, même si la tâche redescend puis revient à 100 % un mois suivant. D l'exclut, avec un test.
   - La date est celle de la **réception** par le serveur, pas l'heure du téléphone. Un contrôle gardé hors réseau ne tombe ainsi jamais dans un mois déjà clos.
   - **Reprise des données** pour les tâches déjà à 100 % avant la colonne : une date approchée, jamais nulle. C'est le dernier contrôle accepté (à sa réception, comme le trigger), sinon la dernière saisie de quantité, sinon la dernière écriture de la ligne (`updated_at`).
   - Limites connues, jusqu'au mois clos (étape D) :
     - `pendingLumpSumTasks` d'un mois passé regarde l'état des tâches **d'aujourd'hui** ;
     - une affectation au forfait sur une tâche parente, sans jour pointé, ne paie rien et n'apparaît pas en attente (ses jours pointés, eux, y apparaissent).
4. **Le mois clos et les corrections** : une correction d'un jour d'un mois clos s'ajoute en régularisation sur le premier mois ouvert. Le mois clos ne change jamais.
   - Le mois clos est une table `payroll_months` (entreprise, mois, `closed_at`, `closed_by`), avec les montants figés par ouvrier.
   - Une régularisation se calcule par différence avec ces montants figés.
   - **Étape D1 (décisions du tech lead)** :
     - **La clôture** (`POST /payroll/:month/close`) demande `payroll:manage` **et** `payroll:read` sur toute l'entreprise : elle renvoie tout le mois, noms et montants compris. Elle fige, pour chaque ouvrier, les totaux de sa ligne, les forfaits payés et le reste dû. Le nom de qui clôt est figé avec.
     - **Clore dans l'ordre, sans trou** (décision provisoire). Le premier mois clos peut être n'importe lequel. Ensuite, clore un mois qui suit un mois encore ouvert donne 409 `notReady`, champ `month`.
       - **La première clôture fixe le point de départ** : rien d'antérieur ne sera plus jamais clos, ni reporté. L'écran la fait confirmer.
       - Un mois antérieur au dernier mois clos ne se clôt jamais : `closable.reason` vaut `beforeLastClosed` (et `previousOpen` quand un mois entre les deux reste ouvert).
       - **Deux clôtures presque simultanées** : le dernier mois clos vu au calcul est revérifié sous le verrou. S'il a changé, 409 `notReady`, rien n'est écrit, et il faut relire le mois avant de le clore.
       - **Un jour validé entre la lecture et le verrou** n'est pas dans le mois figé. Ce cas est accepté : D2 le reporte en régularisation, et `recomputedDiffers` le signale d'ici là.
       - **Le mois figé l'est en base** : un déclencheur refuse toute modification et toute suppression de ses trois tables, sauf la purge de la démonstration.
     - **Jamais le mois en cours** : un mois qui n'est pas fini sur l'horloge de Tunis donne 409 `notReady`. Des jours peuvent encore arriver.
     - **Un forfait en attente** (montant inconnu) **ne bloque pas** la clôture. Il reste en attente et sera payé dans le mois de sa date, une fois connu.
     - **Un forfait payé dans un mois clos ne l'est plus jamais** : une contrainte unique (entreprise, ouvrier, tâche) le garantit en base.
     - **Le reste dû** d'un mois clos devient le `carriedOwed` du mois suivant.
     - **Pas de réouverture** d'un mois clos, ni dans D ni plus tard sans décision du PO. Une correction passe par une régularisation (D2).
     - Un changement fait après la clôture (jour corrigé, avance annulée) ne touche pas le mois clos : D2 le reporte en régularisation. Le relevé d'un mois clos le signale toujours (`recomputedDiffers`) quand son détail recalculé ne retombe plus sur les totaux figés.
   - **Étape D2, les régularisations (décisions du tech lead)** :
     - **Par différence avec tout ce qui est figé.** Pour chaque ouvrier et chaque mois clos M : `régularisation = base recalculée aujourd'hui(M) − base figée(M) − régularisations de M déjà figées dans les mois clos suivants`. Rien ne se perd, rien ne compte deux fois : une correction arrivée pendant une clôture, ou un jour validé entre la lecture et le verrou, retombe d'elle-même sur le mois suivant.
     - **La base d'un mois** est ce qui lui appartient : brut + forfaits + remboursements − avances. Jamais le report (`carriedOwed`) ni la régularisation, qui en sont dérivés : les compter paierait deux fois la même différence.
     - **Les forfaits restent hors de la régularisation.** Ceux d'un mois clos comptent tels qu'ils ont été figés, des deux côtés. Un forfait dû dans un mois clos mais figé dans aucun (le cas de bord d'une clôture) se paie dans le premier mois ouvert **comme forfait**, à sa date, et se fige dans `payroll_month_lump_sums` à sa clôture : l'unicité (entreprise, ouvrier, tâche) garantit en base qu'il ne se paie qu'une fois.
     - **Les remboursements** d'un mois clos comptent tels qu'ils ont été figés jusqu'à l'étape E, qui les relira depuis leur table (« Étape E », plus bas).
     - **Seulement sur le premier mois ouvert**, celui qui suit le dernier mois clos : les mois ouverts plus loin n'en ont pas, puisqu'on clôt dans l'ordre. Un ouvrier qui n'a qu'une régularisation a sa ligne, même supprimé depuis. Elle peut être négative : ce qui dépasse le net devient un reste dû, jamais un net négatif payé.
     - **Figée avec son mois** : la ligne garde le total (`regularization`) et `payroll_month_regularizations` le détail par mois d'origine, sous le même déclencheur que le reste du mois clos (purge de la démonstration seule). Le relevé les nomme par mois d'origine (`regularizations`).
     - **Calculée avant le verrou**, comme le reste du mois : un mois clos entre-temps donne 409 `notReady`, et rien n'est écrit.
     - Décisions provisoires : **pas de motif saisi** (le relevé nomme le mois d'origine ; le détail est dans les corrections de pointage) et **pas de seuil** (toute différence, même d'un millime, est reportée).
     - Un jour ajouté à un mois clos et pas encore validé ne compte pas : il sera reporté une fois validé.
     - Coût : les jours et les avances de tous les mois clos sont relus à chaque lecture du premier mois ouvert. Plus tard, on pourra se limiter aux mois touchés depuis leur clôture.
5. **Le coefficient de charges** : un seul par entreprise, **sans valeur par défaut**. L'écran du coût dit « non réglé » plutôt que d'inventer un chiffre. Le détail légal (part patronale CNSS, accident du travail selon l'activité, formation professionnelle, logement social…) le remplacera quand l'expert l'aura confirmé.
6. **L'ouvrier voit-il son relevé ?** Pas dans cette étape. Plus tard, peut-être sur le mobile, en lecture, pour son propre compte seulement. **Après le MVP (PO, 2026-12-11)** : aucun écran pour un compte `worker` avant.
7. **L'export comptable** : CSV, une ligne par ouvrier et par mois, avec les colonnes à fixer avec l'expert. Pas de format de logiciel comptable avant qu'un client en demande un.
8. **Une avance plus grande que le net** : reste dû par l'ouvrier, reporté sur le mois suivant et affiché. Jamais un net négatif payé.
9. **Rembourser l'argent avancé par la paie** : seulement si la personne est un ouvrier lié à son compte. Sinon, par la caisse.
10. **Un ouvrier sans taux** : ses jours comptent 0 et le mois ne peut pas être clos tant qu'ils restent sans taux. On peut fermer en les excluant explicitement, avec un motif.

## À faire confirmer par l'expert-comptable (`02` §7, question 4)

- **Salarié au mois** : le diviseur de 26 jours pour une retenue de congé sans solde ou d'absence non justifiée, quel que soit le mois, et la demi-journée comptée 0,5.
- **Heures supplémentaires de tous les modes** : le taux horaire de référence (taux journalier / 8, salaire mensuel / (26 × 8)) et les mêmes majorations qu'à l'heure.
- **Retenue sur un jour ouvrable seulement** (décision provisoire du tech lead, 2026-12-11) : un congé sans solde ou une absence non justifiée posé un dimanche ne retient rien. Seuls les jours du lundi au samedi comptent, sur la base des 26 jours.
- **Le mois d'une embauche ou d'un départ** (décision provisoire du tech lead, 2026-12-11), quelle que soit la règle : on paie les jours ouvrables (lundi à samedi) couverts par le contrat dans le mois, divisés par 26, et au plus 26/26.
  - Une embauche le lundi 29 mars 2027 donne 3/26.
  - Une embauche le lundi 15 février 2027 donne 12/26.
  - Un départ le vendredi 5 mars 2027 donne 5/26.
  - Un dimanche non couvert ne retire rien (décision provisoire du tech lead, 2026-12-12) : si tous les jours ouvrables sont couverts, le mois est entier. Une embauche le lundi 2 novembre 2026, ou un départ le samedi 30 janvier 2027, donne le salaire entier.
  - Une absence après le départ ne retient rien. Les mêmes jours ouvrables servent aux retenues.

Rien de cette liste n'est codé avant sa réponse :

- les cotisations CNSS (part patronale et salariale), leur assiette et leurs plafonds, pour un ouvrier du BTP, déclaré au mois ou au trimestre ;
- le taux d'accident du travail selon l'activité (route, bâtiment, réseaux) ;
- les autres charges patronales (formation professionnelle, logement social) et leurs exonérations éventuelles ;
- la retenue à la source sur salaire (IRPP) et la contribution sociale de solidarité ;
- la durée normale du travail applicable (régime de 48 h ou de 40 h), les heures supplémentaires et leurs majorations, le travail de nuit et des jours fériés ;
- la convention collective du BTP : salaires minimaux par qualification, primes (panier, transport, outillage), congés payés ;
- le traitement des journaliers et des saisonniers ;
- le contenu obligatoire d'un bulletin de paie, et ce qui doit sortir pour la déclaration CNSS.

## Découpage proposé

1. **Note** (celle-ci), relue, puis **contrat** par le back :
   - permissions `payroll:read` et `payroll:manage`, avec leurs libellés ;
   - types du mois de paie et du relevé ;
   - `workerId` sur une avance, soldes de l'argent avancé ;
   - calculs purs de `shared/pay` : mois tous chantiers, forfait à la validation, répartition, avances, report.
2. **API** :
   - le mois de paie et le relevé ;
   - la clôture et les régularisations ;
   - les avances et les remboursements ;
   - les réglages ;
   - l'export CSV.
3. **Web** : la paie du mois, le relevé, « À rembourser », les réglages, puis la ligne « charges » du coût.
4. **Après l'expert** : les règles légales, le bulletin, la déclaration.
