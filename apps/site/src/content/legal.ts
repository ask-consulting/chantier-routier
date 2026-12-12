import type { Lang } from './copy';

/**
 * The privacy policy and the account deletion page, in the showcase's three
 * languages. It says what the app does today (docs/32, the app's
 * « Confidentialité » screen): nothing is said here that the app does not do,
 * and nothing it does is left out. Still to be read by a lawyer.
 *
 * Décision du PO, 2026-12-11, for the deletion page:
 * - a request is dealt with within 30 days;
 * - who asks is checked by a reply to the e-mail, sent from the account's own
 *   address (an account has an e-mail, never a phone number);
 * - what the person entered for the company stays in its records, 3 years
 *   after the company stops using Chantia, then made anonymous;
 * - the company's legal name and the INPDP are the lawyer's to add.
 *
 * Nothing on the server deletes an account on request nor makes data
 * anonymous after 3 years yet (docs/32): the requests are dealt with by hand.
 *
 * `{email}` is the contact address, put in at render.
 */
export interface LegalSection {
  title: string;
  items: readonly string[];
  /** Steps to follow, in their order. */
  ordered?: boolean;
}
export interface LegalPage {
  title: string;
  description: string;
  updated: string;
  intro: string;
  sections: readonly LegalSection[];
  /** The button that opens the visitor's own mail app — nothing is sent from the page. */
  mail: { label: string; subject: string };
}
export type LegalPageId = 'privacy' | 'deletion';

/** The day these texts were last changed: said on both pages. */
export const LEGAL_UPDATED = '2026-12-12';

export const legal: Record<Lang, { privacy: LegalPage; deletion: LegalPage; footer: { privacy: string; deletion: string; home: string } }> = {
  fr: {
    footer: { privacy: 'Confidentialité', deletion: 'Supprimer son compte', home: 'Accueil' },
    privacy: {
      title: 'Politique de confidentialité',
      description: 'Les données que Chantia recueille, pourquoi, où elles vont, combien de temps elles sont gardées, et vos droits.',
      updated: 'Mise à jour le 12 décembre 2026',
      intro:
        'Chantia sert aux entreprises à suivre leurs chantiers. Cette page dit quelles données Chantia recueille, pourquoi, où elles vont, combien de temps elles sont gardées, et comment exercer vos droits. Elle vaut pour l’application web, l’application mobile et ce site.',
      sections: [
        {
          title: 'Les données recueillies, et pourquoi',
          items: [
            'Votre compte : nom, adresse e-mail et langue. Pour vous connecter, et pour que votre entreprise vous reconnaisse. Le compte est créé par votre entreprise, sur invitation.',
            'Ce que vous saisissez pour votre entreprise : pointage, dépenses et remboursements, quantités, journal de chantier, contrôles. Pour suivre le chantier, son coût et la paie.',
            'Les photos que vous ajoutez. Elles sont décrites plus bas.',
            'Vos appareils : le type de navigateur ou de téléphone, pour la liste « Mes appareils », d’où l’on ferme une connexion à distance.',
            'Le formulaire d’inscription de ce site : le nom de l’entreprise, un numéro de téléphone et le type de chantiers. Pour vous rappeler.',
            'Chantia ne lit ni vos contacts, ni le micro, ni vos autres fichiers. Il n’y a ni publicité, ni mesure d’audience, ni identifiant publicitaire.',
          ],
        },
        {
          title: 'Les photos',
          items: [
            'Seulement celles que vous ajoutez (chantier, justificatif, bon de livraison, contrôle, journal) : prises avec l’appareil photo dans l’application sur téléphone, ou choisies dans vos fichiers dans l’application web.',
            'L’application sur téléphone les réduit avant l’envoi. Le serveur retire leurs métadonnées, comme l’endroit où la photo a été prise, avant de les garder. Il n’en garde que l’orientation et le profil de couleur.',
            'Un justificatif en PDF est gardé tel quel.',
          ],
        },
        {
          title: 'Qui les voit',
          items: [
            'Votre entreprise voit ce que vous saisissez, selon les droits qu’elle donne à chacun. Les données de chaque entreprise sont séparées de celles des autres.',
            'Rien n’est vendu ni donné à d’autres.',
          ],
        },
        {
          title: 'Où elles sont traitées',
          items: [
            'Chantia s’appuie sur des prestataires qui traitent les données pour son compte, sur des serveurs situés hors de Tunisie :',
            'Supabase : la base de données et les fichiers, dans un espace privé.',
            'Render : le serveur de l’application.',
            'Sentry : le suivi des erreurs du serveur, sans le contenu des requêtes ni le compte. Les e-mails, numéros et identifiants y sont masqués ; seul le type de navigateur ou de téléphone est envoyé.',
            'Brevo : les e-mails d’invitation, de mot de passe et de contact.',
            'Les échanges entre l’application et le serveur sont chiffrés (HTTPS).',
          ],
        },
        {
          title: 'Sur votre téléphone',
          items: [
            'Votre connexion est gardée dans le coffre-fort du téléphone.',
            'Ce qui attend le réseau est gardé pour votre compte seulement, 7 jours au plus, et effacé quand vous quittez le compte.',
            'Aucun montant lu n’est gardé sur le téléphone, ni dans ses sauvegardes.',
          ],
        },
        {
          title: 'Combien de temps',
          items: ['Vos données sont gardées tant que votre entreprise utilise Chantia, puis 3 ans après la fin de son utilisation. Elles sont ensuite rendues anonymes.'],
        },
        {
          title: 'Vos droits',
          items: [
            'Vous pouvez demander à voir vos données, à les corriger ou à les faire effacer. Écrivez à {email} depuis l’adresse e-mail de votre compte.',
            'Pour supprimer votre compte, la page « Supprimer son compte » dit comment faire.',
          ],
        },
      ],
      mail: { label: 'Écrire à {email}', subject: 'Confidentialité' },
    },
    deletion: {
      title: 'Supprimer son compte Chantia',
      description: 'Demander la suppression de son compte Chantia sans l’application : la démarche, ce qui est supprimé, ce qui est gardé, et le délai.',
      updated: 'Mise à jour le 12 décembre 2026',
      intro: 'Vous pouvez demander la suppression de votre compte Chantia sans passer par l’application.',
      sections: [
        {
          title: 'La démarche',
          ordered: true,
          items: [
            'Écrivez à {email}, avec pour objet « Suppression de compte ».',
            'Envoyez-le depuis l’adresse e-mail de votre compte.',
            'Nous pouvons vous écrire pour confirmer que la demande vient bien de vous. Ne nous envoyez jamais votre mot de passe.',
          ],
        },
        {
          title: 'Ce qui est supprimé',
          items: ['Votre compte : nom, adresse e-mail et langue, votre mot de passe, vos connexions et la liste de vos appareils. Vous ne pouvez plus vous connecter.'],
        },
        {
          title: 'Ce qui est gardé, et combien de temps',
          items: [
            'Ce que vous avez saisi pour votre entreprise (pointage, dépenses, quantités, journal, contrôles, photos) fait partie de ses registres : la paie et le coût de ses chantiers en dépendent.',
            'Il est gardé pour elle tant qu’elle utilise Chantia, puis 3 ans après la fin de son utilisation. Il est ensuite rendu anonyme.',
            'Pour supprimer toutes les données d’une entreprise, son responsable nous écrit de la même façon.',
          ],
        },
        {
          title: 'Le délai',
          items: ['La demande est traitée dans les 30 jours. Nous vous confirmons la suppression par e-mail.'],
        },
      ],
      mail: { label: 'Écrire à {email}', subject: 'Suppression de compte' },
    },
  },
  ar: {
    footer: { privacy: 'الخصوصية', deletion: 'فسّخ الكونت متاعك', home: 'الصفحة الأولى' },
    privacy: {
      title: 'الخصوصية',
      description: 'شنوّة المعطيات اللي تلمّها Chantia، علاش، وين تمشي، قدّاش تتحفظ، والحقوق متاعك.',
      updated: 'آخر تبديل نهار 12 ديسمبر 2026',
      intro:
        'Chantia تعاون الشركات باش يتبّعو الشانتيات متاعهم. الصفحة هاذي تقلّك شنوّة المعطيات اللي تلمّها Chantia، علاش، وين تمشي، قدّاش تتحفظ، وكيفاش تطلب حقوقك. تخصّ التطبيقة على الويب، التطبيقة على التليفون والسيت هذا.',
      sections: [
        {
          title: 'شنوّة نلمّو، وعلاش',
          items: [
            'الكونت متاعك: الإسم، الإيميل واللغة. باش تدخل، وباش الشركة متاعك تعرفك. الكونت تحلّو الشركة متاعك، بدعوة.',
            'اللي تدخّلو للشركة متاعك: الحضور، المصاريف والفلوس اللي ترجعلك، الكميات، كرّاس الشانتي، الكونترول. باش تتبّع الشانتي، الكلفة متاعو والخلاص.',
            'التصاور اللي تزيدهم. نحكيو عليهم لوطة.',
            'التليفونات متاعك: نوع النافيڨاتور ولا التليفون، لـ « التليفونات متاعي »، اللي منها تنجّم تسكّر كونيكسيون من بعيد.',
            'الفورمولار متاع التسجيل في السيت هذا: إسم الشركة، نومرو تليفون ونوع الشانتيات. باش نكلّموك.',
            'Chantia ما تقراش الكونتاكتات، لا الميكرو، لا الفيشيات لوخرين. ما فيهاش بوبليسيتي، ما تحسبش شكون يدخل، وما عندهاش معرّف للبوبليسيتي.',
          ],
        },
        {
          title: 'التصاور',
          items: [
            'كان اللي تزيدهم إنت (الشانتي، وصل المصروف، وصل التسليم، كونترول، الكرّاس): مصوّرين بالكاميرا في التطبيقة على التليفون، ولا مختارين من الفيشيات متاعك في التطبيقة على الويب.',
            'التطبيقة على التليفون تصغّرهم قبل ما تبعثهم. السيرفور ينحّي منهم المعلومات المخبّية، كيف البلاصة وين تصوّرت التصويرة، قبل ما يحفظهم. ما يخلّي منهم كان كيفاش مدوّرين والألوان متاعهم.',
            'كل وثيقة PDF تتحفظ كيف ما هي.',
          ],
        },
        {
          title: 'شكون يشوفهم',
          items: [
            'الشركة متاعك تشوف اللي تدخّلو، حسب الحقوق اللي تعطيها لكل واحد. المعطيات متاع كل شركة وحدها، بعيد على لوخرين.',
            'حتى شي ما يتباع وما يتعطى لحدّ آخر.',
          ],
        },
        {
          title: 'وين يتعالجو',
          items: [
            'Chantia تخدم مع شركات تعالج المعطيات في بلاصتها، على سيرفورات برّا تونس:',
            'Supabase: البازة والفيشيات، في بلاصة خاصّة.',
            'Render: السيرفور متاع التطبيقة.',
            'Sentry: تتبّع الغلطات متاع السيرفور، من غير محتوى الطلبات ولا الكونت. الإيميلات والنومروات مخبّيين، وكان نوع النافيڨاتور ولا التليفون اللي يتبعث.',
            'Brevo: الإيميلات متاع الدعوة، كلمة السر والكونتاكت.',
            'اللي يتبعث بين التطبيقة والسيرفور مشفّر (HTTPS).',
          ],
        },
        {
          title: 'على التليفون متاعك',
          items: [
            'الكونيكسيون متاعك محفوظة في الخزنة متاع التليفون.',
            'اللي يستنّى الشبكة محفوظ للكونت متاعك برك، 7 أيّام على الأكثر، ويتفسخ وقت اللي تخرج من الكونت.',
            'حتى مبلغ تقراه ما يتحفظ على التليفون، ولا في النسخ متاعو.',
          ],
        },
        {
          title: 'قدّاش تتحفظ',
          items: ['المعطيات متاعك تتحفظ ما دام الشركة متاعك تستعمل في Chantia، وزيد 3 سنين بعد ما تحبس. من بعد تولّي من غير إسم: ما عادش يبان متاع شكون.'],
        },
        {
          title: 'الحقوق متاعك',
          items: [
            'تنجّم تطلب تشوف المعطيات متاعك، تصلّحها ولا تفسخها. ابعثلنا لـ {email} من الإيميل متاع الكونت متاعك.',
            'باش تفسخ الكونت متاعك، الصفحة « فسّخ الكونت متاعك » تقلّك كيفاش.',
          ],
        },
      ],
      mail: { label: 'ابعث لـ {email}', subject: 'Confidentialité' },
    },
    deletion: {
      title: 'فسّخ الكونت متاعك في Chantia',
      description: 'كيفاش تطلب تفسخ الكونت متاعك في Chantia من غير التطبيقة: شنوّة يتفسخ، شنوّة يتحفظ، وقدّاش ياخو وقت.',
      updated: 'آخر تبديل نهار 12 ديسمبر 2026',
      intro: 'تنجّم تطلب تفسخ الكونت متاعك في Chantia من غير ما تتعدّى على التطبيقة.',
      sections: [
        {
          title: 'كيفاش',
          ordered: true,
          items: [
            'ابعث إيميل لـ {email}، والموضوع « Suppression de compte ».',
            'ابعثو من الإيميل متاع الكونت متاعك.',
            'ينجّم نكتبولك باش نتأكّدو اللي الطلب جاي منّك إنت. عمرك ما تبعثلنا كلمة السر متاعك.',
          ],
        },
        {
          title: 'شنوّة يتفسخ',
          items: ['الكونت متاعك: الإسم، الإيميل واللغة، كلمة السر، الكونيكسيونات متاعك وليستة التليفونات متاعك. ما عادش تنجّم تدخل.'],
        },
        {
          title: 'شنوّة يتحفظ، وقدّاش',
          items: [
            'اللي دخّلتو للشركة متاعك (الحضور، المصاريف، الكميات، الكرّاس، الكونترول، التصاور) ولّى من الدفاتر متاعها: الخلاص والكلفة متاع الشانتيات متاعها مبنيين عليه.',
            'يتحفظلها ما دامها تستعمل في Chantia، وزيد 3 سنين بعد ما تحبس. من بعد يولّي من غير إسم: ما عادش يبان متاع شكون.',
            'باش تتفسخ المعطيات الكل متاع شركة، المسؤول متاعها يبعثلنا بنفس الطريقة.',
          ],
        },
        {
          title: 'قدّاش ياخو وقت',
          items: ['الطلب يتعالج في 30 يوم على الأكثر. نأكّدولك بالإيميل وقت اللي يتفسخ.'],
        },
      ],
      mail: { label: 'ابعث لـ {email}', subject: 'Suppression de compte' },
    },
  },
  la: {
    footer: { privacy: 'Confidentialité', deletion: 'Fassakh el compte mta3ek', home: 'El page el louwla' },
    privacy: {
      title: 'Confidentialité',
      description: 'Chnouwa el ma3tayét elli tlemmha Chantia, 3lech, win temchi, 9addech tet7fadh, w el 7ou9ou9 mta3ek.',
      updated: 'Ekher tabdil nhar 12 décembre 2026',
      intro:
        'Chantia t3awen el charikét bech ytab3ou el chantiyét mta3hom. El page hédhi t9ollek chnouwa el ma3tayét elli tlemmha Chantia, 3lech, win temchi, 9addech tet7fadh, w kifech totlob 7ou9ou9ek. Tkhos l\'application 3al web, l\'application 3al téléphone w el site hédha.',
      sections: [
        {
          title: 'Chnouwa nlemmou, w 3lech',
          items: [
            'El compte mta3ek : el esm, el email w el logha. Bech todkhel, w bech el charika mta3ek ta3rfek. El compte t7ellou el charika mta3ek, b da3wa.',
            'Elli tdakhlou lel charika mta3ek : el 7dhour, el masarif w el flous elli tarja3lek, el kammiyét, kerrés el chantier, el contrôle. Bech ttab3 el chantier, el koulfa mta3ou w el khlas.',
            'El tsawer elli tzidhom. N7kiw 3lihom louta.',
            'El téléphonét mta3ek : naw3 el navigateur walla el téléphone, l « El téléphonét mta3i », elli menha tnajjem tsakker connexion men b3id.',
            'El formulaire mta3 el tasjil fel site hédha : esm el charika, noumrou téléphone w naw3 el chantiyét. Bech nkallmouk.',
            'Chantia ma t9rach el contacts, la el micro, la el fichiyét lokhrin. Ma fihech publicité, ma t7sebch chkoun yodkhel, w ma 3andhech identifiant lel publicité.',
          ],
        },
        {
          title: 'El tsawer',
          items: [
            'Ken elli tzidhom enti (el chantier, facture, wasl el taslim, contrôle, el kerrés) : msawrin bel caméra fel application 3al téléphone, walla mokhtarin men fichiyétek fel application 3al web.',
            'El application 3al téléphone tsaghgharhom 9bal ma tab3athhom. El serveur yna77i menhom el ma3loumét el mkhabya, kima el blassa win tsawret el tsawira, 9bal ma y7fadhhom. Ma ykhalli menhom ken kifech mdawrin w el alwén mta3hom.',
            'Kol wathi9a PDF tet7fadh kima hiya.',
          ],
        },
        {
          title: 'Chkoun ychoufhom',
          items: [
            'El charika mta3ek tchouf elli tdakhlou, 7asb el 7ou9ou9 elli ta3tiha l kol wa7ed. El ma3tayét mta3 kol charika wa7dha, b3id 3al lokhrin.',
            '7atta chay ma yetbé3 w ma yet3ta l 7add akher.',
          ],
        },
        {
          title: 'Win yet3aljou',
          items: [
            'Chantia tekhdem m3a charikét t3alej el ma3tayét fi blasetha, 3la serveurét barra Tounes :',
            'Supabase : el base w el fichiyét, fi blassa khassa.',
            'Render : el serveur mta3 l\'application.',
            'Sentry : tatabbo3 el ghaltét mta3 el serveur, men ghir el contenu mta3 el talabét w la el compte. El emailét w el noumrouwét mkhabyin, w ken naw3 el navigateur walla el téléphone elli yetb3ath.',
            'Brevo : el emailét mta3 el da3wa, el mot de passe w el contact.',
            'Elli yetb3ath bin l\'application w el serveur mchaffer (HTTPS).',
          ],
        },
        {
          title: '3al téléphone mta3ek',
          items: [
            'El connexion mta3ek ma7foudha fel khazna mta3 el téléphone.',
            'Elli yestanna el réseau ma7fouth lel compte mta3ek berk, 7 iyyém 3al akther, w yetfasakh wa9t elli tokhrej mel compte.',
            '7atta mablagh te9rah ma yet7fadh 3al téléphone, walla fel copies mta3ou.',
          ],
        },
        {
          title: '9addech tet7fadh',
          items: ['El ma3tayét mta3ek tet7fadh ma dem el charika mta3ek testa3mel fi Chantia, w zid 3 snin ba3d ma te7bes. Men ba3d twalli men ghir esm : ma 3adech ybén mta3 chkoun.'],
        },
        {
          title: 'El 7ou9ou9 mta3ek',
          items: [
            'Tnajjem totlob tchouf el ma3tayét mta3ek, tsalla7ha walla tfasakhha. Eb3athelna l {email} mel email mta3 el compte mta3ek.',
            'Bech tfasakh el compte mta3ek, el page « Fassakh el compte mta3ek » t9ollek kifech.',
          ],
        },
      ],
      mail: { label: 'Eb3ath l {email}', subject: 'Confidentialité' },
    },
    deletion: {
      title: 'Fassakh el compte mta3ek fi Chantia',
      description: 'Kifech totlob tfasakh el compte mta3ek fi Chantia men ghir l\'application : chnouwa yetfasakh, chnouwa yet7fadh, w 9addech yekhou wa9t.',
      updated: 'Ekher tabdil nhar 12 décembre 2026',
      intro: 'Tnajjem totlob tfasakh el compte mta3ek fi Chantia men ghir ma tet3adda 3al application.',
      sections: [
        {
          title: 'Kifech',
          ordered: true,
          items: [
            'Eb3ath email l {email}, w el sujet « Suppression de compte ».',
            'Eb3athou mel email mta3 el compte mta3ek.',
            'Ynajjem nektboulek bech net2akdou elli el talab jé mennek enti. 3omrek ma teb3athelna el mot de passe mta3ek.',
          ],
        },
        {
          title: 'Chnouwa yetfasakh',
          items: ['El compte mta3ek : el esm, el email w el logha, el mot de passe, el connexions mta3ek w liste el téléphonét mta3ek. Ma 3adech tnajjem todkhel.'],
        },
        {
          title: 'Chnouwa yet7fadh, w 9addech',
          items: [
            'Elli dakhaltou lel charika mta3ek (el 7dhour, el masarif, el kammiyét, el kerrés, el contrôle, el tsawer) walla mel dfater mta3ha : el khlas w el koulfa mta3 el chantiyét mta3ha mabniyin 3lih.',
            'Yet7fadhelha ma demha testa3mel fi Chantia, w zid 3 snin ba3d ma te7bes. Men ba3d ywalli men ghir esm : ma 3adech ybén mta3 chkoun.',
            'Bech yetfasakh el ma3tayét el kol mta3 charika, el mas2oul mta3ha yeb3athelna b nafs el tari9a.',
          ],
        },
        {
          title: '9addech yekhou wa9t',
          items: ['El talab yet3alej fi 30 youm 3al akther. Nakkdoulek bel email wa9t elli yetfasakh.'],
        },
      ],
      mail: { label: 'Eb3ath l {email}', subject: 'Suppression de compte' },
    },
  },
};
