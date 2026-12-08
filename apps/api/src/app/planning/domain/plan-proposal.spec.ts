import { describe, expect, it } from 'vitest';
import { PLAN_LABEL_MAX, PLAN_PROPOSAL_FAMILIES } from '@chantia/shared';
import { contractVersionOf, familyOf, ProposalItem, proposePlan, taskLabelOf } from './plan-proposal';

let next = 0;
const item = (label: string, over: Partial<ProposalItem> = {}): ProposalItem => {
  next += 1;
  return { id: `00000000-0000-4000-8000-${String(next).padStart(12, '0')}`, number: String(next), label, unit: 'm2', quantity: 10, position: next, ...over };
};

describe('the planning proposed from a schedule (docs/28, step 1)', () => {
  it('reads the families a road schedule’s words say, kerbs and gutters with the sidewalks', () => {
    const said = {
      'Ouverture de forme': 'Chaussée',
      'Scarification et renforcement de chaussée existante': 'Chaussée',
      'Couche de fondation en TV 0/31,5': 'Chaussée',
      'Couche de base en TV 0/20': 'Chaussée',
      "Couche d'imprégnation en cut-back 0/1": 'Chaussée',
      'Couche de roulement en tricouche': 'Chaussée',
      'Couche de roulement en ENROBÉ': 'Chaussée',
      'Bordures de trottoirs T2': 'Trottoirs',
      'Caniveaux latéraux CS2': 'Trottoirs',
      'Pavés autobloquants de 6 cm': 'Trottoirs',
      'Fourniture et pose de buses Ø 800': 'Assainissement',
      'Regard de visite': 'Assainissement',
      'Élément de signalisation verticale de 60 cm': 'Signalisation',
      'Marquage horizontal (12 cm)': 'Signalisation',
      'Radier en béton armé': 'Travaux',
      'Gabion de protection': 'Travaux',
      'Base vie': 'Travaux',
      'تعبيد الطريق': 'Chaussée',
      'إنجاز الأرصفة': 'Trottoirs',
      'علامات أفقية': 'Signalisation',
      'قنوات تطهير': 'Assainissement',
    };
    expect(Object.fromEntries(Object.keys(said).map((label) => [label, familyOf(label).label]))).toEqual(said);
  });

  it('keys every phase by one of the families shared with the web, which names it in its language', () => {
    const labels = ['Ouverture de forme', 'Bordures', 'Buses', 'Panneau', 'Base vie'];
    const keys = proposePlan(labels.map((label) => item(label))).phases.map((phase) => phase.key);
    expect(keys).toEqual(PLAN_PROPOSAL_FAMILIES.map((family) => `family:${family}`));
  });

  it('proposes a phase per family where its first item stands, « Travaux » last, the tasks in the schedule’s order', () => {
    const items = [item('Radier en béton armé'), item('Ouverture de forme'), item('Bordures T2'), item('Couche de base'), item('Panneau B1')];
    const proposal = proposePlan([items[3]!, items[0]!, items[4]!, items[2]!, items[1]!]);
    expect(proposal.phases.map((phase) => [phase.key, phase.label, phase.tasks.map((task) => task.label)])).toEqual([
      ['family:roadway', 'Chaussée', ['Ouverture de forme', 'Couche de base']],
      ['family:sidewalks', 'Trottoirs', ['Bordures T2']],
      ['family:signage', 'Signalisation', ['Panneau B1']],
      ['family:other', 'Travaux', ['Radier en béton armé']],
    ]);
    const task = proposal.phases[0]!.tasks[0]!;
    expect(task).toEqual({ key: items[1]!.id, contractItemId: items[1]!.id, label: 'Ouverture de forme', number: items[1]!.number, unit: 'm2', quantity: 10 });
  });

  it('gives an item at zero no task, and says why; an empty schedule proposes nothing', () => {
    const zero = item('Couche de roulement en enrobé', { quantity: 0 });
    const proposal = proposePlan([item('Ouverture de forme'), zero]);
    expect(proposal.skipped).toEqual([{ contractItemId: zero.id, number: zero.number, label: zero.label, reason: 'zeroQuantity' }]);
    expect(proposal.phases.flatMap((phase) => phase.tasks).map((task) => task.contractItemId)).not.toContain(zero.id);
    expect(proposePlan([])).toEqual({ contractVersion: contractVersionOf([]), phases: [], skipped: [] });
  });

  it('cuts a label longer than a planning line’s, ending « … »', () => {
    expect(taskLabelOf('  Bordures  ')).toBe('Bordures');
    const long = taskLabelOf('é'.repeat(PLAN_LABEL_MAX + 50));
    expect([...long]).toHaveLength(PLAN_LABEL_MAX);
    expect(long.endsWith('…')).toBe(true);
    expect(taskLabelOf('x'.repeat(PLAN_LABEL_MAX))).toBe('x'.repeat(PLAN_LABEL_MAX));
  });

  it('versions the schedule by what the proposal reads, whatever order it is read in', () => {
    const items = [item('Ouverture de forme'), item('Bordures T2')];
    const version = contractVersionOf(items);
    expect(contractVersionOf([...items].reverse())).toBe(version);
    for (const change of [{ quantity: 11 }, { label: 'Bordures T3' }, { number: '9-a' }, { unit: 'ml' }, { position: 99 }]) {
      expect(contractVersionOf([items[0]!, { ...items[1]!, ...change }])).not.toBe(version);
    }
    expect(contractVersionOf(items.slice(0, 1))).not.toBe(version);
  });
});
