import { IPlanProposal, IPlanProposalInput, IProposedPhase, IProposedSkip, PLAN_LABEL_MAX, PLAN_PROPOSAL_ERRORS, PLAN_PROPOSAL_LIMITS, PlanProposalFamilyKey, PlanProposalSectionKey } from '@chantia/shared';
import { digestOf } from '@shared/digest/request-digest';
import { LINE_SEPARATORS, TEXT_DIRECTION_MARKS } from '@shared/validation/plain-text';

/** An item of the schedule, as the proposal reads it, in the schedule's order. */
export interface ProposalItem {
  id: string;
  number: string;
  label: string;
  unit: string;
  /** The contract's, as written: three decimals at most. */
  quantity: number;
  position: number;
  /** Its chapter (docs/28), or none. */
  section: { id: string; number: string | null; label: string; position: number } | null;
}

interface Family {
  key: PlanProposalFamilyKey;
  label: string;
  /** Matched against the label lowercased, accents removed: words or their start. */
  words: RegExp;
}

/**
 * The families a schedule's words say (docs/28, without a plan of the
 * library), tried in this order: the most telling first. Read off real
 * schedules: kerbs and gutters stand with the sidewalks there.
 */
const FAMILIES: readonly Family[] = [
  {
    key: 'family:signage',
    label: 'Signalisation',
    words: /signalisation|panneau|marquage|glissiere|balise|اشار|علام|تشوير/u,
  },
  {
    key: 'family:drainage',
    label: 'Assainissement',
    words: /assainissement|\bbuses?\b|dalot|regard|avaloir|canalisation|conduite|\bdrain|ouvrage hydraulique|تطهير|مجار|بالوع|قنوات/u,
  },
  {
    key: 'family:sidewalks',
    label: 'Trottoirs',
    words: /trottoir|bordure|caniveau|\bpaves?\b|dallage|رصيف|ارصفة|حواشي/u,
  },
  {
    key: 'family:roadway',
    label: 'Chaussée',
    words:
      /chaussee|ouverture de forme|scarification|decapage|terrassement|deblai|remblai|fondation|couche de base|impregnation|cut-back|tricouche|bicouche|monocouche|enrobe|beton bitumineux|couche de roulement|\bgrave\b|reprofilage|طريق|تعبيد|معبد|اسفلت/u,
  },
];

const OTHER: { key: PlanProposalFamilyKey; label: string } = { key: 'family:other', label: 'Travaux' };

/** Lowercased, accents and Arabic marks removed: « Enrobé » and « enrobe » alike. */
const plain = (text: string): string =>
  text
    .normalize('NFD')
    // NFD splits the hamza and madda off the alif: they go with the other marks.
    .replace(/[̀-ًͯ-ٰٕ]/g, '')
    .toLowerCase();

/** The family a label says, « Travaux » when none. */
export function familyOf(label: string): { key: PlanProposalFamilyKey; label: string } {
  const text = plain(label);
  const family = FAMILIES.find(({ words }) => words.test(text));
  return family ? { key: family.key, label: family.label } : OTHER;
}

/** A label the planning takes: cut with « … » past `PLAN_LABEL_MAX`. */
export function taskLabelOf(label: string): string {
  const trimmed = label.trim();
  return [...trimmed].length <= PLAN_LABEL_MAX ? trimmed : `${[...trimmed].slice(0, PLAN_LABEL_MAX - 1).join('').trimEnd()}…`;
}

/** The schedule as proposed from: what changes it changes the proposal. */
export function contractVersionOf(items: readonly ProposalItem[]): string {
  return digestOf(
    [...items]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, number, label, unit, quantity, position, section }) => ({
        id,
        number,
        label,
        unit,
        quantity,
        position,
        // Moved to another chapter, it would go to another phase.
        sectionId: section?.id ?? null,
      })),
  );
}

/** A chapter's phase name: its number then its label, cut as a task's. */
const sectionLabelOf = (section: NonNullable<ProposalItem['section']>): string =>
  taskLabelOf(section.number ? `${section.number} · ${section.label}` : section.label);

/**
 * The planning proposed, nothing written: a phase per chapter, in their order,
 * for the items under one; a phase per family for the others, where its first
 * item stands, « Travaux » last; each item with a quantity a task of it.
 */
export function proposePlan(items: readonly ProposalItem[]): IPlanProposal {
  const ordered = [...items].sort((a, b) => a.position - b.position);
  const chapters = new Map<PlanProposalSectionKey, { position: number; phase: IProposedPhase }>();
  const phases = new Map<PlanProposalFamilyKey, IProposedPhase>();
  const skipped: IProposedSkip[] = [];
  for (const item of ordered) {
    if (item.quantity <= 0) {
      skipped.push({ contractItemId: item.id, number: item.number, label: item.label, reason: 'zeroQuantity' });
      continue;
    }
    let phase: IProposedPhase;
    if (item.section) {
      const key: PlanProposalSectionKey = `section:${item.section.id}`;
      const chapter = chapters.get(key) ?? { position: item.section.position, phase: { key, label: sectionLabelOf(item.section), tasks: [] } };
      chapters.set(key, chapter);
      phase = chapter.phase;
    } else {
      const family = familyOf(item.label);
      phase = phases.get(family.key) ?? { key: family.key, label: family.label, tasks: [] };
      phases.set(family.key, phase);
    }
    phase.tasks.push({
      key: item.id,
      contractItemId: item.id,
      label: taskLabelOf(item.label),
      number: item.number,
      unit: item.unit,
      quantity: item.quantity,
    });
  }
  const other = phases.get(OTHER.key);
  phases.delete(OTHER.key);
  // Stable: chapters at one position keep the order their first items have.
  const byChapter = [...chapters.values()].sort((a, b) => a.position - b.position).map(({ phase }) => phase);
  return {
    contractVersion: contractVersionOf(items),
    phases: [...byChapter, ...phases.values(), ...(other ? [other] : [])],
    skipped,
  };
}

/** What a validation creates: its phases, in order, each with its tasks. */
export interface PlanToCreate {
  phases: { label: string; tasks: { contractItemId: string; label: string }[] }[];
}

/** Why a proposal sent back is refused: its code, and the line when one is at fault. */
export interface ProposalRefusal {
  code: keyof typeof PLAN_PROPOSAL_ERRORS;
  key?: string;
}

const LINE_TEXT = new RegExp(`^[^\\p{Cc}${TEXT_DIRECTION_MARKS}${LINE_SEPARATORS}]*$`, 'u');

/** A label as a planning line takes it, trimmed; null when refused. */
function lineLabel(label: string): string | null {
  const trimmed = label.trim();
  return trimmed.length > 0 && [...trimmed].length <= PLAN_LABEL_MAX && LINE_TEXT.test(trimmed) ? trimmed : null;
}

/**
 * The proposal as the person left it, checked against the schedule it was
 * computed on (docs/28): bounds, keys, labels, then items — the first line at
 * fault named. A phase left empty is not created.
 */
export function checkProposal(input: IPlanProposalInput, items: readonly ProposalItem[]): PlanToCreate | ProposalRefusal {
  const tasks = input.phases.flatMap((phase) => phase.tasks);
  if (input.phases.length > PLAN_PROPOSAL_LIMITS.phases || tasks.length > PLAN_PROPOSAL_LIMITS.tasks) {
    return { code: 'tooManyLines' };
  }
  const proposable = new Set(items.filter((item) => item.quantity > 0).map((item) => item.id));
  const keys = new Set<string>();
  const linked = new Set<string>();
  for (const phase of input.phases) {
    if (keys.has(phase.key)) {
      return { code: 'duplicateKey', key: phase.key };
    }
    keys.add(phase.key);
    if (phase.tasks.length > 0 && lineLabel(phase.label) === null) {
      return { code: 'labelInvalid', key: phase.key };
    }
    for (const task of phase.tasks) {
      // A task's key is its item's: another, or an item gone or skipped, is unknown.
      if (task.key !== task.contractItemId || !proposable.has(task.contractItemId)) {
        return { code: 'unknownItem', key: task.key };
      }
      // Its key is its item's: an item twice, said as such before a key twice.
      if (linked.has(task.contractItemId)) {
        return { code: 'duplicateItem', key: task.key };
      }
      linked.add(task.contractItemId);
      if (keys.has(task.key)) {
        return { code: 'duplicateKey', key: task.key };
      }
      keys.add(task.key);
      if (lineLabel(task.label) === null) {
        return { code: 'labelInvalid', key: task.key };
      }
    }
  }
  if (linked.size === 0) {
    return { code: 'emptyContract' };
  }
  return {
    phases: input.phases
      .filter((phase) => phase.tasks.length > 0)
      .map((phase) => ({
        label: lineLabel(phase.label)!,
        tasks: phase.tasks.map((task) => ({ contractItemId: task.contractItemId, label: lineLabel(task.label)! })),
      })),
  };
}
