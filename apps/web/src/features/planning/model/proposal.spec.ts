import { describe, expect, it } from 'vitest';
import { PLAN_LABEL_MAX, PLAN_PROPOSAL_LIMITS, type IPlanProposal, type IProposedPhase, type IProposedTask } from '@chantia/shared';
import {
  addPhase,
  draftOf,
  draftProblems,
  inputOf,
  movePhase,
  moveTask,
  removePhase,
  removeTask,
  renamePhase,
  renameTask,
  restoreTask,
  taskToPhase,
} from './proposal';

const task = (key: string, label = `Article ${key}`): IProposedTask => ({ key, contractItemId: key, label, number: key, unit: 'm²', quantity: 10 });
const PROPOSAL: IPlanProposal = {
  contractVersion: 'v1',
  phases: [
    { key: 'family:roadway', label: 'Chaussée', tasks: [task('a'), task('b')] },
    { key: 'family:other', label: 'Travaux', tasks: [task('c')] },
  ],
  skipped: [],
};
const ar = (key: string) => ({ 'family:roadway': 'الشوسي', 'family:other': 'أشغال' })[key];
const keys = (draft: ReturnType<typeof draftOf>) => draft.phases.map((phase) => `${phase.key}:${phase.tasks.map((one) => one.key).join('')}`);

describe('the planning proposed, as the person leaves it', () => {
  it('names a family’s phase in the reader’s language, the API’s label for a key it does not know yet (a newer API)', () => {
    const draft = draftOf({ ...PROPOSAL, phases: [...PROPOSAL.phases, { key: 'family:later', label: 'Plus tard', tasks: [] } as unknown as IProposedPhase] }, ar);
    expect(draft.phases.map((phase) => phase.label)).toEqual(['الشوسي', 'أشغال', 'Plus tard']);
  });

  it('moves phases and tasks up and down, a task to another phase — never past an end', () => {
    let draft = draftOf(PROPOSAL, ar);
    draft = moveTask(draft, 'a', 1);
    expect(keys(draft)).toEqual(['family:roadway:ba', 'family:other:c']);
    draft = moveTask(draft, 'a', 1);
    expect(keys(draft)).toEqual(['family:roadway:ba', 'family:other:c']);
    draft = movePhase(draft, 'family:other', -1);
    expect(keys(draft)).toEqual(['family:other:c', 'family:roadway:ba']);
    draft = taskToPhase(draft, 'b', 'family:other');
    expect(keys(draft)).toEqual(['family:other:cb', 'family:roadway:a']);
  });

  it('takes a task out and puts it back, never losing one — a phase removed only once empty', () => {
    let draft = draftOf(PROPOSAL, ar);
    draft = removeTask(draft, 'c');
    expect(draft.removed.map((one) => one.key)).toEqual(['c']);
    expect(removePhase(draft, 'family:roadway').phases).toHaveLength(2);
    draft = removePhase(draft, 'family:other');
    expect(keys(draft)).toEqual(['family:roadway:ab']);
    draft = restoreTask(draft, 'c', () => ({ key: 'new:1', label: 'Travaux', tasks: [] }));
    expect(keys(draft)).toEqual(['family:roadway:abc']);
    expect(draft.removed).toEqual([]);
  });

  it('puts a task back in a phase made for it when none is left', () => {
    let draft = draftOf(PROPOSAL, ar);
    for (const key of ['a', 'b', 'c']) draft = removeTask(draft, key);
    draft = removePhase(removePhase(draft, 'family:roadway'), 'family:other');
    draft = restoreTask(draft, 'a', () => ({ key: 'new:1', label: 'Travaux', tasks: [] }));
    expect(keys(draft)).toEqual(['new:1:a']);
  });

  it('sends the order as left, labels trimmed, no empty phase, nothing shown only', () => {
    let draft = draftOf(PROPOSAL, ar);
    draft = addPhase(draft, { key: 'new:x', label: 'Vide', tasks: [] });
    draft = renamePhase(draft, 'family:roadway', '  Chaussée neuve ');
    draft = renameTask(draft, 'b', ' Bordures ');
    expect(inputOf(draft)).toEqual({
      contractVersion: 'v1',
      phases: [
        { key: 'family:roadway', label: 'Chaussée neuve', tasks: [{ key: 'a', contractItemId: 'a', label: 'Article a' }, { key: 'b', contractItemId: 'b', label: 'Bordures' }] },
        { key: 'family:other', label: 'أشغال', tasks: [{ key: 'c', contractItemId: 'c', label: 'Article c' }] },
      ],
    });
  });

  it('holds the button on a label empty or past the API’s bound, too many lines, or nothing to create', () => {
    let draft = draftOf(PROPOSAL, ar);
    draft = renameTask(renamePhase(draft, 'family:other', '  '), 'a', 'x'.repeat(PLAN_LABEL_MAX + 1));
    // An empty phase is not sent: its label holds nothing.
    draft = addPhase(draft, { key: 'new:x', label: '', tasks: [] });
    const found = draftProblems(draft);
    expect([...found.lines]).toEqual([['a', 'labelTooLong'], ['family:other', 'labelEmpty']]);
    expect(found.tooMany).toBe(false);
    // Counted in characters, as the API: an emoji is one.
    expect(draftProblems(renameTask(draftOf(PROPOSAL, ar), 'a', '🚧'.repeat(PLAN_LABEL_MAX))).lines.size).toBe(0);
    const many: IPlanProposal = { ...PROPOSAL, phases: [{ key: 'family:other', label: 'Travaux', tasks: Array.from({ length: PLAN_PROPOSAL_LIMITS.tasks + 1 }, (_, i) => task(`t${i}`)) }] };
    expect(draftProblems(draftOf(many, ar)).tooMany).toBe(true);
    let none = draftOf(PROPOSAL, ar);
    for (const key of ['a', 'b', 'c']) none = removeTask(none, key);
    expect(draftProblems(none).empty).toBe(true);
  });
});
