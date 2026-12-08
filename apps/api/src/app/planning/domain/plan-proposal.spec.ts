import { describe, expect, it } from 'vitest';
import { PLAN_LABEL_MAX, PLAN_PROPOSAL_FAMILIES, PLAN_PROPOSAL_LIMITS } from '@chantia/shared';
import { checkProposal, contractVersionOf, familyOf, ProposalItem, proposePlan, taskLabelOf } from './plan-proposal';

let next = 0;
const item = (label: string, over: Partial<ProposalItem> = {}): ProposalItem => {
  next += 1;
  return { id: `00000000-0000-4000-8000-${String(next).padStart(12, '0')}`, number: String(next), label, unit: 'm2', quantity: 10, position: next, section: null, ...over };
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

describe('a proposal sent back, checked (docs/28, step 1)', () => {
  const opening = item('Ouverture de forme');
  const kerbs = item('Bordures T2');
  const zero = item('Couche de roulement', { quantity: 0 });
  const items = [opening, kerbs, zero];
  const task = (of: ProposalItem, over: object = {}) => ({ key: of.id, contractItemId: of.id, label: of.label, ...over });
  const input = (phases: { key: string; label: string; tasks: object[] }[]) => ({ contractVersion: 'v', phases }) as never;

  it('creates the phases as sent — renamed, moved, trimmed — and leaves out an empty one', () => {
    expect(
      checkProposal(
        input([
          { key: 'family:roadway', label: '  Chaussée  ', tasks: [task(kerbs, { label: ' Bordures ' })] },
          { key: 'new:1', label: '', tasks: [] },
          { key: 'family:other', label: 'Divers', tasks: [task(opening)] },
        ]),
        items,
      ),
    ).toEqual({
      phases: [
        { label: 'Chaussée', tasks: [{ contractItemId: kerbs.id, label: 'Bordures' }] },
        { label: 'Divers', tasks: [{ contractItemId: opening.id, label: 'Ouverture de forme' }] },
      ],
    });
  });

  it('names the first line at fault by its key', () => {
    const refused = (phases: { key: string; label: string; tasks: object[] }[]) => checkProposal(input(phases), items);
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening)] }, { key: 'p', label: 'B', tasks: [] }])).toEqual({ code: 'duplicateKey', key: 'p' });
    expect(refused([{ key: opening.id, label: 'A', tasks: [task(opening)] }])).toEqual({ code: 'duplicateKey', key: opening.id });
    expect(refused([{ key: 'p', label: ' ', tasks: [task(opening)] }])).toEqual({ code: 'labelInvalid', key: 'p' });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening, { label: 'x'.repeat(PLAN_LABEL_MAX + 1) })] }])).toEqual({ code: 'labelInvalid', key: opening.id });
    expect(refused([{ key: 'p', label: 'A\u202Eevil', tasks: [task(opening)] }])).toEqual({ code: 'labelInvalid', key: 'p' });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening, { label: 'a\nb' })] }])).toEqual({ code: 'labelInvalid', key: opening.id });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(zero)] }])).toEqual({ code: 'unknownItem', key: zero.id });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening, { contractItemId: '00000000-0000-4000-8000-ffffffffffff', key: '00000000-0000-4000-8000-ffffffffffff' })] }])).toEqual({
      code: 'unknownItem',
      key: '00000000-0000-4000-8000-ffffffffffff',
    });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening, { key: 'other' })] }])).toEqual({ code: 'unknownItem', key: 'other' });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening)] }, { key: 'q', label: 'B', tasks: [task(opening, { key: 'k2' })] }])).toEqual({ code: 'unknownItem', key: 'k2' });
    expect(refused([{ key: 'p', label: 'A', tasks: [task(opening, { label: ' ' })] }])).toEqual({ code: 'labelInvalid', key: opening.id });
    expect(refused([{ key: 'p', label: 'A', tasks: [] }])).toEqual({ code: 'emptyContract' });
  });

  it('refuses an item twice, and more lines than the limits', () => {
    const twice = { contractVersion: 'v', phases: [{ key: 'p', label: 'A', tasks: [task(opening)] }, { key: 'q', label: 'B', tasks: [{ key: `${opening.id}`, contractItemId: opening.id, label: 'Encore' }] }] };
    expect(checkProposal(twice as never, items)).toEqual({ code: 'duplicateItem', key: opening.id });
    const many = Array.from({ length: PLAN_PROPOSAL_LIMITS.phases + 1 }, (_, index) => ({ key: `new:${index}`, label: 'P', tasks: [] }));
    expect(checkProposal(input(many), items)).toEqual({ code: 'tooManyLines' });
    const tasks = Array.from({ length: PLAN_PROPOSAL_LIMITS.tasks + 1 }, () => task(opening));
    expect(checkProposal(input([{ key: 'p', label: 'P', tasks }]), items)).toEqual({ code: 'tooManyLines' });
  });
});

describe('the planning proposed by chapter (docs/28)', () => {
  const chapter = (id: string, number: string | null, label: string, position: number) => ({
    id: `00000000-0000-4000-8000-0000000000${id}`,
    number,
    label,
    position,
  });
  const roads = chapter('a1', 'A', 'Construction des chaussées', 2);
  const walks = chapter('b2', 'B', 'Construction de trottoirs', 1);
  const misc = chapter('c3', null, 'Travaux divers', 3);

  it('makes a phase per chapter, in the chapters’ order; the items under none go to their families, « Travaux » last', () => {
    const plan = proposePlan([
      item('Ouverture de forme', { section: roads }),
      item('Panneau B1'),
      item('Bordures T2', { section: walks }),
      item('Radier en béton armé'),
      item('Enrobé', { section: roads }),
      item('Débroussaillage', { section: misc }),
    ]);
    expect(plan.phases.map(({ key, label, tasks }) => [key, label, tasks.map((task) => task.label)])).toEqual([
      [`section:${walks.id}`, 'B · Construction de trottoirs', ['Bordures T2']],
      [`section:${roads.id}`, 'A · Construction des chaussées', ['Ouverture de forme', 'Enrobé']],
      [`section:${misc.id}`, 'Travaux divers', ['Débroussaillage']],
      ['family:signage', 'Signalisation', ['Panneau B1']],
      ['family:other', 'Travaux', ['Radier en béton armé']],
    ]);
  });

  it('cuts a chapter’s name to the planning’s length, and makes no phase of a chapter whose items are all skipped', () => {
    const long = chapter('d4', 'C', 'x'.repeat(500), 4);
    const empty = chapter('e5', 'D', 'Options', 5);
    const plan = proposePlan([item('Grave', { section: long }), item('Option', { section: empty, quantity: 0 })]);
    expect(plan.phases).toHaveLength(1);
    expect([...plan.phases[0]!.label]).toHaveLength(PLAN_LABEL_MAX);
    expect(plan.phases[0]!.label.endsWith('…')).toBe(true);
    expect(plan.skipped.map(({ label }) => label)).toEqual(['Option']);
  });

  it('changes the schedule’s version when an item moves to another chapter, or out of one', () => {
    const base = item('Grave', { section: roads });
    const version = contractVersionOf([base]);
    expect(contractVersionOf([{ ...base, section: walks }])).not.toBe(version);
    expect(contractVersionOf([{ ...base, section: null }])).not.toBe(version);
    // A chapter renamed does not: the phase's name is the person's to change.
    expect(contractVersionOf([{ ...base, section: { ...roads, label: 'Chaussées' } }])).toBe(version);
  });

  it('takes a proposal by chapter back as sent: the phase’s key only names it', () => {
    const items = [item('Grave', { section: roads })];
    const proposal = proposePlan(items);
    const checked = checkProposal(
      {
        contractVersion: proposal.contractVersion,
        phases: proposal.phases.map(({ key, label, tasks }) => ({ key, label, tasks: tasks.map(({ key: task, contractItemId, label: name }) => ({ key: task, contractItemId, label: name })) })),
      },
      items,
    );
    expect(checked).toEqual({ phases: [{ label: 'A · Construction des chaussées', tasks: [{ contractItemId: items[0]!.id, label: 'Grave' }] }] });
  });
});
