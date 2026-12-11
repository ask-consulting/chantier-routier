import { describe, expect, it } from 'vitest';
import { HSE_ERRORS, HseEventKind, HseSeverity } from '@chantia/shared';
import { hseBody, hseDraftProblems, hseErrorKey, localInputValue, type HseDraft } from './hse-form';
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
