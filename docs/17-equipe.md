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
| **Dev métier** | — | Permanent | La façon de coder son lot, dans le cadre validé par le tech lead |
| **Dev plateforme** | — | Permanent | Idem |
| **Tech lead** | [`tech-lead.md`](../.claude/agents/tech-lead.md) | Permanent | Les choix techniques, et la fusion des PR |
| **Testeur** | [`tester.md`](../.claude/agents/tester.md) | Avant la fusion d'un écran, et en campagne avant un essai terrain | Si un écran marche |
| **Expert sécurité** | [`security.md`](../.claude/agents/security.md) | Sur les PR qui touchent aux droits, aux fichiers ou à l'IA ; un pentest par lot | Si une faille bloque la fusion |

### Le partage entre les deux devs

- **Métier** : matières, achats, livraisons, marché du chantier (L1b), essai terrain, fonctions
  de l'assistant IA.
- **Plateforme** : accès, identité, profils, invitations, Paramètres, stockage des fichiers,
  intervenants extérieurs, suivi des erreurs.

Chacun travaille dans **son propre worktree**. Le dossier principal du dépôt appartient au
**dev plateforme** ; aucune autre session n'y change de branche. Le dev métier, le tech lead,
le testeur et l'expert sécurité travaillent chacun dans un worktree à eux.

**Zones partagées**, annoncées à l'autre avant d'y toucher : `prisma/schema.prisma` et les
migrations, `PERMISSION_CATALOG` et la matrice des rôles, le module `access`, la navigation du
web (`app-sidebar`, `nav`). Une migration est rebasée sur `develop` juste avant la fusion, et
son horodatage vient après celles déjà fusionnées.

## 2. La vie d'une PR

1. **Avant de coder un lot**, le dev envoie au tech lead une note courte : les tables, les
   routes, les permissions, ce qui est partagé. Le tech lead répond « OK » ou demande un
   changement. Pas de note pour un correctif.
2. Le dev ouvre une PR **vers `develop`**, de 400 lignes au plus hors tests, une fonctionnalité
   visible par PR, et envoie le numéro à l'autre dev et au tech lead. Un changement
   indivisible peut dépasser la limite, si la description de la PR dit pourquoi : couper
   aurait laissé `develop` incohérent, par exemple.
3. **Relecture croisée** par l'autre dev : diff complet, tests relancés dans un worktree neuf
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
- la relecture croisée de l'autre dev se termine par « OK pour fusion », sur le dernier
  commit ou sur un commit dont les suivants ont été relus ;
- sa propre relecture ne laisse aucun point bloquant ;
- le testeur et l'expert sécurité, quand ils ont été sollicités, n'ont rien de bloquant ;
- aucune migration ne croise une migration déjà fusionnée.

Il ne fusionne **jamais** vers `main`, ne force jamais un push, et ne contourne jamais une
protection de branche. Le passage de `develop` à `main` reste au propriétaire du produit.

## 4. Où se font les tests

Sur l'**environnement dev** : l'API déployée depuis `develop` sur Render
(`chantia-api.onrender.com`) et les previews Vercel de chaque PR.

Aujourd'hui, c'est **l'unique environnement**. L'application que vise `www.chantia.tn`, la
démo publique et la base Supabase sont les mêmes. D'où des règles strictes pour le testeur et
l'expert sécurité :

- travailler dans **des organisations de test dédiées**, jamais dans « Chantia Démo » ni dans
  une organisation qui n'est pas la leur ;
- aucun test de charge, aucun déni de service, aucune force brute au-delà de quelques essais ;
- ne pas envoyer de demandes d'accès depuis la vitrine : chacune part par email ;
- ne rien tester sur Supabase, Render, Vercel ou Brevo eux-mêmes : seulement Chantia.

**Les organisations de test** sont créées par le propriétaire du produit, l'inscription libre
pouvant être fermée. Il en faut au moins deux, A et B, pour vérifier l'isolation entre
entreprises. Leurs identifiants restent dans son coffre de mots de passe, et il les transmet
à la session qui en a besoin, au moment où elle en a besoin. Ils ne sont **jamais** écrits
dans le dépôt, ni dans une issue, une PR ou un fichier commité.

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

## 7. Les outils de chaque rôle

Chaque fiche limite ses outils dans son en-tête (`tools:`) :

| Rôle | Outils | Pourquoi |
|---|---|---|
| PO | recherche et lecture web, lecture, écriture de fichiers, terminal | Il écrit dans `docs/` et ouvre sa PR |
| Tech lead | terminal, lecture | Il relit, lance les tests et fusionne ; il n'écrit pas de code |
| Testeur | terminal, lecture, écriture | Ses scripts Playwright et ses captures, dans son worktree |
| Expert sécurité | terminal, lecture, écriture | Ses scripts de test, dans son worktree |

Le terminal permet d'écrire n'importe où : la limite d'outils est un garde-fou, pas une
garantie. La règle reste celle de chaque fiche : seuls les devs modifient `apps/` et
`packages/`.
