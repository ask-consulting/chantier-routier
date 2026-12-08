import { IPlanProposal, IProposedPhase, IProposedSkip, PLAN_LABEL_MAX, PlanProposalFamilyKey } from '@chantia/shared';
import { digestOf } from '@shared/digest/request-digest';

/** An item of the schedule, as the proposal reads it, in the schedule's order. */
export interface ProposalItem {
  id: string;
  number: string;
  label: string;
  unit: string;
  /** The contract's, as written: three decimals at most. */
  quantity: number;
  position: number;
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
      .map(({ id, number, label, unit, quantity, position }) => ({ id, number, label, unit, quantity, position })),
  );
}

/**
 * The planning proposed, nothing written: a phase per family, where its first
 * item stands, « Travaux » last; each item with a quantity a task of it.
 */
export function proposePlan(items: readonly ProposalItem[]): IPlanProposal {
  const ordered = [...items].sort((a, b) => a.position - b.position);
  const phases = new Map<PlanProposalFamilyKey, IProposedPhase>();
  const skipped: IProposedSkip[] = [];
  for (const item of ordered) {
    if (item.quantity <= 0) {
      skipped.push({ contractItemId: item.id, number: item.number, label: item.label, reason: 'zeroQuantity' });
      continue;
    }
    const family = familyOf(item.label);
    const phase = phases.get(family.key) ?? { key: family.key, label: family.label, tasks: [] };
    phases.set(family.key, phase);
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
  return { contractVersion: contractVersionOf(items), phases: [...phases.values(), ...(other ? [other] : [])], skipped };
}
