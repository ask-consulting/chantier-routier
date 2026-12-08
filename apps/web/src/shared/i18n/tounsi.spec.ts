import { describe, expect, it } from 'vitest';
import ar from '../../../messages/ar.json';

/**
 * The web in tounsi (the PO's decision): the literary turns the phone refuses
 * too (apps/mobile/src/test/guards/tounsi.spec.ts) — one table for both apps,
 * in the PR that brought this guard. Each pattern, and what is said instead:
 */
const LETTER = '[\\u0621-\\u064A\\u0660-\\u0669\\u066E-\\u06D3\\u0640]';
/** A whole word: no Arabic letter just before nor just after. */
const word = (text: string) => new RegExp(`(?<!${LETTER})(?:${text})(?!${LETTER})`, 'u');
const LITERARY: [RegExp, string][] = [
  [/[\u064B-\u064D]/u, 'tanween: the word as said, without it'],
  [/لا يوجد/u, 'ما فماش / حتى X'],
  [/يمكن/u, 'ينجّم / ما ينجّمش / ما تنجّمش'],
  [/تعذّ?ر/u, 'ما نجّمناش + verb'],
  // To click (انقر, تنقر, بالنقر, نقرة), never « نقراو », we read.
  [word('(?:ا|ت|ي|بال|ال)?نقر(?:ة|ت)?'), 'اضغط على'],
  [/اتصل ب/u, 'كلّم'],
  [/يرجى|الرجاء/u, 'the request said plainly'],
  [word('سوف'), 'left out'],
  [word('لقد'), 'left out'],
  [word('هذه'), 'هذي, after its noun'],
  [word('ليس'), 'موش'],
  [word('تمّ?ت?'), 'a tounsi passive: تسجّل, تبدّل, تسكّر'],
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

/**
 * Still literary, to say in tounsi screen by screen: this list only shrinks.
 * A key said in tounsi is taken out of it; a new literary text is never added.
 */
const NOT_YET = [
  'access.deleteError',
  'addSheet.soon',
  'clients.actionFailed',
  'clients.contactsError',
  'clients.email',
  'clients.emptyTitle',
  'clients.loadError',
  'clients.noClientYet',
  'clients.noContact',
  'clients.noResultDescription',
  'clients.noResultTitle',
  'common.loading',
  'companySwitcher.failed',
  'contract.mayBeRecorded',
  'devices.actionFailed',
  'devices.empty',
  'devices.error',
  'equipment.actionFailed',
  'equipment.assignmentFailed',
  'equipment.assignmentsError',
  'equipment.deleteTitle',
  'equipment.depreciationEndPreview',
  'equipment.endDate',
  'equipment.period',
  'equipment.phase.in_progress',
  'equipment.phase.past',
  'equipment.pickType',
  'equipment.rentalEndHint',
  'equipment.residualValueHint',
  'expenseEntry.errors.failed',
  'expenseEntry.errors.receiptFileId',
  'expenseEntry.errors.spentOn',
  'feed.demoNotice',
  'feed.writeComment',
  'form.errors.afterEquipmentAvailable',
  'form.errors.assignmentHistoryLocked',
  'form.errors.endBeforeStart',
  'form.errors.planHasExpenses',
  'invitations.actionFailed',
  'invitations.cancelDescription',
  'invitations.cancelTitle',
  'invitations.copied',
  'invitations.createdDescription',
  'invitations.createdTitle',
  'invitations.done',
  'invitations.email',
  'invitations.emptyDescription',
  'invitations.loadError',
  'invitations.noResultDescription',
  'invitations.resent',
  'journal.clockAdjusted',
  'journal.loadError',
  'materials.errors.save',
  'materials.errors.unitInUse',
  'materials.loadError',
  'materials.removeDescription',
  'measurements.saveError',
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
  'workers.actionFailed',
  'workers.activeHint',
  'workers.emptyTitle',
  'workers.loadError',
  'workers.noResultDescription',
  'workers.noResultTitle',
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
  .filter(([, message]) => LITERARY.some(([pattern]) => pattern.test(message)))
  .map(([key]) => key);

describe('the web in tounsi', () => {
  it('reads the patterns as words', () => {
    expect(word('لم').test('ما لم يصل')).toBe(true);
    expect(word('لم').test('العلم')).toBe(false);
    expect(word('تمّ?ت?').test('تمت المصادقة')).toBe(true);
    expect(word('تمّ?ت?').test('تمام')).toBe(false);
    const click = LITERARY.find(([, instead]) => instead === 'اضغط على')![0];
    expect(click.test('كي تنقر على السطر')).toBe(true);
    expect(click.test('ما نجّمناش نقراو')).toBe(false);
  });

  it('says nothing new in literary Arabic', () => {
    expect(literary.filter((key) => !NOT_YET.includes(key))).toEqual([]);
  });

  it('takes a key out of the list once it is said in tounsi', () => {
    expect(NOT_YET.filter((key) => !literary.includes(key))).toEqual([]);
  });
});
