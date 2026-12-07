import { PlanNodeLevel, TASK_PATH_SEPARATOR } from '@chantia/shared';
import { comingLines, dated, lateLines, leavesOf, type PlanLine } from './planning';

const line = (label: string, more: Partial<PlanLine> = {}): PlanLine => ({
  id: label,
  level: PlanNodeLevel.SUBTASK,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children: [],
  ...more,
});
const TODAY = '2026-12-07';

describe('the planning, read (docs/24)', () => {
  it('reads its lowest lines with the labels above them', () => {
    const plan = [line('Terrassement', { level: PlanNodeLevel.PHASE, children: [line('Déblai'), line('Remblai')] }), line('Réception')];
    expect(leavesOf(plan).map((leaf) => [...leaf.path, leaf.line.label].join(TASK_PATH_SEPARATOR))).toEqual(['Terrassement › Déblai', 'Terrassement › Remblai', 'Réception']);
  });

  it('dates a parent from its children, never from its own dates', () => {
    const [phase] = dated([line('Terrassement', { plannedStart: '2026-01-01', plannedEnd: '2026-01-02', children: [line('Déblai', { plannedStart: '2026-12-01', plannedEnd: '2026-12-10' })] })]);
    expect([phase!.plannedStart, phase!.plannedEnd]).toEqual(['2026-12-01', '2026-12-10']);
  });

  it('says a line late the day after its end, not on it — the latest first; done or undated, never', () => {
    const plan = [
      line('Hier', { plannedStart: '2026-12-01', plannedEnd: '2026-12-06' }),
      line('Aujourd’hui', { plannedStart: '2026-12-01', plannedEnd: TODAY }),
      line('Il y a cinq jours', { plannedStart: '2026-11-20', plannedEnd: '2026-12-02', progress: 30 }),
      line('Finie', { plannedStart: '2026-11-20', plannedEnd: '2026-12-02', progress: 100 }),
      line('Sans dates'),
    ];
    expect(lateLines(plan, TODAY).map((leaf) => [leaf.line.label, leaf.days])).toEqual([
      ['Il y a cinq jours', 5],
      ['Hier', 1],
    ]);
  });

  it('lists what starts or ends in the next seven days, today to today + 6, by date', () => {
    const plan = [
      line('Finit dans six jours, jamais commencée', { plannedStart: '2026-11-01', plannedEnd: '2026-12-13' }),
      line('Commence aujourd’hui', { plannedStart: TODAY, plannedEnd: '2026-12-30' }),
      line('Commence dans sept jours', { plannedStart: '2026-12-14', plannedEnd: '2026-12-20' }),
      line('Finie hier', { plannedStart: '2026-11-01', plannedEnd: '2026-12-06' }),
      line('Finie à 100 %', { plannedStart: '2026-12-08', plannedEnd: '2026-12-09', progress: 100 }),
      line('Sans dates'),
      line('En cours, finit plus tard', { plannedStart: '2026-12-01', plannedEnd: '2026-12-31', progress: 40 }),
      line('Commence et finit dans la fenêtre', { plannedStart: '2026-12-09', plannedEnd: '2026-12-11' }),
    ];
    expect(comingLines(plan, TODAY).map((one) => [one.line.label, one.kind, one.on])).toEqual([
      ['Commence aujourd’hui', 'starts', TODAY],
      ['Commence et finit dans la fenêtre', 'both', '2026-12-09'],
      ['Finit dans six jours, jamais commencée', 'ends', '2026-12-13'],
    ]);
  });

  it('keeps the path separator as it is: U+203A, never turned for Arabic in the code', () => {
    expect([...TASK_PATH_SEPARATOR].map((c) => c.charCodeAt(0).toString(16))).toEqual(['20', '203a', '20']);
  });
});
