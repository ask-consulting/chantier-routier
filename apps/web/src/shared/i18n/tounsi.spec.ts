import { describe, expect, it } from 'vitest';
import ar from '../../../messages/ar.json';

/**
 * The web in tounsi (the PO's decision): the literary turns the phone refuses
 * too (apps/mobile/src/test/guards/tounsi.spec.ts) — one table for both apps,
 * in the PR that brought this guard. Each pattern, and what is said instead:
 */
const LETTER = '[\\u0621-\\u064A\\u0660-\\u0669\\u066E-\\u06D3\\u0640]';
/**
 * The marks (tanween, vowels, shadda, sukun) taken off before the written
 * patterns are tried, as on the phone (#460): « لَمْ » and « تمَّ » read as
 * « لم » and « تم », « لمّا » as « لما ». The tanween is looked for on the raw text.
 */
const plain = (text: string) => text.replace(/[\u064B-\u0652]/gu, '');
/** A whole word: no Arabic letter just before nor just after. */
const word = (text: string) => new RegExp(`(?<!${LETTER})(?:${text})(?!${LETTER})`, 'u');
/** Looked for on the raw text: the marks themselves. */
const RAW: [RegExp, string][] = [
  [/[\u064B-\u064D]/u, 'tanween: the word as said, without it'],
  [/جار\u064D/u, 'قاعدين + verb'],
];
/** Looked for on the text without its marks. */
const WRITTEN: [RegExp, string][] = [
  [/لا [يت]وجد/u, 'ما فماش / حتى X'],
  [/يمكن/u, 'ينجّم / ما ينجّمش / ما تنجّمش'],
  [/تعذر/u, 'ما نجّمناش + verb'],
  // To click (انقر, تنقر, بالنقر, نقرة), never « نقراو », we read.
  [word('(?:ا|ت|ي|بال|ال)?نقر(?:ة|ت)?'), 'اضغط على'],
  [/اتصل ب/u, 'كلّم'],
  [/يرجى|الرجاء/u, 'the request said plainly'],
  [word('سوف'), 'left out'],
  [word('لقد'), 'left out'],
  [word('هذه'), 'هذي, after its noun'],
  [word('ليس'), 'موش'],
  [word('تمت?'), 'a tounsi passive: تسجّل, تبدّل, تسكّر'],
  [/أعد المحاولة/u, 'عاود جرّب'],
  [/البريد الإلكتروني/u, 'الإيميل'],
  [/كلمة المرور/u, 'كلمة السر'],
  [/الخادم/u, 'السيرفور'],
  [word('لن'), 'ما…ش'],
  [word('لم'), 'مازال ما… / ما…ش'],
  [/حاليا/u, 'توّا / لتوّا'],
  [/فشل/u, 'ما تعداش'],
  [word('أعد'), 'عاود'],
];
const isLiterary = (text: string) => RAW.some(([pattern]) => pattern.test(text)) || WRITTEN.some(([pattern]) => pattern.test(plain(text)));

/**
 * Still literary, to say in tounsi screen by screen: this list only shrinks.
 * A key said in tounsi is taken out of it; a new literary text is never added.
 */
const NOT_YET = [
  'access.deleteError',
  'addSheet.soon',
  'common.loading',
  'companySwitcher.failed',
  'contract.mayBeRecorded',
  'devices.actionFailed',
  'devices.empty',
  'devices.error',
  'expenseEntry.errors.failed',
  'expenseEntry.errors.receiptFileId',
  'expenseEntry.errors.spentOn',
  'feed.demoNotice',
  'feed.writeComment',
  'form.errors.afterEquipmentAvailable',
  'form.errors.assignmentHistoryLocked',
  'form.errors.endBeforeStart',
  'form.errors.planHasExpenses',
  'journal.clockAdjusted',
  'journal.loadError',
  'materials.errors.save',
  'materials.errors.unitInUse',
  'materials.loadError',
  'materials.removeDescription',
  'member.from',
  'member.loadError',
  'myWorksites.chooseWorker',
  'myWorksites.materialErrors.already',
  'myWorksites.noPlan',
  'myWorksites.progressChanged',
  'myWorksites.saveError',
  'myWorksites.tasksHint',
  'myWorksites.todoTitle',
  'notifications.demoNotice',
  'notifications.earlier',
  'notifications.empty',
  'planning.choosePlan',
  'planning.errorDates',
  'planning.errorUnknown',
  'planning.loadError',
  'planning.noDates',
  'planning.proposedHint',
  'planning.restartDescription',
  'publish.demoAfter',
  'publish.error.empty',
  'publish.offline',
  'publish.published',
  'purchases.closeDescription',
  'purchases.endFailed',
  'purchases.errors.deliveredOn',
  'purchases.receipt.partial',
  'purchases.receiveDescription',
  'purchases.receiveFailed',
  'team.loadError',
  'team.locked',
  'team.lockedCorrectable',
  'team.notTapped',
  'team.reasonPlaceholder',
  'team.saveError',
  'workerMonth.loadError',
  'worksiteExpenses.cancelDescription',
  'worksiteExpenses.cancelFailed',
  'worksiteExpenses.loadError',
  'worksiteExpenses.receiptFailed',
  'worksites.actionFailed',
  'worksites.budgetHint',
  'worksites.noResultDescription',
  'worksites.schedule.onSchedule',
  'worksites.schedule.overdue',
  'worksites.schedule.upcoming',
];

type Tree = { [key: string]: string | Tree };
const messagesOf = (tree: Tree, path = ''): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) => (typeof value === 'string' ? [[`${path}${key}`, value] as [string, string]] : messagesOf(value, `${path}${key}.`)));

const literary = messagesOf(ar as Tree)
  .filter(([, message]) => isLiterary(message))
  .map(([key]) => key);

describe('the web in tounsi', () => {
  it('reads the patterns as words', () => {
    expect(word('لم').test('ما لم يصل')).toBe(true);
    expect(word('لم').test('العلم')).toBe(false);
    // Marks written as escapes, as on the phone (#460): « لما » (when) is no « لم ».
    for (const text of ['ل\u064Eم\u0652 يصل', 'لم\u0652 يصل', 'لن\u0652 يصل', 'تم\u064E\u0651.', 'تم\u0651ت.', 'نقرة', 'لا توجد', 'جار\u064D', 'شكر\u064Bا']) {
      expect({ text, literary: isLiterary(text) }).toEqual({ text, literary: true });
    }
    for (const text of ['لم\u0651ا يوصل', 'لما يوصل', 'ما نج\u0651مناش نقراو', 'جاري الخدمة', 'بالريتم', 'القديمة']) {
      expect({ text, literary: isLiterary(text) }).toEqual({ text, literary: false });
    }
  });

  it('says nothing new in literary Arabic', () => {
    expect(literary.filter((key) => !NOT_YET.includes(key))).toEqual([]);
  });

  it('takes a key out of the list once it is said in tounsi', () => {
    expect(NOT_YET.filter((key) => !literary.includes(key))).toEqual([]);
  });
});
