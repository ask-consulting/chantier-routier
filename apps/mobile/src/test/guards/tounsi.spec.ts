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
const WRITTEN = [
  /[ً-ٍ]/, // tanween (« حاضرًا »)
  /لا يوجد/, // ما فماش, حتى
  /يمكن/, // ينجّم
  /تعذّ?ر/, // ما نجّمناش
  /انقر/, // اضغط
  /اتصل ب/, // كلّم
  /يرجى|الرجاء/, // —
  /(^|\s)(سوف|لقد)(\s|$)/, // —
  /(^|\s)هذه(\s|$)/, // هذي
  /(^|\s)ليس(\s|$)/, // موش
  /جارٍ|(^|\s)تمّ?(\s|$)|أعد المحاولة|البريد الإلكتروني|كلمة المرور|الخادم/, // قاعدين, عاود جرّب, الإيميل, كلمة السر, السيرفور
  /(^|\s)(لن|لم)(\s|$)/, // ما…ش, مازال ما…
  /حاليا/, // توّا
  /فشل/, // ما تعداش
  /(^|\s)أعد(\s|$)/, // عاود
];

describe('the Arabic of the phone', () => {
  it('is tounsi: none of the written turns it used to have', () => {
    const written = textsOf(ar).filter(([, text]) => WRITTEN.some((turn) => turn.test(text)));
    expect(written).toEqual([]);
  });
});
