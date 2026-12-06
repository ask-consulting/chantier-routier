# Note — le pointage « comme hier » sur le mobile

Statut : proposition, à valider par le tech lead avant d'être codée.
Source : docs/02 §3.4 (« le pointage part de la veille ») et §5 (40 ouvriers en moins de 2 minutes),
docs/05 étape 7 (l'essai sur un vrai chantier).

## Ce qui existe

- L'écran d'appel (`features/attendance/ui/roll-call-screen.tsx`) pointe un ouvrier à la fois :
  présent ou absent, heures, tâche. Chaque geste est un `PUT …/days/:date/workers/:id`,
  qui passe par la file hors réseau (#156) et ne crée pas de doublon.
- Le jour lu est gardé sur le téléphone par compte (`attendance.day.<chantier>.<date>`, 7 jours).
- Rien ne propose la veille : le chef refait tout l'appel chaque matin.

## Ce qui est proposé

Un bouton **« Comme hier »** en haut de l'appel du jour, et un seul geste pour tout l'appel.

1. **Quand il apparaît** : le jour n'est pas validé, aucun ouvrier n'y est encore pointé, et la
   veille de référence existe.
2. **Veille de référence** : le dernier jour **pointé** des 7 jours précédents, et non la date
   d'hier. Après un dimanche ou un jour sans chantier, on repart donc du dernier jour travaillé.
   Le bouton affiche la date de ce jour (« Comme lundi 30 »).
3. **Ce qu'il fait** : pour chaque ouvrier **présent** ce jour-là et encore affecté au chantier
   aujourd'hui, il met en file un `PUT` présent, avec les mêmes heures et la même tâche, si cette
   tâche est encore proposée aujourd'hui.
   - Si la tâche n'est plus proposée : présent, avec ses heures, sans tâche. La ligne est marquée
     « tâche à choisir ».
   - Les absents de la veille restent **non pointés** : ce sont eux, les écarts.
   - Un ouvrier pointé entre-temps sur un autre téléphone n'est pas écrasé : la réponse de l'API
     fait foi.
4. **Après le geste** : l'écran montre « 23 présents comme lundi : corrigez les écarts ». Le chef
   touche ensuite les absents et les changements, puis valide le jour comme aujourd'hui.
5. **Hors réseau** : la veille vient du téléphone. À l'ouverture d'un jour en ligne, l'écran
   lit et garde aussi la veille de référence, pour que le geste marche le lendemain matin sans
   réseau. Les `PUT` partent par la file existante, dans l'ordre.

## Pourquoi côté client, sans nouvelle route

- Les `PUT` par ouvrier existent, sont idempotents et passent déjà par la file. Une route
  « copier la veille » côté API ne marcherait pas hors réseau, et c'est là qu'elle sert le
  plus le matin.
- Coût : jusqu'à 40 requêtes pour 40 ouvriers, envoyées une à une par la file. C'est acceptable.
  Une route groupée pourra venir plus tard, si le terrain la trouve lente.

## Décisions provisoires (à confirmer)

- Les absents de la veille ne sont **pas** recopiés comme absents : un absent d'hier est souvent
  présent aujourd'hui, et le recopier ajouterait un geste.
- Pas d'annulation du geste en bloc : chaque ligne se corrige comme d'habitude. Une
  « annulation » enverrait 40 corrections de plus.
- Le web (page Équipe) n'est pas concerné ici. S'il le veut, la logique (choix de la veille, ce
  qui est recopié) peut aller dans `packages/shared` pour être la même des deux côtés.

## Tests prévus

- La veille de référence passe le dimanche et un jour sans pointage, et s'arrête à 7 jours.
- Seuls les présents encore affectés sont recopiés. Une tâche disparue donne « présent, sans
  tâche » et sa marque.
- Le bouton n'apparaît pas si le jour est validé ou déjà commencé.
- Hors réseau : la veille vient du téléphone, les `PUT` sont mis en file puis envoyés au retour
  du réseau, sans doublon.
- 40 ouvriers en un geste : 40 `PUT` en file, un seul rendu de l'écran (budget de 2 minutes).
- Arabe : « comme lundi 30 » avec le nom du jour, et le pluriel en six formes pour « N présents ».

Taille estimée : environ 250 lignes hors tests (modèle de la veille, bouton, mise en file
groupée, messages), une PR.
