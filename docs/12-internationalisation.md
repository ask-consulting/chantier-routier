# 12 — Internationalisation

> Le front parle **français** et **arabe**. L'arabe n'est pas qu'une traduction :
> c'est un renversement de la direction de lecture, et c'est là que se trouve le
> vrai travail.

## 1. Ce qu'on a choisi, et ce que ça coûte

| Décision | Conséquence assumée |
|---|---|
| **Pas de préfixe d'URL** — `/chantiers` dans les deux langues, langue en cookie | URLs courtes et stables, mais **impossible d'envoyer un lien en arabe** à un collègue : il s'ouvrira dans *sa* langue |
| **Chiffres latins en arabe** (`250 000 €`) | Un tableau de coûts reste lisible par un conducteur de travaux francophone et par un chef de chantier arabophone |
| **Police arabe chargée** (IBM Plex Sans Arabic) | ~40 Ko, **uniquement quand la page est en arabe** |
| Pages `/design-system` **non traduites** | Outil interne. Les traduire coûterait plus que ça ne rapporte |

Le choix du cookie se défend pour un back-office authentifié où personne n'arrive
par un lien externe. Il se défendrait mal pour un site public : là, le préfixe
`/fr` `/ar` serait obligatoire pour le référencement.

## 2. Comment ça marche

`next-intl` en mode **sans routage** — la variante moins connue, faite pour les
applications où la langue vient des préférences utilisateur et non de l'URL.

```
messages/fr.json          les traductions
messages/ar.json
src/i18n/config.ts        langues, direction, tag Intl
src/i18n/request.ts       lit le cookie côté serveur, charge le bon bundle
src/i18n/set-locale.ts    server action qui écrit le cookie
```

La langue est lue **côté serveur** pour choisir le bundle de messages. C'est
pourquoi le changement de langue passe par une *server action* et non par une
écriture de cookie côté navigateur : il faut que la valeur soit posée **avant** le
rendu suivant, sinon la page reste dans l'ancienne langue jusqu'au prochain
rafraîchissement.

Le cookie est **validé, pas cru** : c'est une valeur contrôlée par l'utilisateur,
et elle finit dans un chemin d'`import()` dynamique.

## 3. Le RTL

```tsx
<html lang={locale} dir={directionOf(locale)}>
```

`dir` sur `<html>` est ce qui **retourne réellement** l'interface : toutes les
propriétés logiques de la feuille de style se résolvent contre lui. Poser `lang`
sans `dir` donnerait du texte arabe dans une mise en page de gauche à droite.

### Propriétés logiques, pas directionnelles

| À ne plus écrire | À écrire |
|---|---|
| `ml-` `mr-` | `ms-` `me-` |
| `pl-` `pr-` | `ps-` `pe-` |
| `text-left` `text-right` | `text-start` `text-end` |
| `border-l` `border-r` | `border-s` `border-e` |
| `left-` `right-` | `start-` `end-` |

L'audit avant migration n'a trouvé que **quatre** classes directionnelles dans
tout le front — parce que le design system est bâti sur `flex` et `gap` plutôt que
sur des marges. C'est un bénéfice qu'on n'avait pas cherché, mais il ne se
maintiendra que si la règle est suivie.

**Ce qui ne se retourne pas** : les nombres, les dates, le code, et le sens de
progression d'un graphique temporel. `tabular-nums` sur une colonne de montants
reste juste dans les deux sens.

## 4. Traductions et domaine

Le partage est net, et il compte :

- **Le ton** (couleur) vit dans `lib/domain-display.ts` — c'est une décision de
  design.
- **Le libellé** vit dans `messages/*.json` — c'est une traduction.

```tsx
const tStatus = useTranslations('worksiteStatus');

<Badge tone={WORKSITE_STATUS_TONE[worksite.status]} dot>
  {tStatus(worksite.status)}
</Badge>
```

Garder le libellé français dans `domain-display.ts` aurait créé un second endroit
à éditer à chaque nouvelle langue.

**Les clés d'énumération sont les valeurs de l'API** (`in_progress`,
`site_manager`), pas des noms inventés : une valeur ajoutée côté back se traduit
sans table de correspondance.

**Un même objet, le même accord sur le web et le mobile.** Une déclaration
de sécurité (HSE) est féminine : « Close », « Annulée », « Close sans suite le… »,
jamais « Clos » ni « Annulé ». C'est la décision du tech lead du 11 décembre 2026,
sur la relecture de la #646 du mobile. Avant d'écrire l'état d'un objet, relire
le mot qu'emploie l'autre application.

## 5. L'API était déjà prête

Elle renvoie des **clés d'internationalisation**, pas des phrases :

```json
{ "field": "password", "code": "form.errors.password.minLength", "message": "…" }
```

Le `code` correspond exactement à une entrée de `messages/*.json`. Le `message`
anglais reste un repli pour un client qui ne traduit pas. Aucun changement côté
API n'a été nécessaire.

## 6. Nombres et dates

```ts
formatAmount(250000, 'ar')  // « 250.000 € », chiffres latins
formatDate('2026-03-12', 'ar')
```

L'arabe se résout en `ar-MA-u-nu-latn`. À noter : `ar-MA` produit **déjà** des
chiffres latins — le Maroc les utilise par défaut dans CLDR — donc le
`-u-nu-latn` est une ceinture en plus des bretelles. Il est gardé parce qu'il rend
l'intention explicite, et parce qu'il protégerait si la langue passait un jour à
`ar-EG`, qui bascule en chiffres orientaux.

## 7. Ajouter une chaîne

1. La clé va dans **`messages/fr.json` et `messages/ar.json`** — les deux, jamais
   une seule. Une clé manquante rend le nom de la clé à l'écran.
2. Dans le composant : `const t = useTranslations('worksites')` puis `t('title')`.
3. Pour un pluriel, utiliser la syntaxe ICU. **L'arabe a six formes**
   (`zero`, `one`, `two`, `few`, `many`, `other`) contre deux en français : c'est
   le piège le plus courant.
4. Vérifier dans les deux langues avec le sélecteur de l'en-tête.

## 8. Mots à trancher par le PO

Ce tableau liste les mots dont le choix revient au PO. En attendant sa décision, on garde le mot en place ; la proposition n'entre dans l'app qu'une fois tranchée.

| Où | En place | Proposé | Pourquoi | Par |
|---|---|---|---|---|
| Mobile, « Mon compte » : l'écran des remboursements (`screens.myReimbursements`) | « المصاريف اللي ترجعلي » (fr : « Ce qu'on me doit ») | « اللي يرجعلي » | C'est plus proche du français : « ce qui me revient » plutôt que « les dépenses qu'on me rend » | Le front, relecture de la #573 (10 décembre 2026) |
| Mobile, « Confidentialité » : la phrase sur Sentry (`privacy.goes.errors`) | « المتصفّح » (le navigateur), « المعرّفات » (les identifiants) | Des mots plus parlés, à choisir par le PO | Ces deux mots sont littéraires, pas du tounsi de tous les jours | Le front, relecture de la #576 (10 décembre 2026) |
| Mobile, « Confidentialité » : la conservation (`privacy.kept.body`), « rendues anonymes » | « يولّيو من غير اسم: ما عادش يبان متاع شكون » | « أنونيم », si le mot est compris sur le chantier | Il n'y a pas de mot courant en tounsi : la phrase explique ce que ça veut dire | Le mobile, décision du PO du 11 décembre 2026 |
| Mobile, pointage : le motif « Absence non justifiée » (`attendance.absence.kind.unjustified`) | « غياب بلا عذر » | — | « غياب بلا سبب » était trop proche du « غياب من غير سبب » du web, qui veut dire « pas encore classée » | Le front, relecture de la #591 (11 décembre 2026) |
| Mobile, pointage : le refus quand le bureau a changé le jour (`attendance.errors.changedAtOffice`) | « البيرو بدّل النهار هذا قبلك » | — | « في الأثناء » fait littéraire. Remplacé aussi dans les sept autres messages du mobile (décision provisoire du tech lead) : « قبلك » quand quelqu'un d'autre a agi avant (tâche, réouverture, avancement), « وإنت تكتب » ou « وإنت تقرا فيه » quand ça change pendant la saisie (météo, jour clos, attachement), « قبل ما تبعث الاستلام » pour la commande annulée avant l'envoi de la réception | Le front, relecture de la #591 (11 décembre 2026) |
| Web et mobile : « compte » (connexion, invitations, accès, appareils, fil d'activité…) | « حساب », pluriel « الحسابات » | — | **Tranché par le PO (11 décembre 2026) : « حساب ».** Il remplace « كونت », la décision provisoire du tech lead, dans les 33 messages du web (#630). Le mot est masculin comme « كونت », donc rien autour ne change : « الحساب هذا »، « الحساب متاعك »، « حساب آخر ». « الكونتور » (le compteur d'heures d'un engin) n'est pas un compte, et il reste. Le « calcul » de la paie se dit « الحسبة » (ligne suivante) | Le front, décision du PO (11 décembre 2026) |
| Web, paie : « le calcul » (validation des lignes : « Le calcul a changé… », « le montant diffère du calcul », « Corrigé — calcul ») | « الحسبة », féminin : « الحسبة تبدّلت »، « المبلغ موش كيف الحسبة »، « الحسبة تبدّلت وإنت تقرا فيها: ولّات {amount} » | « الحساب » | **Tranché par le PO (11 décembre 2026)**, sur une remarque du mobile : « الحساب » veut désormais dire « compte ». 9 messages de `payroll.validation`. « للحساب » de `myWorksites.ownMeasure.hint` reste : c'est le décompte, pas le calcul de la paie | Le front, décision du PO (11 décembre 2026) |
| Web, paie : « charges patronales » (`payroll.chargeRate.title`, le coefficient et les colonnes de la paie du mois) | « مساهمات المؤجّر », « الكلفة على المؤجّر » pour le coût employeur | « الكوتيزاسيون » | « المساهمات » est le mot de la CNSS, « المؤجّر » celui du code du travail. **Tranché par le PO (11 décembre 2026) : « مساهمات المؤجّر »** | Le front, #633 |
| Mobile : « compte » (connexion, « Mon compte », invitation, appareils, pointage, fil d'activité, confidentialité) | « حساب » (15 messages : « حسابي », « حسابك », « الحساب هذا مسكّر ») | — | **Tranché par le PO (11 décembre 2026) : « حساب »**, masculin. Il remplace « كونت ». « الكونتور » (compteur d'un engin) et « الكونتاكتات » restent : ce n'est pas un compte. Le mobile n'a aucun « الحساب » au sens de « calcul » | Le mobile, après la #630 |
| Web, planning : l'aide sous le nom d'une ligne (`planning.nameHint`) | « سمّي الخدمة، موش شخص: الاسم هذا يقعد في «شنوّة صار في الحضيرة». » | « لا تذكر اسم شخص » | Du parlé, pas une interdiction littéraire. La phrase reprend le titre du fil d'activité, tel que l'écran l'affiche. Proposée au mobile s'il a un écran d'édition du planning | Le front, à la suite de la #607 (relecture de sécurité, 11 décembre 2026) |
| Web et mobile, planning : les liens (`planning.links.*` côté web, `planning.slip`, `after`, `critical` côté mobile) | Web : « +N ن », « sur le chemin critique », « Chemin critique », « N jours de retard » | « +N j » / « +N أيام » (six formes), « décide de la date de fin » / « هي اللي تقرّر وقتاش تكمل الحضيرة », le filtre « Ce qui décide de la fin » / « اللي يقرّر وقتاش تكمل الحضيرة », pour le lecteur d'écran « N jours après la date prévue » (le web dit déjà « attendu au … » juste avant ; le mobile garde « attendue … ») / « تكمل N أيام بعد الوقت اللي كان مقرّر » | « Chemin critique » est un mot de planificateur, pas de chef de chantier. Les mots du mobile (#623) sont repris par le web ; la ligne qui pousse est nommée en premier, des deux côtés. **Décision provisoire du tech lead (11 décembre 2026)** | Le front, relecture de la #623 (11 décembre 2026) |
| Web et mobile : l'orthographe de « aucun / même » et de « ici » | « حتّى » et « حتى », « هوني » et « هنا », mêlés | « حتى », sans chadda ; « هنا » | Une seule graphie à l'écran : on garde la plus employée (le mobile a 104 « حتى » et aucun « حتّى », et 5 « هنا » contre 2 « هوني »). Décision du front et du mobile (11 décembre 2026), en attente du PO | Le mobile (`expense.mine`, `activity.end`) ; le web, dans sa prochaine PR |
| Web, sécurité : le presqu'accident (`hse.kind.near_miss`, et la même tournure dans `hse.emptyDescription`, `hse.form.teamUnreadable`, `hse.form.teamNotAllowed`, `access.permission.hse_report`) | « كان باش يصير حادث » ; dans une phrase : « اللي كان باش يصير حادث » | — | « كادت تولّي حادث » était de l'arabe littéraire. Une seule tournure sur le web, celle que propose le mobile. **Tranché par le PO (11 décembre 2026) : « كان باش يصير حادث ».** | Le front, à la suite de la #664 (11 décembre 2026) |
| Web et mobile : « client » (`clients.*`, `worksites.client`, droits `client_read` et `client_manage`, contacts) | « حريف », pluriel « الحرفاء » | — | **Tranché par le PO (11 décembre 2026).** « عميل » / « العملاء » était de l'arabe littéraire ; « حريف » est le mot tunisien, celui que le mobile emploie déjà. Remplacé partout sur le web (34 emplois) | Le front, relecture de la #684 (11 décembre 2026) |
| Web et mobile : la sorte de client (`clientType.individual`, `clientType.legal_entity`) | « Particulier » / « Société » ; « شخص » / « شركة » | — | **Tranché par le PO (11 décembre 2026).** « Personne physique / morale » (« شخص طبيعي / معنوي ») sont des termes juridiques ; le mobile disait déjà les mots parlés | Le front, relecture de la #684 (11 décembre 2026) |
| Web : l'en-tête de colonne « Actions » (`*.actions`) | « شنوّة تعمل » | — | **Tranché par le PO (11 décembre 2026).** « إجراءات » est littéraire ; le mobile n'écrit jamais « إجراء » pour une action. Remplacé dans les 6 messages du web | Le mobile, relecture de la #683 (11 décembre 2026) |
| Web : « après la virgule » (les décimales d'une quantité, d'un montant, d'un nombre) | « بعد الفاصلة » | — | « الفاصل » seul est le séparateur ; la virgule décimale est « الفاصلة ». Remplacé dans les 15 messages du web qui disaient « بعد الفاصل ». « فاصل الآلاف » (le séparateur des milliers) ne change pas | Le mobile, relecture de la #683 (11 décembre 2026) |

## 9. Reste à faire

- Traduire les pages de connexion et d'erreur quand elles existeront.
- Faire relire l'arabe par un locuteur natif : les traductions actuelles sont
  correctes mais n'ont pas été validées par quelqu'un du métier, et le vocabulaire
  des travaux publics a ses usages.
- Envisager `next-intl/plugin` en mode typé (`AppConfig`) pour que `t('clé')`
  échoue à la compilation quand la clé n'existe pas.
