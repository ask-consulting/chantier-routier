/**
 * The messages the web and the mobile app say alike — signing in, the API's
 * refusals — kept once, in French and Arabic. Each app adds its own; the web
 * takes these keys over in a PR of its own.
 *
 * Placeholders are `{name}`, as next-intl reads them.
 */
export type Messages = { [key: string]: string | Messages };

export const SHARED_MESSAGES = {
  fr: {
    signIn: {
      title: 'Connexion',
      email: 'Adresse e-mail',
      password: 'Mot de passe',
      submit: 'Se connecter',
      submitting: 'Connexion…',
      invalidCredentials: 'Adresse ou mot de passe incorrect.',
      disabled: 'Ce compte a été désactivé.',
    },
    apiErrors: {
      network: 'Pas de connexion. Vérifiez le réseau.',
      timeout: 'Le serveur ne répond pas. Réessayez dans un instant.',
      tooMany: 'Trop d’essais. Réessayez dans un quart d’heure.',
      unknown: 'L’opération a échoué. Réessayez.',
    },
  },
  ar: {
    signIn: {
      title: 'تسجيل الدخول',
      email: 'البريد الإلكتروني',
      password: 'كلمة المرور',
      submit: 'دخول',
      submitting: 'جارٍ الدخول…',
      invalidCredentials: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
      disabled: 'تم تعطيل هذا الحساب.',
    },
    apiErrors: {
      network: 'لا يوجد اتصال. تحقّق من الشبكة.',
      timeout: 'الخادم لا يستجيب. أعد المحاولة بعد لحظة.',
      tooMany: 'محاولات كثيرة جدا. أعد المحاولة بعد ربع ساعة.',
      unknown: 'فشلت العملية. أعد المحاولة.',
    },
  },
} as const satisfies Record<'fr' | 'ar', Messages>;

/** The plural forms a language may use (`Intl.PluralRules`); `other` is always there. */
export const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;

/**
 * A plural message: its forms only, `other` among them — `{ one: '1 jour',
 * other: '{count} jours' }`. Arabic uses all six; French, two. One key all
 * the same: the languages need not have the same forms.
 */
export function isPlural(value: string | Messages): value is Record<string, string> {
  if (typeof value === 'string' || !('other' in value)) {
    return false;
  }
  return Object.entries(value).every(
    ([form, text]) => (PLURAL_FORMS as readonly string[]).includes(form) && typeof text === 'string',
  );
}

/** Every key of a message tree, dotted: `signIn.title`. A plural counts as one key. */
export function messageKeys(messages: Messages, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' || isPlural(value) ? [`${prefix}${key}`] : messageKeys(value, `${prefix}${key}.`),
  );
}

/** The keys one language has and the other lacks, both ways: empty when they match. */
export function missingKeys(a: Messages, b: Messages): { onlyInFirst: string[]; onlyInSecond: string[] } {
  const first = new Set(messageKeys(a));
  const second = new Set(messageKeys(b));
  return {
    onlyInFirst: [...first].filter((key) => !second.has(key)).sort(),
    onlyInSecond: [...second].filter((key) => !first.has(key)).sort(),
  };
}
