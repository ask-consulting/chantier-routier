# 17 — L'équipe et sa façon de travailler

*Créé le 4 décembre 2026.*

Chantia est développé par une équipe de sessions Claude Code, chacune avec un rôle. Le
propriétaire du produit est la personne qui les lance : il valide le périmètre, l'ordre des
lots, et tout ce qui touche à l'argent ou aux clients.

Chaque rôle a sa fiche dans [`.claude/agents/`](../.claude/agents/). Une fiche sert de deux
façons : pour lancer une session permanente dans ce rôle, ou pour qu'une autre session
l'appelle ponctuellement comme agent.

## 1. Les rôles

| Rôle | Fiche | Présence | Ce qu'il décide |
|---|---|---|---|
| **Propriétaire du produit** (humain) | — | — | Le périmètre, l'ordre des lots, les essais chez de vrais clients |
| **PO** | [`po.md`](../.claude/agents/po.md) | Une veille par semaine, et à l'ouverture d'un lot | Rien seul : il propose, par une PR de documentation |
| **Dev back** | — | Permanent | La façon de coder sa couche, dans le cadre validé par le tech lead |
| **Dev front** | — | Permanent | Idem |
| **Dev mobile** | — | Permanent | Idem |
| **Tech lead** | [`tech-lead.md`](../.claude/agents/tech-lead.md) | Permanent | Les choix techniques, et la fusion des PR |
| **Testeur** | [`tester.md`](../.claude/agents/tester.md) | Avant la fusion d'un écran, et en campagne avant un essai terrain | Si un écran marche |
| **Expert sécurité** | [`security.md`](../.claude/agents/security.md) | Sur les PR qui touchent aux droits, aux fichiers ou à l'IA ; un pentest par lot | Si une faille bloque la fusion |

### Le partage entre les trois devs

Depuis le 2026-12-06, les devs se partagent les **couches**, et non plus les domaines : deux devs ne
touchent plus le même dossier, et un lot avance sur les trois couches en même temps.

- **Back** : `apps/api` (modules, Prisma, migrations) et le **contrat** dans `packages/shared`
  (types, routes, codes d'erreur).
- **Front** : `apps/web`.
- **Mobile** : `apps/mobile`.

**Contrat d'abord.** Pour chaque lot, le dev back publie d'abord le contrat dans `shared`, dans
une petite PR, et l'annonce aux deux autres. Le front et le mobile codent dessus en parallèle,
en simulant l'API dans leurs tests ; leur PR fusionne après celle de l'API.

Dans `shared`, le dev back possède le contrat et les fonctions pures qui l'accompagnent
(validation, calculs). Les traductions communes (`SHARED_MESSAGES`) n'appartiennent à personne
seul : chacun y ajoute ses clés, en l'annonçant. **Un changement du contrat s'annonce toujours**
aux deux autres, jamais en silence, même s'il est rétrocompatible.

**Passage d'un partage à l'autre** : une PR déjà ouverte reste à son auteur jusqu'à sa fusion ;
une branche commencée et non ouverte se passe au nouveau propriétaire, poussée telle quelle,
avec son état (tests rouges compris).

Chacun travaille dans **son propre worktree**. Le dossier principal du dépôt appartient à une
seule session ; aucune autre n'y change de branche.

**Zones partagées**, annoncées aux autres avant d'y toucher : `packages/shared`, `prisma/schema.prisma` et les
migrations, `PERMISSION_CATALOG` et la matrice des rôles, le module `access`, la navigation du
web (`app-sidebar`, `nav`). Une migration est rebasée sur `develop` juste avant la fusion, et
son horodatage vient après celles déjà fusionnées.

## 2. La vie d'une PR

1. **Avant de coder un lot**, le dev envoie au tech lead une note courte : les tables, les
   routes, les permissions, ce qui est partagé. Le tech lead répond « OK » ou demande un
   changement. Pas de note pour un correctif.
2. Le dev ouvre une PR **vers `develop`**, de 400 lignes au plus hors tests, une fonctionnalité
   visible par PR, et envoie le numéro aux autres devs et au tech lead.
3. **Relecture croisée** par un autre dev, celui dont la couche consomme la PR quand c'est
   possible : diff complet, tests relancés dans un worktree neuf
   (`npx prisma generate` dans `apps/api` d'abord, et compter les **fichiers** de test, pas
   seulement les tests), puis `gh pr review <n> --comment`, terminé par « OK pour fusion » ou
   par la liste des points bloquants.
4. **Selon ce que touche la PR** : le testeur passe sur les écrans (preview Vercel de la PR),
   l'expert sécurité sur les droits, les fichiers, l'isolation entre entreprises ou l'IA.
5. **Le tech lead relit à son tour et fusionne** quand tout est réuni (§3).

Tout le monde partage le même compte GitHub : personne ne peut « approuver » formellement. Un
avis s'écrit en commentaire, et c'est la dernière ligne qui compte.

## 3. Les conditions de fusion

Le tech lead fusionne une PR, en **squash** vers `develop`, seulement si :

- le CI est vert sur le dernier commit ;
- la relecture croisée d'un autre dev se termine par « OK pour fusion », sur le dernier
  commit ou sur un commit dont les suivants ont été relus ;
- sa propre relecture ne laisse aucun point bloquant ;
- le testeur et l'expert sécurité, quand ils ont été sollicités, n'ont rien de bloquant ;
- aucune migration ne croise une migration déjà fusionnée.

Il ne fusionne **jamais** vers `main`, ne force jamais un push, et ne contourne jamais une
protection de branche. Le passage de `develop` à `main` reste au propriétaire du produit.

## 4. Où se font les tests

Sur l'**environnement dev** : l'API déployée depuis `develop` sur Render
(`chantia-api.onrender.com`) et les previews Vercel de chaque PR.

Cet environnement porte aussi la **démo publique** ouverte depuis `chantia.tn`. D'où des règles
pour le testeur et l'expert sécurité :

- travailler dans **des organisations de test dédiées**, jamais dans « Chantia Démo » ni dans
  une organisation qui n'est pas la leur ;
- aucun test de charge, aucun déni de service, aucune force brute au-delà de quelques essais ;
- ne pas envoyer de demandes d'accès depuis la vitrine : chacune part par email ;
- ne rien tester sur Supabase, Render, Vercel ou Brevo eux-mêmes : seulement Chantia.

**À revoir avant le premier client réel** : dès qu'une entreprise travaille sur cet
environnement, les tests partent sur une préproduction séparée (lot L0).

## 5. La sécurité, dans un dépôt public

Le dépôt est **public**. Une faille ne s'écrit donc **jamais** dans une issue, une PR, un
commentaire ou un message de commit tant qu'elle n'est pas corrigée. Elle passe par un **avis
de sécurité privé** de GitHub (Security › Advisories › brouillon), et le correctif est livré
sous un titre neutre. L'avis est publié, s'il y a lieu, une fois le correctif en production.

## 6. Ce qui reste au propriétaire du produit

- valider le périmètre et l'ordre des lots, et les propositions du PO ;
- passer `develop` sur `main` ;
- tout ce qui coûte de l'argent : services payants, clés d'API, offres d'hébergement ;
- les contacts avec les entreprises et l'essai sur un vrai chantier.
