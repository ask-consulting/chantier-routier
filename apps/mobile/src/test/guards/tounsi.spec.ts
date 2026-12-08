import { isPlural, type Messages } from '@chantia/shared';
import { ar } from '@/shared/i18n/messages/ar';

/** Every text of a tree, a plural's forms included, by its dotted key. */
function textsOf(node: Messages, path = ''): [string, string][] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[`${path}${key}`, value] as [string, string]]
      : isPlural(value)
        ? Object.entries(value as Record<string, string>).map(([form, text]) => [`${path}${key}.${form}`, text] as [string, string])
        : textsOf(value as Messages, `${path}${key}.`),
  );
}

/**
 * The phone speaks tounsi (PO, 2026-12-08): the turns of written Arabic it
 * used to have stay out — the words the site says instead in comments. The
 * same list as the web's guard, agreed with the front.
 */
/**
 * An Arabic letter: the alphabet and its marks, its digits, the letters
 * beyond it, the tatweel. The marks count, so « لمّا » (when) is never read as
 * « لم ».
 */
const LETTER = '[\\u0621-\\u0652\\u0660-\\u0669\\u066E-\\u06D3\\u0640]';
/** A word on its own: no Arabic letter right before or after it, whatever stands there — a space, a stop, the end. */
const word = (words: string) => new RegExp(`(?<!${LETTER})(?:${words})(?!${LETTER})`, 'u');

const WRITTEN = [
  /[\u064B-\u064D]/, // tanween (« حاضرًا »)
  /لا [يت]وجد/, // ما فماش, حتى — « لا توجد » too
  /يمكن/, // ينجّم
  /تعذّ?ر/, // ما نجّمناش
  word('(?:ا|ت|ي|بال|ال)?نقر(?:ة|ت)?'), // اضغط — never « نقراو », we read
  /اتصل ب/, // كلّم
  /يرجى|الرجاء/, // —
  word('سوف|لقد'), // —
  word('هذه'), // هذي
  word('ليس'), // موش
  /جار\u064D|أعد المحاولة|البريد الإلكتروني|كلمة المرور|الخادم/, // قاعدين, عاود جرّب, الإيميل, كلمة السر, السيرفور
  word('تمّ?ت?'), // a passive in tounsi: تسجّل, تبدّل
  word('لن|لم'), // ما…ش, مازال ما…
  /حاليا/, // توّا
  /فشل/, // ما تعداش
  word('أعد'), // عاود
];

describe('the Arabic of the phone', () => {
  it('is tounsi: none of the written turns it used to have', () => {
    const written = textsOf(ar).filter(([, text]) => WRITTEN.some((turn) => turn.test(text)));
    expect(written).toEqual([]);
  });
});
