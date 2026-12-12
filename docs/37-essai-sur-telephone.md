# 37 — Essai de l'application sur un vrai téléphone

Ce plan sert au premier build de test Android. Une personne seule le suit, avec un téléphone et sans outil de développeur. Comptez environ une heure.

**Pour chaque étape**, notez « bon » ou « pas bon ». Si ce n'est pas bon, faites une capture d'écran et notez l'heure. Puis continuez : une étape ratée n'empêche pas les suivantes, sauf la connexion.

## Avant de commencer

- Un téléphone Android, si possible celui d'un chef de chantier plutôt qu'un modèle récent. Notez le modèle et la version d'Android.
- L'application installée depuis le lien de test. Son icône est le logo Chantia (provisoire, à confirmer par le PO).
- Un compte de chef de chantier, dans une entreprise **de test** : le pointage validé et les dépenses saisies y restent.
- Sur le chantier de test : au moins trois ouvriers affectés et une commande de matières en attente. Le bureau les prépare sur le web.
- Le web ouvert sur un ordinateur, avec un compte du bureau, pour vérifier ce qui arrive.
- Un papier quelconque, qui servira de bon de livraison et de justificatif.

## 1. Connexion

| Faites | Vous devez voir |
|---|---|
| Ouvrez l'application et connectez-vous. | L'accueil s'ouvre. La première connexion de la journée peut prendre une minute : le serveur de test se met en veille. |
| Fermez complètement l'application, puis rouvrez-la. | L'accueil revient, sans redemander le mot de passe. |
| Ouvrez l'onglet « Menu ». | Votre nom, et seulement les rubriques auxquelles votre compte a droit. Aucune ne dit « Bientôt ». |

## 2. Pointage

| Faites | Vous devez voir |
|---|---|
| « Ajouter », puis « Pointer l'équipe ». | La date du jour et les ouvriers, tous « À pointer ». |
| Touchez un ouvrier. | Il passe à « Présent », et le compteur monte. |
| Touchez-le encore. | Il passe à « Absent », et les motifs apparaissent dessous. |
| Touchez « Congé payé », puis « Demi-journée ». | Les deux se lisent sur sa ligne. |
| Touchez « Journée », puis touchez l'ouvrier. | Une question d'abord : le congé n'est retiré que si vous le dites. |
| Regardez le pointage sur le web. | Les mêmes présents et absents. |

Ne validez pas encore : la validation vient à l'étape 6.

## 3. Réception avec photo

| Faites | Vous devez voir |
|---|---|
| « Ajouter », puis « Livraison de matières ». Choisissez la commande. | Ce qui a été commandé et ce qui est déjà reçu. |
| Entrez une quantité. Sous « Photo du bon », touchez « Prendre ». | Le téléphone demande l'autorisation de l'appareil photo. Il ne demande **jamais** d'accéder à vos photos. |
| Acceptez, puis photographiez le papier. | « Bon photographié », avec la photo droite, pas couchée. |
| « Enregistrer la livraison ». | La réception est confirmée, puis apparaît dans « Dernières réceptions ». |
| Touchez « Voir le bon ». | La photo, lisible. |
| « Une autre réception », tapez une quantité, puis revenez en arrière avec le bouton, et encore avec le geste du téléphone. | Une question à chaque fois. « Continuer la saisie » garde la quantité ; « Abandonner la saisie » quitte l'écran. |

## 4. Dépense avec justificatif

| Faites | Vous devez voir |
|---|---|
| « Ajouter », puis « Dépense ». Tapez `12,5`. | « Montant reconnu : 12,500 DT ». |
| Choisissez « Carburant » et « De ma poche », prenez la photo du justificatif, puis « Enregistrer la dépense ». | « Dépense de 12,500 DT enregistrée : Carburant. » |
| Regardez la dépense sur le web. | Le même montant, avec le justificatif. |

## 5. Note avec plusieurs photos

| Faites | Vous devez voir |
|---|---|
| « Ajouter », puis « Journal de chantier ». Choisissez un genre et écrivez une phrase. | Le texte reste visible au-dessus du clavier. |
| Ajoutez trois photos, puis retirez-en une. | Deux photos. |
| « Garder la note », puis « Page du jour ». | La note et ses deux photos. |
| Ouvrez la galerie du téléphone. | **Aucune** des photos prises dans Chantia. |

## 6. Sans réseau, puis avec

| Faites | Vous devez voir |
|---|---|
| Ouvrez le pointage, puis mettez le téléphone en **mode avion**. | Les noms restent à l'écran, et « Hors réseau. » s'affiche. |
| Pointez un autre ouvrier. | Son état change, et l'écran dit qu'un pointage est en attente d'envoi. |
| Saisissez une dépense avec justificatif, puis une note avec deux photos. | « …gardée sur le téléphone… Elle part dès que le réseau le permet. » |
| Fermez complètement l'application, puis rouvrez-la, toujours en mode avion. | Rien n'est perdu : « Menu » indique le nombre d'envois en attente. |
| Ouvrez « Envois en attente ». | Le pointage, la dépense et la note, chacun « En attente du réseau ». |
| Coupez le mode avion et attendez une minute. | La liste se vide. Sur le web, chaque saisie est là **une seule fois**, avec ses photos. |
| Retournez au pointage et touchez « Valider le pointage ». | L'écran dit combien de personnes seront marquées absentes, puis « Pointage validé. » |

## 7. En arabe

| Faites | Vous devez voir |
|---|---|
| « Menu », « Mon compte », « Langue » : choisissez l'arabe. Redémarrez l'application si elle le demande. | Tout l'écran se lit de droite à gauche. |
| Refaites vite un pointage, une dépense et une note. | Aucun mot français, sauf les noms propres et ce que vous avez saisi. Les chiffres et les montants restent dans le bon ordre. |
| Agrandissez la taille du texte dans les réglages du téléphone, puis revenez. | Rien n'est coupé, et les boutons restent lisibles. |

Notez chaque mot qui sonne faux : c'est le bon moment pour le corriger. Remettez ensuite le français et la taille normale.

## 8. Déconnexion, puis reconnexion

| Faites | Vous devez voir |
|---|---|
| En mode avion, saisissez une dépense, puis « Menu », « Se déconnecter ». | Un avertissement : une saisie n'est pas encore envoyée et serait perdue. |
| Touchez « Attendre », puis coupez le mode avion. | Vous êtes encore connecté, et la dépense part. |
| « Se déconnecter », cette fois avec le réseau et sans rien en attente. | L'écran de connexion, sans avertissement. |
| Connectez-vous avec **un autre compte**, si vous en avez un. | Rien du premier compte : ni ses chantiers, ni ses saisies. |
| Reconnectez-vous avec le premier compte. | Tout ce qui avait été envoyé est là. |

## 9. Si vous avez encore dix minutes

- **Refuser l'appareil photo** : dans les réglages du téléphone, retirez l'autorisation, puis essayez de prendre une photo. L'application explique quoi faire, dans votre langue, et ne se ferme pas.
- **Téléphone plein** : remplissez la mémoire avec des vidéos, puis saisissez une dépense en mode avion. L'application ne doit jamais dire « gardée » si elle n'a pas pu la garder : elle demande de libérer de la place.
- **En plein soleil, avec des gants** : les boutons du pointage se touchent-ils bien ?

- **Clavier ouvert** : dans une dépense, tapez le montant, puis touchez « Carburant » sans fermer le clavier. Un seul appui suffit. Faites défiler : « Enregistrer la dépense » reste accessible.

## Ce que l'essai ne montre pas encore

Ces parties sont fermées dans ce build, c'est normal de ne pas les voir : la sécurité (accidents et causeries), le relevé des engins, les dépendances du planning, la position au pointage et le rapport du jour partagé.

## Avant d'ouvrir le rapport du jour

Le rapport partagé (docs/38) est fermé dans ce build. Avant de l'ouvrir, dans un build où il est visible, refaites ceci sur **un vrai Android et un vrai iPhone** :

| Faites | Vous devez voir |
|---|---|
| Sur la page du jour, « Préparer un rapport ». Cochez une note, changez un mot, puis « Partager ». | La feuille de partage du téléphone, avec WhatsApp. |
| Envoyez le texte à un téléphone de test. | Le même texte, en entier, retours à la ligne compris. |
| Recommencez avec deux très longues notes. | Le texte reçu est entier, comme à l'écran. |
| Recommencez avec un rapport en tounsi. | Les lignes se lisent de droite à gauche, les chiffres au bon endroit. |
| Ouvrez la feuille, puis fermez-la sans envoyer. | L'écran est inchangé, et ne dit jamais « envoyé ». |

## Avant le premier build distribué : les applications récentes

À faire sur **un Android 13 ou plus récent**, et sur **un iPhone** dès qu'un build iOS existe (docs/20 §4) :

| Faites | Vous devez voir |
|---|---|
| Ouvrez « Coûts et paie » sur un chantier, puis la liste des applications récentes. | Chantia y est, sans aucun montant ni texte lisible. |
| Allez sur l'accueil, ouvrez une autre application, puis la liste des applications récentes. | Même chose. **C'est cette étape qui juge** : ouverte depuis Chantia, la liste peut montrer l'écran encore vivant sur certains Android, sans que ce soit un échec. |
| Revenez dans Chantia. | L'écran, tout de suite. Rien ne reste par-dessus. |
| Recommencez avec la feuille « Ajouter » ouverte, puis avec la correction d'un pointage ouverte. | Même chose : rien de lisible. |
| Tapez la moitié d'une dépense, allez dans une autre application, revenez. | La saisie est intacte. |
| Prenez une photo de justificatif, en acceptant l'autorisation si elle est demandée. | L'appareil photo n'est jamais caché, et la photo arrive dans la dépense. |
| Faites une capture d'écran. | Elle marche. |
| Sur iPhone, ouvrez le centre de contrôle, puis fermez-le. | L'écran revient seul. |
| Sur iPhone, refaites la première étape pendant un chargement, puis en verrouillant le téléphone. | Aucun montant. S'il en apparaît un, il faudra un cache natif. |

La feuille de partage se vérifie avec le rapport du jour, quand il sera ouvert : elle ne doit pas être cachée non plus.

## Changer d'entreprise avec un mauvais réseau

À faire avec un compte qui a deux entreprises de test, sur **un vrai téléphone** :

| Faites | Vous devez voir |
|---|---|
| Coupez le réseau, puis touchez l'autre entreprise. | « Pas de réseau : le changement d'entreprise se fait en ligne ». Vous restez dans la même entreprise. |
| Remettez le réseau, changez d'entreprise et coupez le réseau aussitôt. | « Pas de réponse : on réessaie ». Si l'autre entreprise s'ouvre avant, recommencez plus vite. |
| Remettez le réseau et attendez. | Vous êtes dans l'autre entreprise, ou dans la même avec un bandeau qui le dit. |
| Recommencez, puis touchez « Continuer sans réseau » et pointez un ouvrier. | La même entreprise, et le pointage en attente. |
| Remettez le réseau. Faites-le deux fois : en coupant avant que le changement parte, puis juste après. | Le pointage part. Ou l'écran de connexion s'ouvre : reconnectez-vous dans la même entreprise, le pointage est toujours là. |
| Recommencez, puis fermez l'application pendant l'attente et rouvrez-la. | La même entreprise, ou l'écran de connexion : les deux sont normaux. Rien n'est perdu. |
| Recommencez, puis verrouillez le téléphone une minute pendant l'attente. À faire surtout sur **un iPhone**, verrouillé plus de 10 secondes. | Au déverrouillage, l'application reprend seule. Elle ne vous a pas déconnecté. |
| Recommencez, verrouillez le téléphone, attendez que le système ferme l'application (ou fermez-la depuis les applications récentes), puis rouvrez-la. | La même entreprise, ou l'écran de connexion. Rien n'est perdu. |
| Recommencez avec un pointage en attente, puis touchez « Se déconnecter ». | Une question avant d'effacer ce pointage. Ensuite, l'écran de connexion, même sans réseau. |

## Session fermée depuis un autre appareil

À faire avec le même compte ouvert sur le téléphone et sur le web. Sur le web, « Mes appareils » ferme la session du téléphone.

| Faites | Vous devez voir |
|---|---|
| Sur le téléphone, commencez la correction d'un pointage validé et tapez le motif. Sur le web, fermez la session du téléphone. Sur le téléphone, envoyez. | L'écran de connexion. La correction n'est pas faite. |
| Reconnectez-vous. Ouvrez une livraison, tapez une quantité, et fermez encore la session depuis le web. Enregistrez la livraison. | L'écran de connexion. Reconnecté avec le même compte, la réception part seule, et le web la montre **une seule fois**. |

La même chose avec la raison d'une suite de sécurité, quand cette partie sera ouverte.

## Pour un développeur, à part

- **Chaque correctif demande un nouvel APK** : les mises à jour à distance sont coupées. Le canal `preview` d'eas.json ne sert pas encore.
- **Le profil `production` n'a pas d'adresse d'API, exprès** : il n'existe pas d'API de production. Un build de ce profil s'arrête au démarrage, plutôt que de parler à l'API de dev.
- **Photos affichées** : une vérification sur le téléphone, dont le tech lead a le détail.
- **Adresse des photos prises** : noter si l'appareil photo rend `file:` ou `content:`. Si `content:` n'arrive jamais, le retirer de `TakenPhoto`.
- **Minuit** : à 00 h 30 à Tunis, pointer, saisir une dépense et écrire une note. Les trois portent la date du nouveau jour. Les tests le vérifient déjà (`after-midnight.spec.tsx`).
- **Android 7 à 9** : la prise de photo marche sans l'autorisation de lire le stockage (docs/31).
- **Avant le Play Store** : retirer les deux services de position qu'expo-location laisse dans l'application (docs/31). Pas nécessaire pour l'APK de test.
- **Autorisations** : sur Android 13 ou plus récent, la fiche de l'application dans les réglages ne propose ni « Photos et vidéos », ni « Position ».
