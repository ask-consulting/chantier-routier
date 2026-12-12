import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { ControlResult, ExpenseType, HseEventKind, SAFETY_TALK_TOPICS, SignatureMode, type ActivityKind, type ActivityParams, type IActivityItem } from '@chantia/shared';
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';
import { activityValues, messageKey, momentLabel, raisedUnit, unitWords, WORDED_KINDS, type WordedKind } from './activity-text';

/** The line as read, the isolating marks around names left out: what is said, not how it is laid out. */
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '');

/** The values of a worded kind: `null` fails here, never passes as an empty line. */
const worded = (...args: Parameters<typeof activityValues>) => {
  const values = activityValues(...args);
  if (values === null) {
    throw new Error(`${args[0].kind}: not worded`);
  }
  return values;
};

/** One event of each kind, its params as the contract lists them. */
const SAMPLE: { [K in WordedKind]: ActivityParams[K] } = {
  'timesheet.validated': { date: '2026-12-07', present: 12, absent: 2 },
  'timesheet.corrected': { date: '2026-12-05' },
  'task.done': {},
  'task.reopened': {},
  'quantity.recorded': { quantity: 120.5, unit: 'ml', pkStartM: 1200, pkEndM: 1320 },
  'control.checked': { result: ControlResult.ACCEPTED, photoCount: 3 },
  'expense.recorded': { type: ExpenseType.FUEL },
  'expense.cancelled': { type: ExpenseType.RENTAL },
  'consumption.recorded': { quantity: 12, unit: 't' },
  'equipment.assigned': { from: '2026-12-08', to: '2026-12-20' },
  'equipment.released': { date: '2026-12-20' },
  'equipment.logged': { date: '2026-12-09', hours: 7.5 },
  'plan.edited': { action: 'moved', start: '2026-12-10', end: '2026-12-15' },
  'delivery.received': { quantity: 30, unit: 't', order: 'BC-0042' },
  'journal.noted': { date: '2026-12-09' },
  'measurement.submitted': { number: 3, periodEnd: '2026-11-30' },
  'measurement.signed': { number: 3, mode: SignatureMode.OFFLINE },
  'measurement.refused': { number: 4 },
  'hse.reported': { kind: HseEventKind.ACCIDENT },
  'safety_talk.held': { topic: 'heat' },
};
const item = (kind: ActivityKind): IActivityItem =>
  ({
    id: `a-${kind}`,
    kind,
    occurredAt: '2026-12-09T20:08:00.000Z',
    actor: { id: 'u1', label: 'Hedi B.' },
    task: { id: 't1', label: 'Bordures T2' },
    subjectLabel: 'Grave 0/20',
    subjectId: null,
    params: SAMPLE[kind as WordedKind],
  }) as IActivityItem;

describe('each kind, worded in both languages', () => {
  it('words the kinds it lists, each with its sample', () => {
    expect(Object.keys(SAMPLE).sort()).toEqual([...WORDED_KINDS].sort());
  });

  it('gives no values to a kind it does not word: the feed skips it, never shows a raw key', () => {
    expect(activityValues({ ...item('task.done'), kind: 'fuel.stolen', params: { litres: 40 } } as unknown as IActivityItem, 'fr', '—')).toBeNull();
  });

  it.each(['fr', 'ar'] as const)('%s: every kind has its message, and every value it is given is used — nothing left in braces', (locale) => {
    const t = createTranslator({ locale, messages: locale === 'fr' ? fr : ar, namespace: 'activity' });
    for (const kind of WORDED_KINDS) {
      const text = t(`kinds.${messageKey(kind)}` as never, worded(item(kind), locale, '—') as never);
      expect(text, kind).not.toMatch(/[{}]/);
      expect(text, kind).not.toContain(`kinds.`);
    }
  });

  it('says the day, the quantity with its unit, the PK, the code’s label — never a raw code', () => {
    const t = createTranslator({ locale: 'fr', messages: fr, namespace: 'activity' });
    const say = (kind: ActivityKind) => plain(t(`kinds.${messageKey(kind)}` as never, worded(item(kind), 'fr', '—') as never));
    expect(say('timesheet.validated')).toBe('Pointage du 7 déc. 2026 validé : 12 présents, 2 absents');
    expect(say('quantity.recorded')).toBe('120,5 ml de « Grave 0/20 » sur « Bordures T2 » (PK 1+200 à 1+320)');
    expect(say('control.checked')).toBe('Contrôle de « Bordures T2 » : Accepté, 3 photos');
    expect(say('expense.recorded')).toBe('Dépense enregistrée : Carburant, sur « Bordures T2 »');
    expect(say('plan.edited')).toBe('Ligne déplacée : « Bordures T2 », du 10 déc. 2026 au 15 déc. 2026');
    expect(say('measurement.signed')).toBe('Attachement n° 3 visé sur papier');
  });

  it('an expense of the whole worksite: no plan line said — never « sur « — » »', () => {
    for (const [locale, messages, said] of [
      ['fr', fr, 'Dépense enregistrée : Carburant'],
      ['ar', ar, null],
    ] as const) {
      const t = createTranslator({ locale, messages, namespace: 'activity' });
      const whole = { ...item('expense.recorded'), task: null } as IActivityItem;
      const text = plain(t('kinds.expense_recorded' as never, worded(whole, locale, '—') as never));
      expect(text).not.toContain('—');
      if (said) expect(text).toBe(said);
      const cancelled = plain(t('kinds.expense_cancelled' as never, worded({ ...item('expense.cancelled'), task: null } as IActivityItem, locale, '—') as never));
      expect(cancelled).not.toContain('—');
    }
  });

  it('a unit as people read it: the material’s word agreed with its number, a contract’s square and cube raised', () => {
    expect(raisedUnit('m3')).toBe('m³');
    expect(raisedUnit('m2')).toBe('m²');
    expect(raisedUnit('م3')).toBe('م³');
    expect(raisedUnit('ml')).toBe('ml');
    expect(raisedUnit('t')).toBe('t');
    const t = createTranslator({ locale: 'fr', messages: fr, namespace: 'activity' });
    const units = createTranslator({ locale: 'fr', messages: fr, namespace: 'materials.unitsCounted' });
    const label = unitWords(units as never);
    const bags = { ...item('consumption.recorded'), params: { quantity: 6, unit: 'bag' } } as IActivityItem;
    expect(plain(t('kinds.consumption_recorded' as never, activityValues(bags, 'fr', '—', label) as never))).toBe('6 sacs de Grave 0/20 consommés sur « Bordures T2 »');
    const cube = { ...item('quantity.recorded'), params: { quantity: 8, unit: 'm3', pkStartM: null, pkEndM: null } } as IActivityItem;
    expect(plain(t('kinds.quantity_recorded' as never, activityValues(cube, 'fr', '—', label) as never))).toBe('8 m³ de « Grave 0/20 » sur « Bordures T2 »');
  });

  it('pieces in words, agreed with the number — a material’s and a contract’s « u » alike, never « 120 u » (testeur)', () => {
    for (const [locale, messages, said, one] of [['fr', fr, '120 unités', '1 unité'], ['ar', ar, '120 وحدة', '1 وحدة']] as const) {
      const label = unitWords(createTranslator({ locale, messages, namespace: 'materials.unitsCounted' }) as never);
      for (const typed of ['piece', 'u', 'U', ' u ']) {
        expect(`120 ${label(typed, 120)}`).toBe(said);
      }
      expect(`1 ${label('u', 1)}`).toBe(one);
      // Not a piece: kept as typed.
      expect(label('ml', 3)).toBe('ml');
    }
  });

  it('ar: a quantity grouped by a narrow space, never by a dot — « 1 200 م³ », never « 1.200 »', () => {
    const t = createTranslator({ locale: 'ar', messages: ar, namespace: 'activity' });
    const cube = { ...item('quantity.recorded'), params: { quantity: 1200, unit: 'm3', pkStartM: null, pkEndM: null } } as IActivityItem;
    const text = t('kinds.quantity_recorded' as never, activityValues(cube, 'ar', '—') as never);
    expect(text).toContain('1\u202f200');
    expect(text).not.toContain('1.200');
  });

  it('leaves out what is not there: no PK, no end day, no order', () => {
    const t = createTranslator({ locale: 'fr', messages: fr, namespace: 'activity' });
    const without = { ...item('delivery.received'), params: { quantity: 30, unit: 't', order: null } } as IActivityItem;
    expect(plain(t('kinds.delivery_received' as never, worded(without, 'fr', '—') as never))).toBe('Livraison reçue : 30 t de Grave 0/20');
    const startOnly = { ...item('quantity.recorded'), params: { quantity: 8, unit: 'ml', pkStartM: 1200, pkEndM: null } } as IActivityItem;
    expect(plain(t('kinds.quantity_recorded' as never, worded(startOnly, 'fr', '—') as never))).toBe('8 ml de « Grave 0/20 » sur « Bordures T2 » (PK 1+200)');
    const noPk = { ...item('quantity.recorded'), params: { quantity: 8, unit: 'ml', pkStartM: null, pkEndM: null } } as IActivityItem;
    expect(plain(t('kinds.quantity_recorded' as never, worded(noPk, 'fr', '—') as never))).toBe('8 ml de « Grave 0/20 » sur « Bordures T2 »');
    const open = { ...item('equipment.assigned'), params: { from: '2026-12-08', to: null } } as IActivityItem;
    expect(plain(t('kinds.equipment_assigned' as never, worded(open, 'fr', '—') as never))).toBe('Grave 0/20 affecté à partir du 8 déc. 2026');
  });
});

describe('the safety kinds (docs/36 §5.3)', () => {
  const said = (locale: 'fr' | 'ar', kind: ActivityKind, params: Record<string, string>) => {
    const t = createTranslator({ locale, messages: locale === 'fr' ? fr : ar, namespace: 'activity' });
    const values = activityValues({ ...item(kind), params } as unknown as IActivityItem, locale, '—');
    return t(`kinds.${messageKey(kind)}` as never, values as never);
  };

  it('a report: its kind alone — never a severity, a victim, a text', () => {
    expect(said('fr', 'hse.reported', { kind: HseEventKind.ACCIDENT })).toBe('Accident déclaré');
    expect(said('fr', 'hse.reported', { kind: HseEventKind.NEAR_MISS })).toBe('Presqu’accident déclaré');
    expect(said('ar', 'hse.reported', { kind: HseEventKind.ACCIDENT })).toBe('حادث تصرّح بيه');
    expect(Object.keys(activityValues({ ...item('hse.reported'), params: { kind: 'accident', severity: 'serious' } } as unknown as IActivityItem, 'fr', '—')!)).toEqual(['kind']);
  });

  it.each(['fr', 'ar'] as const)('%s: a talk names each topic in words, a free one as « other » — never a raw code', (locale) => {
    const texts = [...SAFETY_TALK_TOPICS, 'other'].map((topic) => said(locale, 'safety_talk.held', { topic }));
    expect(new Set(texts).size).toBe(SAFETY_TALK_TOPICS.length + 1);
    for (const [index, topic] of [...SAFETY_TALK_TOPICS, 'other'].entries()) {
      // The code is never what follows the colon.
      expect(texts[index]).not.toMatch(new RegExp(`:\\s*${topic}\\b`));
    }
    if (locale === 'fr') {
      expect(said('fr', 'safety_talk.held', { topic: 'heat' })).toBe('Causerie sécurité tenue : chaleur');
      expect(said('fr', 'safety_talk.held', { topic: 'other' })).toBe('Causerie sécurité tenue : autre sujet');
    }
  });
});

describe('the safety events, in tounsi: the PO’s words (2026-12-11)', () => {
  it('« كان باش يصير حادث » for a near miss, « حركة الكراهب والكميونات والإشارات » for traffic — as the HSE screens say them', () => {
    const t = createTranslator({ locale: 'ar', messages: ar, namespace: 'activity' });
    const nearMiss = { ...item('hse.reported'), params: { kind: 'near_miss' } } as IActivityItem;
    expect(t('kinds.hse_reported' as never, worded(nearMiss, 'ar', '—') as never)).toContain('كان باش يصير حادث');
    const talk = { ...item('safety_talk.held'), params: { topic: 'traffic' } } as IActivityItem;
    const said = t('kinds.safety_talk_held' as never, worded(talk, 'ar', '—') as never);
    expect(said).toContain(ar.hse.talk.topics.traffic);
    expect(ar.hse.talk.topics.traffic).toBe('حركة الكراهب والكميونات والإشارات');
    expect(said).toContain(ar.hse.talk.title);
  });
});

describe('when it happened', () => {
  it.each(['fr', 'ar'] as const)('%s: on the site’s clock, on 24 hours', (locale) => {
    // 20:08 UTC is 21:08 in Tunis: never 9:08 with a « PM » or « م ».
    const said = momentLabel('2026-12-09T20:08:00.000Z', locale);
    expect(said).toContain('21:08');
    expect(said).not.toMatch(/PM|AM|م|ص/);
  });
});

describe('a name inside a line', () => {
  it('is isolated: an Arabic plan line in French, a Latin one in tounsi, keep their place and leave the sentence’s direction alone', () => {
    const t = createTranslator({ locale: 'fr', messages: fr, namespace: 'activity' });
    const arabic = { ...item('task.done'), task: { id: 't1', label: 'طريق' } } as IActivityItem;
    expect(t('kinds.task_done' as never, worded(arabic, 'fr', '—') as never)).toBe('« \u2068طريق\u2069 » marquée faite');
    const delivery = worded(item('delivery.received'), 'ar', '—');
    expect(delivery.subject).toBe('\u2068Grave 0/20\u2069');
    expect(delivery.order).toBe('\u2068BC-0042\u2069');
  });
});

describe('a plan line never names a person (docs/26 §1, security review of 11 December 2026)', () => {
  // A worker's name as the subject, an account's as the actor: neither ever fills the plan line's place.
  const named = (kind: ActivityKind, task: IActivityItem['task']): IActivityItem =>
    ({ ...item(kind), actor: { id: 'u1', label: 'Hedi Account' }, subjectLabel: 'Karim Worker', task }) as IActivityItem;

  it('fills the plan line’s place with the line’s own label only — a dash without one, never the subject or the account', () => {
    for (const kind of WORDED_KINDS) {
      const withLine = worded(named(kind, { id: 't1', label: 'Bordures T2' }), 'fr', '—');
      const without = worded(named(kind, null), 'fr', '—');
      if ('task' in withLine) {
        expect(plain(String(withLine.task)), kind).toBe('Bordures T2');
        expect(plain(String(without.task)), kind).toBe('—');
      }
    }
  });

  it.each(['fr', 'ar'] as const)('%s: says a worker’s name only on a corrected day, and with no plan line beside it', (locale) => {
    const t = createTranslator({ locale, messages: locale === 'fr' ? fr : ar, namespace: 'activity' });
    const said = (kind: ActivityKind) => plain(t(`kinds.${messageKey(kind)}` as never, worded(named(kind, { id: 't1', label: 'Bordures T2' }), locale, '—') as never));
    const corrected = said('timesheet.corrected');
    expect(corrected).toContain('Karim Worker');
    expect(corrected).not.toContain('Bordures T2');
    // The account is said beside the line (`actor`), never inside it.
    for (const kind of WORDED_KINDS) {
      expect(said(kind), kind).not.toContain('Hedi Account');
    }
  });

  it.each([
    ['fr', 'Pointage d’un ouvrier du'],
    ['ar', 'الحضور متاع خدّام نهار'],
  ] as const)('%s: a worker not named — no timesheet:read there, or deleted since — is « a worker », never a dash (#711)', (locale, said) => {
    const t = createTranslator({ locale, messages: locale === 'fr' ? fr : ar, namespace: 'activity' });
    const unnamed = { ...named('timesheet.corrected', null), subjectLabel: null } as IActivityItem;
    const text = plain(t('kinds.timesheet_corrected' as never, worded(unnamed, locale, '—') as never));
    expect(text.startsWith(said), text).toBe(true);
    expect(text).not.toContain('—');
  });
});
