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
/** An Arabic letter: the alphabet, its digits, the letters beyond it, the tatweel. */
const LETTER = '[\\u0621-\\u064A\\u0660-\\u0669\\u066E-\\u06D3\\u0640]';
/** A word on its own: no Arabic letter right before or after it, whatever stands there — a space, a stop, the end. */
const word = (words: string) => new RegExp(`(?<!${LETTER})(?:${words})(?!${LETTER})`, 'u');
/** The marks (tanween, harakat, shadda, sukun), taken out before the words are looked for: « لم » with its marks is still « لم », and « لما » (when) with its shadda is never « لم ». */
const MARKS = /[\u064B-\u0652]/gu;

/** Looked for in the text as written: the marks are what they refuse. */
const MARKED = [
  /[\u064B-\u064D]/u, // tanween, the word said without it
  /جار\u064D/u, // قاعدين
];

/** Looked for in the text without its marks. */
const WRITTEN = [
  /لا [يت]وجد/u, // ما فماش, حتى — « لا توجد » too
  /يمكن/u, // ينجّم
  /تعذر/u, // ما نجّمناش
  word('(?:ا|ت|ي|بال|ال)?نقر(?:ة|ت)?'), // اضغط — never « نقراو », we read
  /اتصل ب/u, // كلّم
  /يرجى|الرجاء/u, // —
  word('سوف|لقد'), // —
  word('هذه'), // هذي
  word('ليس'), // موش
  /أعد المحاولة|البريد الإلكتروني|كلمة المرور|الخادم/u, // عاود جرّب, الإيميل, كلمة السر, السيرفور
  word('تمت?'), // a passive in tounsi: تسجّل, تبدّل
  word('لن|لم'), // ما…ش, مازال ما…
  /حاليا/u, // توّا
  /فشل/u, // ما تعداش
  word('أعد'), // عاود
];

const isWritten = (text: string) => {
  const plain = text.replace(MARKS, '');
  return MARKED.some((turn) => turn.test(text)) || WRITTEN.some((turn) => turn.test(plain));
};

describe('the Arabic of the phone', () => {
  it('is tounsi: none of the written turns it used to have', () => {
    const written = textsOf(ar).filter(([, text]) => isWritten(text));
    expect(written).toEqual([]);
  });

  it('reads a word with or without its marks, and only as a whole word', () => {
    // Refused, marked or not, followed by a stop or not.
    for (const text of ['لم يكمل', 'ل\u064Eم\u0652 يكمل', 'لم\u0652 يكمل', 'لن\u0652 يرجع', 'الحضور تم\u064E\u0651.', 'الحضور تم\u0651ت.', 'كي تعمل نقرة', 'لا توجد مهمة', 'جار\u064D', 'حاضر\u064Bا']) {
      expect([text, isWritten(text)]).toEqual([text, true]);
    }
    // Tounsi, never taken for one of them.
    for (const text of ['لم\u0651ا يكمل', 'لما يكمل', 'قاعدين نقراو', 'جاري الخدمة', 'بالريتم', 'القديمة']) {
      expect([text, isWritten(text)]).toEqual([text, false]);
    }
  });
});
