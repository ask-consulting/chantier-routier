# 38 — Rapport du jour partagé depuis le téléphone

*Plan du 12 décembre 2026, à valider par le tech lead avant le code. Première version, sur le
mobile seulement ([`02`](02-mvp-perimetre.md) §3.13).*

Depuis la page du jour du journal, le chef prépare un court texte et l'envoie par WhatsApp, SMS ou
e-mail avec la feuille de partage du téléphone. **Ce texte sort de l'entreprise** : il ne contient
que ce qu'un client peut lire, et rien ne part sans un geste.

## 1. Ce que dit le texte

| Dans le texte | Source | Remarque |
|---|---|---|
| Chantier et jour | page du jour | toujours |
| Météo | page du jour | le mot seul, jamais le motif d'une intempérie |
| Nombre de présents | `facts.present` | seulement si le pointage du jour est validé |
| Nombre d'engins | `facts.equipment` | engins affectés ce jour-là, sans nom |
| Nombre de livraisons | `facts.deliveries` | sans référence ni fournisseur |
| Notes « travaux réalisés » | `entries` | **aucune cochée d'avance** ; la personne choisit |

**Jamais proposés** : un montant, un nom (ouvrier, auteur d'une note, fournisseur), les absents et
leurs motifs, les notes d'un autre type (incident, visite, remarque), les notes retirées, la HSE, un
retard, une photo, un lien.

Une note est un texte libre : elle peut citer un nom ou un accident. L'application ne sait pas le
détecter. C'est pourquoi les notes ne sont pas cochées d'avance, et l'écran dit au-dessus :
« Relisez : ce texte sort de l'entreprise. Pas de nom d'ouvrier, pas de montant,
pas d'accident. »

## 2. Le parcours

1. « Préparer un rapport » sur la page du jour, pour qui a `journal:write` sur le chantier. Les
   intervenants extérieurs, qui ne font que lire, ne le voient pas.
2. La personne coche les notes à reprendre et choisit la langue, français ou tounsi. Les notes
   restent dans la langue où elles ont été écrites.
3. Elle relit et modifie le texte. Changer une coche ou la langue refait le texte : s'il a été
   modifié, l'écran le demande d'abord.
4. « Partager » ouvre la feuille du téléphone. La personne choisit le destinataire et envoie.

## 3. Règles techniques

- **Aucune nouvelle route, aucune permission, aucune dépendance** : la page du jour déjà servie
  (`GET /worksites/:id/journal/:date`) et `Share` de React Native.
- **En ligne seulement**, sur une page relue à l'ouverture, pas sur la copie gardée.
- **Au moment de « Partager »**, la page puis, en dernier, le compte et ses droits sont relus auprès
  de l'API (décision provisoire du tech lead, 12 décembre 2026). Si un chiffre du texte a changé, ou si une note cochée a
  été retirée ou corrigée, rien ne s'ouvre : l'écran le dit et propose de refaire le texte. Pendant
  cette relecture, le texte, les coches et la langue ne bougent pas.
- **La feuille ne s'ouvre que sur cet écran**, au premier plan.
- **Aucune longueur maximale** : le texte affiché est toujours celui qui part, en entier.
- **Rien n'est gardé** : le texte reste en mémoire, et part en quittant l'écran ou le compte.
- **L'application ne sait pas si le texte est parti** : Android ne le dit pas. Elle n'écrit donc
  jamais « envoyé », et le serveur ne garde pas de trace.
- Un seul endroit compose le texte, à partir d'une liste fermée de champs. Un test lui donne une page
  avec des noms, des absents, un incident, une note retirée et une référence de livraison, et
  vérifie que rien de cela n'en sort.

## 4. Plus tard

Les photos (il faudra un choix explicite, une par une), les quantités du jour, la rédaction par
l'assistant ([`02`](02-mvp-perimetre.md) §3.18), et le partage depuis le web.

## 5. Décisions à confirmer

1. Le nombre de présents ne s'affiche que si le pointage est validé. Sinon la ligne manque, et
   l'écran dit pourquoi à la personne, pas dans le texte.
2. Une journée d'intempérie n'est pas dite : elle compte pour le délai, et se règle avec le client
   par le journal, pas par un message.
