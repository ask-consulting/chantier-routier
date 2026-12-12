import { describe, expect, it } from 'vitest';
import { carriesCompanyPrivilege, grantedByAdministratorsOnly, PERMISSION_CATALOG } from '../access/permission-catalog';
import { EXTERNAL_PERMISSIONS_BY_ROLE, ExternalRole, externalPermissionsFor } from '../access/external-access';
import { permissionsForRole } from '../access/role-permissions';
import { HseEventKind, HseSeverity, isSafetyTalkTopic, SAFETY_TALK_TOPICS } from '../enums/hse.enums';
import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';
import { fileKindAccepts, isFreeFileKind, isUploadableFileKind, uploadPermissionsOf } from '../files/file-kinds';
import { countedHseActions, HSE_ERRORS, HSE_LIMITS, hseActionProblems, hseEventIsLate, hseEventProblems, hseEventState, hseOccurredAt, reportDateInRange, talkDateInRange, type ICreateHseEvent, type IHseTeamMember } from './hse.interface';

const HSE = [Permission.HSE_REPORT, Permission.HSE_READ, Permission.HSE_MANAGE];
const NOW = new Date('2026-12-11T10:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const accident = (over: Partial<ICreateHseEvent> = {}): ICreateHseEvent => ({
  requestId: 'r1',
  kind: HseEventKind.ACCIDENT,
  occurredAt: hoursAgo(1),
  description: 'Chute dans la tranchée',
  victims: ['w1'],
  severity: HseSeverity.FIRST_AID,
  ...over,
});
const nearMiss = (over: Partial<ICreateHseEvent> = {}): ICreateHseEvent => ({ requestId: 'r2', kind: HseEventKind.NEAR_MISS, occurredAt: hoursAgo(1), description: 'Bloc tombé à côté', ...over });

describe('who may do what with safety (docs/36 §5)', () => {
  it('gives the foreman reporting alone; the site manager and the admin all three; the worker nothing', () => {
    expect(HSE.filter((p) => permissionsForRole(UserRole.FOREMAN).includes(p))).toEqual([Permission.HSE_REPORT]);
    expect(HSE.filter((p) => permissionsForRole(UserRole.SITE_MANAGER).includes(p))).toEqual(HSE);
    expect(HSE.filter((p) => permissionsForRole(UserRole.ADMIN).includes(p))).toEqual(HSE);
    expect(HSE.filter((p) => permissionsForRole(UserRole.WORKER).includes(p))).toEqual([]);
  });

  it('holds them by worksite: never a company privilege, never kept to administrators', () => {
    expect(PERMISSION_CATALOG.find((domain) => domain.key === 'hse')).toEqual({ key: 'hse', scope: 'worksite', permissions: [Permission.HSE_READ, Permission.HSE_REPORT, Permission.HSE_MANAGE] });
    expect(carriesCompanyPrivilege(HSE)).toBe(false);
    expect(grantedByAdministratorsOnly(HSE)).toBe(false);
  });

  it('never opens them to an outside party, whatever their role', () => {
    for (const role of Object.values(ExternalRole)) {
      expect(HSE.filter((p) => EXTERNAL_PERMISSIONS_BY_ROLE[role].has(p) || externalPermissionsFor(role).has(p))).toEqual([]);
    }
  });
});

describe('the photo of a report (docs/36 §5, point 6)', () => {
  it('is no free file: read through its report, under hse:read — never by GET /files', () => {
    expect(isFreeFileKind('hse_photo')).toBe(false);
  });

  it('is taken by POST /files now the API claims it, and purges it unclaimed (HSE-3)', () => {
    expect(isUploadableFileKind('hse_photo')).toBe(true);
    expect(isUploadableFileKind('control_photo')).toBe(true);
  });

  it('is sent under hse:report, and is an image or nothing', () => {
    expect(uploadPermissionsOf('hse_photo')).toEqual([Permission.HSE_REPORT]);
    expect(fileKindAccepts('hse_photo', 'image/jpeg')).toBe(true);
    expect(fileKindAccepts('hse_photo', 'application/pdf')).toBe(false);
  });
});

describe('hseEventProblems — what the API would refuse, said before the sending', () => {
  it('takes an accident with its victims and severity, and a near miss with neither', () => {
    expect(hseEventProblems(accident(), NOW)).toEqual([]);
    expect(hseEventProblems(nearMiss(), NOW)).toEqual([]);
  });

  it('asks an accident for 1 to 10 workers, each once, and its severity', () => {
    expect(hseEventProblems(accident({ victims: [] }), NOW)).toEqual([{ field: 'victims', code: HSE_ERRORS.victimsRequired }]);
    expect(hseEventProblems(accident({ victims: undefined }), NOW)).toEqual([{ field: 'victims', code: HSE_ERRORS.victimsRequired }]);
    expect(hseEventProblems(accident({ victims: ['w1', 'w1'] }), NOW)).toEqual([{ field: 'victims', code: HSE_ERRORS.invalid }]);
    const eleven = Array.from({ length: HSE_LIMITS.victimsMax + 1 }, (_, i) => `w${i}`);
    expect(hseEventProblems(accident({ victims: eleven }), NOW)).toEqual([{ field: 'victims', code: HSE_ERRORS.victimsRequired }]);
    expect(hseEventProblems(accident({ victims: eleven.slice(1) }), NOW)).toEqual([]);
    expect(hseEventProblems(accident({ severity: undefined }), NOW)).toEqual([{ field: 'severity', code: HSE_ERRORS.severityRequired }]);
  });

  it('refuses a victim or a severity on a near miss: nobody was hurt', () => {
    expect(hseEventProblems(nearMiss({ victims: ['w1'] }), NOW)).toEqual([{ field: 'victims', code: HSE_ERRORS.invalid }]);
    expect(hseEventProblems(nearMiss({ victims: [] }), NOW)).toEqual([{ field: 'victims', code: HSE_ERRORS.invalid }]);
    expect(hseEventProblems(nearMiss({ severity: HseSeverity.MEDICAL }), NOW)).toEqual([{ field: 'severity', code: HSE_ERRORS.invalid }]);
  });

  it('refuses a time more than 10 minutes ahead — a phone a little ahead is taken — or more than 7 days before the sending, to the millisecond', () => {
    const ahead = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
    expect(hseEventProblems(accident({ occurredAt: ahead(HSE_LIMITS.clockSkewMs) }), NOW)).toEqual([]);
    expect(hseEventProblems(accident({ occurredAt: ahead(HSE_LIMITS.clockSkewMs + 1) }), NOW)).toEqual([{ field: 'occurredAt', code: HSE_ERRORS.occurredInFuture }]);
    expect(hseEventProblems(accident({ occurredAt: NOW.toISOString() }), NOW)).toEqual([]);
    expect(hseEventProblems(accident({ occurredAt: hoursAgo(7 * 24) }), NOW)).toEqual([]);
    expect(hseEventProblems(accident({ occurredAt: new Date(NOW.getTime() - 7 * 86_400_000 - 1).toISOString() }), NOW)).toEqual([{ field: 'occurredAt', code: HSE_ERRORS.occurredTooLongAgo }]);
    expect(hseEventProblems(accident({ occurredAt: 'hier' }), NOW)).toEqual([{ field: 'occurredAt', code: HSE_ERRORS.invalid }]);
  });

  it('takes 6 photos, not 7', () => {
    const photos = (count: number) => Array.from({ length: count }, (_, i) => `f${i}`);
    expect(hseEventProblems(accident({ photoIds: photos(HSE_LIMITS.photosMax) }), NOW)).toEqual([]);
    expect(hseEventProblems(accident({ photoIds: photos(HSE_LIMITS.photosMax + 1) }), NOW)).toEqual([{ field: 'photoIds', code: HSE_ERRORS.tooManyPhotos }]);
  });

  it('keeps a time a little ahead as the API’s now, and any other as it was said', () => {
    expect(hseOccurredAt(new Date(NOW.getTime() + 120_000).toISOString(), NOW)).toBe(NOW.toISOString());
    expect(hseOccurredAt(hoursAgo(2), NOW)).toBe(hoursAgo(2));
    expect(hseOccurredAt(NOW.toISOString(), NOW)).toBe(NOW.toISOString());
  });

  it('checks a correction against its reporting, not its own day: corrected ten days on, still taken', () => {
    const reportedAt = new Date(NOW.getTime() - 10 * 86_400_000);
    const corrected = accident({ occurredAt: new Date(reportedAt.getTime() - 3_600_000).toISOString() });
    expect(hseEventProblems(corrected, reportedAt)).toEqual([]);
    expect(hseEventProblems(corrected, NOW)).toEqual([{ field: 'occurredAt', code: HSE_ERRORS.occurredTooLongAgo }]);
  });

  it('warns past 5 days, before the refusal at 7', () => {
    expect(hseEventIsLate(hoursAgo(5 * 24), NOW)).toBe(false);
    expect(hseEventIsLate(hoursAgo(5 * 24 + 1), NOW)).toBe(true);
  });
});

describe('the codes', () => {
  it('names each refusal under hse.errors, the two shared ones aside', () => {
    const own = Object.entries(HSE_ERRORS).filter(([key]) => key !== 'invalid' && key !== 'stale');
    expect(own.every(([key, code]) => code === `hse.errors.${key}`)).toBe(true);
    expect(Object.keys(HSE_ERRORS)).toEqual(expect.arrayContaining(['victimNotOnWorksite', 'participantNotOnWorksite', 'requestIdTaken']));
  });

  it('knows the topics of a safety talk, and nothing else', () => {
    expect(SAFETY_TALK_TOPICS).toEqual(['traffic', 'machines', 'trenches', 'heat', 'ppe', 'lifting', 'products', 'housekeeping']);
    expect(isSafetyTalkTopic('heat')).toBe(true);
    expect(isSafetyTalkTopic('other')).toBe(false);
    expect(isSafetyTalkTopic(undefined)).toBe(false);
  });

  it('keeps the four severities and the two kinds the database will bind', () => {
    expect(Object.values(HseSeverity)).toEqual(['first_aid', 'medical', 'lost_time', 'serious']);
    expect(Object.values(HseEventKind)).toEqual(['accident', 'near_miss']);
  });
});

describe('a correction’s photos', () => {
  it('a photo left out has its own code, under hse.errors; a closing’s and a correction’s reason share one', () => {
    expect(HSE_ERRORS.photoRemoved).toBe('hse.errors.photoRemoved');
    expect(HSE_ERRORS.reasonRequired).toBe('hse.errors.reasonRequired');
  });
});

describe('the day of GET …/hse-events/team: whom an accident may name', () => {
  it('from occurredDaysMax days back to the site’s today, both included — never ahead', () => {
    expect(HSE_LIMITS.occurredDaysMax).toBe(7);
    expect(reportDateInRange('2026-12-11', '2026-12-11')).toBe(true);
    expect(reportDateInRange('2026-12-04', '2026-12-11')).toBe(true);
    expect(reportDateInRange('2026-12-03', '2026-12-11')).toBe(false);
    expect(reportDateInRange('2026-12-12', '2026-12-11')).toBe(false);
    expect(reportDateInRange('2026-12-28', '2027-01-04')).toBe(true);
    expect(reportDateInRange('2026-12-27', '2027-01-04')).toBe(false);
  });

  it('a day that is not one is never in range', () => {
    for (const date of ['2026-02-30', '2026-12-1', '11/12/2026', '2026-12-11T00:00:00Z', '']) {
      expect(reportDateInRange(date, '2026-12-11')).toBe(false);
    }
  });

  it('names its refusal under hse.errors', () => {
    expect(HSE_ERRORS.reportDateOutOfRange).toBe('hse.errors.reportDateOutOfRange');
  });

  it('a member: the worker’s id and name, and what tells two of the same name apart — no other field, ever', () => {
    const member: Required<IHseTeamMember> = { workerId: 'w-1', name: 'Karim', qualification: 'Maçon', alike: true };
    expect(Object.keys(member).sort()).toEqual(['alike', 'name', 'qualification', 'workerId']);
  });
});

describe('a safety talk’s day (docs/36 §3)', () => {
  it('from talkDaysMax days back to the site’s today, both included — never ahead', () => {
    expect(HSE_LIMITS.talkDaysMax).toBe(7);
    expect(talkDateInRange('2026-12-11', '2026-12-11')).toBe(true);
    expect(talkDateInRange('2026-12-04', '2026-12-11')).toBe(true);
    expect(talkDateInRange('2026-12-03', '2026-12-11')).toBe(false);
    expect(talkDateInRange('2026-12-12', '2026-12-11')).toBe(false);
    // Across a month and a year.
    expect(talkDateInRange('2026-12-28', '2027-01-04')).toBe(true);
    expect(talkDateInRange('2026-12-27', '2027-01-04')).toBe(false);
  });

  it('a day that is not one is never in range', () => {
    for (const date of ['2026-02-30', '2026-12-1', '11/12/2026', '2026-12-11T00:00:00Z', '']) {
      expect(talkDateInRange(date, '2026-12-11')).toBe(false);
    }
    expect(talkDateInRange('2026-12-11', 'hier')).toBe(false);
  });

  it('names its refusal under hse.errors', () => {
    expect(HSE_ERRORS.talkDateOutOfRange).toBe('hse.errors.talkDateOutOfRange');
  });
});

describe('an action being added (docs/36 §2.3)', () => {
  const TODAY = '2026-12-12';

  it('says something, within its length, counted as the API counts it', () => {
    expect(hseActionProblems({ text: 'Baliser la tranchée' }, TODAY)).toEqual([]);
    for (const text of ['', '   ', '\u200b', '…']) {
      expect(hseActionProblems({ text }, TODAY)).toEqual([{ field: 'text', code: HSE_ERRORS.actionTextRequired }]);
    }
    const max = HSE_LIMITS.actionTextMax;
    expect(hseActionProblems({ text: 'a'.repeat(max) }, TODAY)).toEqual([]);
    expect(hseActionProblems({ text: 'a'.repeat(max + 1) }, TODAY)).toEqual([{ field: 'text', code: HSE_ERRORS.invalid }]);
    // A pair is one character: 500 of them, 1 000 units.
    expect(hseActionProblems({ text: `a${'\u{1F6A7}'.repeat(max - 1)}` }, TODAY)).toEqual([]);
  });

  it('is due today or later, on a real day, or on none', () => {
    for (const dueOn of [undefined, null, TODAY, '2026-12-13', '2027-01-01']) {
      expect(hseActionProblems({ text: 'Baliser', dueOn }, TODAY)).toEqual([]);
    }
    expect(hseActionProblems({ text: 'Baliser', dueOn: '2026-12-11' }, TODAY)).toEqual([{ field: 'dueOn', code: HSE_ERRORS.dueInPast }]);
    for (const dueOn of ['', '2027-02-30', '13/12/2026', '2026-12-13T00:00:00Z']) {
      expect(hseActionProblems({ text: 'Baliser', dueOn }, TODAY)).toEqual([{ field: 'dueOn', code: HSE_ERRORS.invalid }]);
    }
  });

  it('names both fields at once', () => {
    expect(hseActionProblems({ text: ' ', dueOn: '2026-12-01' }, TODAY).map((problem) => problem.field)).toEqual(['text', 'dueOn']);
  });
});

describe('the state of a report (docs/36 §2.3)', () => {
  const change = { at: NOW.toISOString(), byLabel: 'Sami', reason: null };
  const todo = { doneAt: null };
  const done = { doneAt: NOW.toISOString() };
  const withdrawn = { doneAt: null, withdrawn: change };
  const state = (over: Partial<Parameters<typeof hseEventState>[0]> = {}) => hseEventState({ kind: HseEventKind.ACCIDENT, cancelled: null, closing: null, actions: [], ...over });

  it('an accident with no action waits for its closing; a near miss waits for nothing', () => {
    expect(state()).toBe('open');
    expect(state({ closing: change })).toBe('closed');
    expect(state({ kind: HseEventKind.NEAR_MISS })).toBe('closed');
  });

  it('is open while an action is not done, whatever the kind, and even if it was closed before', () => {
    expect(state({ actions: [done, todo] })).toBe('open');
    expect(state({ kind: HseEventKind.NEAR_MISS, actions: [todo] })).toBe('open');
    expect(state({ closing: change, actions: [todo] })).toBe('open');
    expect(state({ actions: [done, done] })).toBe('closed');
  });

  it('leaves the withdrawn actions out: all withdrawn is none at all', () => {
    expect(state({ actions: [done, withdrawn] })).toBe('closed');
    expect(state({ actions: [todo, withdrawn] })).toBe('open');
    expect(state({ actions: [withdrawn] })).toBe('open');
    expect(state({ closing: change, actions: [withdrawn] })).toBe('closed');
    expect(state({ kind: HseEventKind.NEAR_MISS, actions: [withdrawn] })).toBe('closed');
  });

  it('a cancelled report waits for nothing', () => {
    expect(state({ cancelled: change })).toBe('closed');
    expect(state({ cancelled: change, actions: [todo] })).toBe('closed');
  });

  it('counts the actions that are not withdrawn — absent or null, the same', () => {
    const actions = [{ id: 'a' }, { id: 'b', withdrawn: null }, { id: 'c', withdrawn: change }];
    expect(countedHseActions({ actions }).map((action) => action.id)).toEqual(['a', 'b']);
  });
});
