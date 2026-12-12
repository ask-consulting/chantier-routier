import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import fr from '../../../../messages/fr.json';
import ar from '../../../../messages/ar.json';
import { ApiError, HSE_ERRORS, HSE_LIMITS, HseEventKind, HseSeverity, type IHseEvent } from '@chantia/shared';
import {
  hseRefusals,
  problemLimit,
  actionBody,
  actionProblems,
  cancelBody,
  closable,
  closeBody,
  closeReasonProblems,
  correctable,
  correctionBody,
  correctionProblems,
  correctionTeam,
  draftOf,
  hseBody,
  hseDraftProblems,
  hseErrorKey,
  localInputValue,
  reasonProblems,
  type HseDraft,
} from './hse-form';
import { hseNotification } from './hse-notification';

const NOW = new Date('2026-12-11T10:00:00');
const draft = (over: Partial<HseDraft> = {}): HseDraft => ({
  kind: HseEventKind.ACCIDENT,
  occurredAt: localInputValue(new Date('2026-12-11T08:30:00')),
  place: '',
  description: 'Chute depuis le marchepied du camion.',
  victims: ['w-1'],
  severity: HseSeverity.FIRST_AID,
  immediateActions: '',
  ...over,
});
const fieldsOf = (value: HseDraft) => hseDraftProblems(value, NOW).map((problem) => `${problem.field}:${problem.key}`);

describe('the report sent (docs/36 §2)', () => {
  it('sends an accident with its victims and severity, the time as an instant, the empty texts as null', () => {
    expect(hseBody(draft({ place: '  ', immediateActions: ' Glace ' }), 'r-1')).toEqual({
      requestId: 'r-1',
      kind: HseEventKind.ACCIDENT,
      occurredAt: new Date('2026-12-11T08:30:00').toISOString(),
      place: null,
      description: 'Chute depuis le marchepied du camion.',
      immediateActions: 'Glace',
      victims: ['w-1'],
      severity: HseSeverity.FIRST_AID,
    });
  });

  it('sends a near miss without victims nor severity — not even empty: the API refuses them', () => {
    const body = hseBody(draft({ kind: HseEventKind.NEAR_MISS }), 'r-1');
    expect('victims' in body).toBe(false);
    expect('severity' in body).toBe(false);
  });

  it('copies the victims: changing the form after does not change what was sent', () => {
    const victims = ['w-1'];
    const body = hseBody(draft({ victims }), 'r-1');
    victims.push('w-2');
    expect(body.victims).toEqual(['w-1']);
  });
});

describe('what is said before sending', () => {
  it('takes a complete accident, and a near miss with no one named', () => {
    expect(fieldsOf(draft())).toEqual([]);
    expect(fieldsOf(draft({ kind: HseEventKind.NEAR_MISS, victims: [], severity: null }))).toEqual([]);
  });

  it('asks the facts, and keeps each text within its bound', () => {
    expect(fieldsOf(draft({ description: '   ' }))).toEqual(['description:descriptionRequired']);
    expect(fieldsOf(draft({ description: 'x'.repeat(2001) }))).toEqual(['description:tooLong']);
    expect(fieldsOf(draft({ place: 'x'.repeat(121) }))).toEqual(['place:tooLong']);
    expect(fieldsOf(draft({ immediateActions: 'x'.repeat(1001) }))).toEqual(['immediateActions:tooLong']);
    expect(fieldsOf(draft({ description: 'x'.repeat(2000), place: 'x'.repeat(120), immediateActions: 'x'.repeat(1000) }))).toEqual([]);
  });

  it('asks who was hurt and how badly on an accident — shared’s own rule', () => {
    expect(fieldsOf(draft({ victims: [] }))).toEqual(['victims:victimsRequired']);
    expect(fieldsOf(draft({ severity: null }))).toEqual(['severity:severityRequired']);
    expect(fieldsOf(draft({ victims: Array.from({ length: 11 }, (_, index) => `w-${index}`) }))).toEqual(['victims:victimsRequired']);
  });

  it('refuses a time to come, and one past seven days', () => {
    expect(fieldsOf(draft({ occurredAt: localInputValue(new Date('2026-12-11T10:30:00')) }))).toEqual(['occurredAt:occurredInFuture']);
    expect(fieldsOf(draft({ occurredAt: localInputValue(new Date('2026-12-04T09:00:00')) }))).toEqual(['occurredAt:occurredTooLongAgo']);
    expect(fieldsOf(draft({ occurredAt: '' }))).toEqual(['occurredAt:invalid']);
  });

  it('says a code it does not know as « invalid », never the raw code', () => {
    expect(hseErrorKey(HSE_ERRORS.victimNotOnWorksite)).toBe('victimNotOnWorksite');
    expect(hseErrorKey(HSE_ERRORS.requestIdTaken)).toBe('requestIdTaken');
    expect(hseErrorKey(HSE_ERRORS.photoRemoved)).toBe('photoRemoved');
    expect(hseErrorKey('hse.errors.somethingNew')).toBe('invalid');
  });
});

describe('the notice of an accident (docs/36 §7.1)', () => {
  it('says the worksite, and only it', () => {
    const notice = hseNotification({ name: 'Route RR 117' });
    expect(notice).toEqual({ key: 'hse.notification', values: { worksite: 'Route RR 117' } });
    // Passed a whole report by mistake, it still takes the name alone.
    const withMore = { name: 'Route RR 117', victims: [{ workerId: 'w-1', name: 'Karim' }], severity: 'serious', description: 'chute' };
    expect(Object.keys(hseNotification(withMore).values)).toEqual(['worksite']);
  });
});

describe('correcting a report (docs/36 §2.1)', () => {
  const read: IHseEvent = {
    id: 'e-1',
    worksiteId: 'ws-1',
    kind: HseEventKind.ACCIDENT,
    occurredAt: '2026-12-10T08:30:00.000Z',
    taskId: null,
    place: null,
    description: 'Chute',
    victims: [{ workerId: 'w-7', name: 'Hedi' }],
    severity: HseSeverity.FIRST_AID,
    immediateActions: null,
    photos: [],
    photoCount: 0,
    reportedByLabel: null,
    reportedAt: '2026-12-10T09:00:00.000Z',
    cancelled: null,
    closing: null,
    corrections: [],
    actions: [],
    state: 'open',
    updatedAt: '2026-12-10T09:00:00.000Z',
  };

  it('is offered only for a report read whole, and not cancelled', () => {
    expect(correctable(read)).toBe(true);
    expect(correctable({ ...read, victims: null })).toBe(false);
    expect(correctable({ ...read, photos: null })).toBe(false);
    expect(correctable({ ...read, description: null })).toBe(false);
    expect(correctable({ ...read, cancelled: { at: read.reportedAt, byLabel: null, reason: null } })).toBe(false);
  });

  it('offers the team read and the report’s own victims, each once', () => {
    expect(correctionTeam([{ workerId: 'w-1', name: 'Karim' }], read)).toEqual([{ workerId: 'w-1', name: 'Karim' }, { workerId: 'w-7', name: 'Hedi' }]);
    expect(correctionTeam([{ workerId: 'w-7', name: 'Hedi' }], read)).toEqual([{ workerId: 'w-7', name: 'Hedi' }]);
    expect(correctionTeam(null, read)).toEqual([{ workerId: 'w-7', name: 'Hedi' }]);
  });

  it('needs a reason, as long as the API takes, and judges the date on the reporting’s clock', () => {
    expect(reasonProblems('  ')).toEqual([{ field: 'reason', key: 'reasonRequired' }]);
    expect(reasonProblems('x'.repeat(HSE_LIMITS.reasonMax + 1))).toEqual([{ field: 'reason', key: 'tooLong' }]);
    expect(reasonProblems('Doublon')).toEqual([]);
    const draft = draftOf(read);
    expect(correctionProblems(draft, read, 'Heure')).toEqual([]);
    // Moved after the reporting: in the future for that clock.
    expect(correctionProblems({ ...draft, occurredAt: localInputValue(new Date('2026-12-10T12:00:00.000Z')) }, read, 'Heure')).toEqual([
      { field: 'occurredAt', key: 'occurredInFuture' },
    ]);
    expect(correctionBody(draft, read, ' Heure ')).toMatchObject({ reason: 'Heure', updatedAt: read.updatedAt, taskId: null, photoIds: [] });
    expect('requestId' in correctionBody(draft, read, 'x')).toBe(false);
    expect(cancelBody(' Doublon ')).toEqual({ reason: 'Doublon' });
  });
});

describe('what follows a report (docs/36 §2.2)', () => {
  const accident = (over: Partial<IHseEvent> = {}): IHseEvent => ({
    id: 'e-1',
    worksiteId: 'ws-1',
    kind: HseEventKind.ACCIDENT,
    occurredAt: '2026-12-10T08:30:00.000Z',
    taskId: null,
    place: null,
    description: 'Chute',
    victims: null,
    severity: HseSeverity.FIRST_AID,
    immediateActions: null,
    photos: null,
    photoCount: 0,
    reportedByLabel: null,
    reportedAt: '2026-12-10T09:00:00.000Z',
    cancelled: null,
    closing: null,
    corrections: [],
    actions: [],
    state: 'open' as IHseEvent['state'],
    updatedAt: '2026-12-10T09:00:00.000Z',
    ...over,
  });

  it('an action says what, bounded; nobody and no date are null', () => {
    expect(actionProblems({ text: '  ', ownerId: '', dueOn: '' })).toEqual([{ field: 'text', key: 'actionTextRequired' }]);
    expect(actionProblems({ text: 'x'.repeat(HSE_LIMITS.actionTextMax + 1), ownerId: '', dueOn: '' })).toEqual([{ field: 'text', key: 'tooLong' }]);
    expect(actionBody({ text: ' Garde-corps ', ownerId: '', dueOn: '' }, 'k-1')).toEqual({ requestId: 'k-1', text: 'Garde-corps', ownerId: null, dueOn: null });
    expect(actionBody({ text: 'x', ownerId: 'u-2', dueOn: '2026-12-20' }, 'k-1')).toEqual({ requestId: 'k-1', text: 'x', ownerId: 'u-2', dueOn: '2026-12-20' });
  });

  it('closes with no action an accident only — none cancelled, none with an action, none closed already', () => {
    expect(closable(accident())).toBe(true);
    expect(closable(accident({ kind: HseEventKind.NEAR_MISS }))).toBe(false);
    expect(closable(accident({ actions: [{ id: 'a', text: 'x', dueOn: null, ownerLabel: null, doneAt: null, doneByLabel: null }] }))).toBe(false);
    expect(closable(accident({ cancelled: { at: '2026-12-10T10:00:00.000Z', byLabel: null, reason: null } }))).toBe(false);
    expect(closable(accident({ closing: { at: '2026-12-10T10:00:00.000Z', byLabel: null, reason: null } }))).toBe(false);
    expect(closeReasonProblems(' ')).toEqual([{ field: 'reason', key: 'reasonRequired' }]);
    expect(closeReasonProblems('x'.repeat(HSE_LIMITS.actionTextMax + 1))).toEqual([{ field: 'reason', key: 'tooLong' }]);
    expect(closeBody(' Rien à changer ')).toEqual({ reason: 'Rien à changer' });
  });

  it('words the refusals of the follow-up routes', () => {
    expect(hseErrorKey(HSE_ERRORS.actionAlreadyDone)).toBe('actionAlreadyDone');
    expect(hseErrorKey(HSE_ERRORS.notClosable)).toBe('notClosable');
    expect(hseErrorKey(HSE_ERRORS.ownerNotOnWorksite)).toBe('ownerNotOnWorksite');
    expect(hseErrorKey(HSE_ERRORS.reasonTooLong)).toBe('tooLong');
  });
});

describe('hseRefusals', () => {
  it('a known code keeps its words, on its field; an unknown 400 says the form is wrong', () => {
    expect(hseRefusals(new ApiError(400, 'x', [{ field: 'reason', code: HSE_ERRORS.reasonTooLong, message: 'x' }]))).toEqual([{ field: 'reason', key: 'tooLong' }]);
    expect(hseRefusals(new ApiError(400, 'x', [{ field: 'place', code: 'hse.errors.somethingNew', message: 'x' }]))).toEqual([{ field: 'place', key: 'invalid' }]);
  });

  it('a 409 with an unknown code, or none, is « changed in between »; a known 409 code keeps its own words', () => {
    expect(hseRefusals(new ApiError(409, 'x', [{ field: 'eventId', code: 'hse.errors.alreadyCancelled', message: 'x' }]))).toEqual([{ field: 'eventId', key: 'stale' }]);
    expect(hseRefusals(new ApiError(409, 'x'))).toEqual([{ field: undefined, key: 'stale' }]);
    expect(hseRefusals(new ApiError(409, 'x', [{ field: 'actionId', code: HSE_ERRORS.actionAlreadyDone, message: 'x' }]))).toEqual([{ field: 'actionId', key: 'actionAlreadyDone' }]);
  });

  it('nothing for what is not the API’s refusal', () => {
    expect(hseRefusals(new Error('network'))).toEqual([]);
    expect(hseRefusals(null)).toEqual([]);
  });
});

describe('the limit a problem speaks of: its own, from shared, never written in', () => {
  it.each([
    ['fr', fr],
    ['ar', ar],
  ] as const)('%s', (locale, messages) => {
    const t = createTranslator({ locale, messages, namespace: 'hse.form.errors' });
    expect(t('tooManyPhotos', problemLimit('tooManyPhotos'))).toContain(String(HSE_LIMITS.photosMax));
    expect(t('victimsRequired', problemLimit('victimsRequired'))).toContain(String(HSE_LIMITS.victimsMax));
    // No figure in the words themselves: the limit comes from shared.
    for (const [key, limit] of [
      ['tooManyPhotos', HSE_LIMITS.photosMax],
      ['victimsRequired', HSE_LIMITS.victimsMax],
    ] as const) {
      expect(messages.hse.form.errors[key]).toContain('{max}');
      expect(messages.hse.form.errors[key]).not.toContain(String(limit));
    }
  });
});
