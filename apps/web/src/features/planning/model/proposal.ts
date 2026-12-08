import { PLAN_LABEL_MAX, PLAN_PROPOSAL_LIMITS, type IPlanProposal, type IPlanProposalInput, type IProposedTask } from '@chantia/shared';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * The planning proposed from the schedule (docs/28, step 1). Its proposal is
 * served by the back's #422; the validation by the next one: until it is
 * served on dev, nothing offers it.
 */
export const PLAN_PROPOSAL_READY: boolean = ALL_READY || false;

/** A line as the person leaves it: the proposal's, renamed, moved or taken out. */
export interface DraftPhase {
  key: string;
  label: string;
  tasks: IProposedTask[];
}

export interface ProposalDraft {
  contractVersion: string;
  phases: DraftPhase[];
  /** Taken out of the proposal: put back in the first phase, never sent. */
  removed: IProposedTask[];
}

/**
 * The proposal as a draft. A family's phase is named in the reader's
 * language (`apps/web/messages` is the reference for Tunisian): the API's
 * French label stays for a key this screen does not know.
 */
export function draftOf(proposal: IPlanProposal, familyLabel: (key: string) => string | undefined): ProposalDraft {
  return {
    contractVersion: proposal.contractVersion,
    phases: proposal.phases.map((phase) => ({ ...phase, label: familyLabel(phase.key) ?? phase.label, tasks: [...phase.tasks] })),
    removed: [],
  };
}

const swap = <T>(list: readonly T[], index: number, by: -1 | 1): T[] => {
  const to = index + by;
  if (index < 0 || to < 0 || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
};

const withTasks = (draft: ProposalDraft, change: (phase: DraftPhase) => DraftPhase): ProposalDraft => ({ ...draft, phases: draft.phases.map(change) });

export function renamePhase(draft: ProposalDraft, key: string, label: string): ProposalDraft {
  return withTasks(draft, (phase) => (phase.key === key ? { ...phase, label } : phase));
}

export function renameTask(draft: ProposalDraft, key: string, label: string): ProposalDraft {
  return withTasks(draft, (phase) => ({ ...phase, tasks: phase.tasks.map((task) => (task.key === key ? { ...task, label } : task)) }));
}

/** A phase up or down among the phases: the order sent is the order created. */
export function movePhase(draft: ProposalDraft, key: string, by: -1 | 1): ProposalDraft {
  return { ...draft, phases: swap(draft.phases, draft.phases.findIndex((phase) => phase.key === key), by) };
}

/** A task up or down within its phase. */
export function moveTask(draft: ProposalDraft, key: string, by: -1 | 1): ProposalDraft {
  return withTasks(draft, (phase) => ({ ...phase, tasks: swap(phase.tasks, phase.tasks.findIndex((task) => task.key === key), by) }));
}

/** A task to another phase, at its end. */
export function taskToPhase(draft: ProposalDraft, key: string, phaseKey: string): ProposalDraft {
  const task = draft.phases.flatMap((phase) => phase.tasks).find((one) => one.key === key);
  if (!task || !draft.phases.some((phase) => phase.key === phaseKey)) {
    return draft;
  }
  return withTasks(draft, (phase) => {
    const without = phase.tasks.filter((one) => one.key !== key);
    return phase.key === phaseKey ? { ...phase, tasks: [...without, task] } : { ...phase, tasks: without };
  });
}

/** A task out of the proposal: kept aside, to put back. */
export function removeTask(draft: ProposalDraft, key: string): ProposalDraft {
  const task = draft.phases.flatMap((phase) => phase.tasks).find((one) => one.key === key);
  if (!task) {
    return draft;
  }
  return { ...withTasks(draft, (phase) => ({ ...phase, tasks: phase.tasks.filter((one) => one.key !== key) })), removed: [...draft.removed, task] };
}

/** A task taken out, back at the end of the first phase — or of a phase made for it, with none left. */
export function restoreTask(draft: ProposalDraft, key: string, newPhase: () => DraftPhase): ProposalDraft {
  const task = draft.removed.find((one) => one.key === key);
  if (!task) {
    return draft;
  }
  const phases = draft.phases.length > 0 ? draft.phases : [newPhase()];
  return {
    ...draft,
    phases: phases.map((phase, index) => (index === 0 ? { ...phase, tasks: [...phase.tasks, task] } : phase)),
    removed: draft.removed.filter((one) => one.key !== key),
  };
}

/** A phase the person adds, at the end: its key is `new:…`, never an item's uuid alone (the contract's rule). */
export function addPhase(draft: ProposalDraft, phase: DraftPhase): ProposalDraft {
  return { ...draft, phases: [...draft.phases, phase] };
}

/** An empty phase only: its tasks are never lost by removing it. */
export function removePhase(draft: ProposalDraft, key: string): ProposalDraft {
  return { ...draft, phases: draft.phases.filter((phase) => phase.key !== key || phase.tasks.length > 0) };
}

export type LineProblem = 'labelEmpty' | 'labelTooLong';

/** Why a label is refused before sending: the API's bounds, said the same (`PLAN_LABEL_MAX`). Bidi marks are the API's to refuse. */
export function labelProblem(label: string): LineProblem | null {
  const trimmed = label.trim();
  if (trimmed.length === 0) {
    return 'labelEmpty';
  }
  return [...trimmed].length > PLAN_LABEL_MAX ? 'labelTooLong' : null;
}

/** The lines refused before sending, by key, and whether there are too many: what holds the button. */
export function draftProblems(draft: ProposalDraft): { lines: Map<string, LineProblem>; tooMany: boolean; empty: boolean } {
  const sent = draft.phases.filter((phase) => phase.tasks.length > 0);
  const lines = new Map<string, LineProblem>();
  for (const phase of sent) {
    const own = labelProblem(phase.label);
    if (own) {
      lines.set(phase.key, own);
    }
    for (const task of phase.tasks) {
      const problem = labelProblem(task.label);
      if (problem) {
        lines.set(task.key, problem);
      }
    }
  }
  const tasks = sent.reduce((count, phase) => count + phase.tasks.length, 0);
  return { lines, tooMany: sent.length > PLAN_PROPOSAL_LIMITS.phases || tasks > PLAN_PROPOSAL_LIMITS.tasks, empty: tasks === 0 };
}

/** What is sent: the order kept, labels trimmed, the empty phases left out (none is created), nothing shown only. */
export function inputOf(draft: ProposalDraft): IPlanProposalInput {
  return {
    contractVersion: draft.contractVersion,
    phases: draft.phases
      .filter((phase) => phase.tasks.length > 0)
      .map((phase) => ({
        key: phase.key,
        label: phase.label.trim(),
        tasks: phase.tasks.map((task) => ({ key: task.key, contractItemId: task.contractItemId, label: task.label.trim() })),
      })),
  };
}
