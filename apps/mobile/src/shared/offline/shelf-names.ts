import { isUuid } from '@/shared/lib/uuid';

/**
 * Every shelf the phone keeps for one worksite under a right — its name,
 * `<prefix><worksiteId>` or `<prefix><worksiteId>.<more>`. A screen takes its
 * prefix from here: the rule and the name stay together, and nothing here
 * reads a feature. A new shelf kept under a right is added here, or it is
 * never purged.
 */
export const SHELVES = {
  clientContacts: 'client-contacts.',
  siteEquipment: 'site-equipment.',
  contractFacts: 'contract.facts.',
  expenseWorkers: 'expenses.workers.',
  expenseMachines: 'expenses.machines.',
  deliveryOrders: 'deliveries.orders.',
  attendanceDay: 'attendance.day.',
  equipmentDay: 'equipmentDay.day.',
  consumptionChoices: 'consumptions.choices.',
  journalDay: 'journal.day.',
  plan: 'planning.',
  worksite: 'worksites.one.',
  deadline: 'worksites.deadline.',
  taskItems: 'quantities.items.',
  siteMaterials: 'site-materials.',
} as const;

/** Lists of worksites kept whole: each worksite in them, `{ id }`, under `worksite:read` on it. */
export const LISTS = { worksites: 'worksites.list', attendanceWorksites: 'attendance.worksites' } as const;

/**
 * What the phone keeps without a right of its own to purge it by — each with
 * why. Anything else kept must be a shelf of `SHELVES` or a list of `LISTS`.
 */
export const EXCEPTIONS: Record<string, string> = {
  // The grant itself: what every purge is read against.
  access: 'the rights',
  // Write queues: the person's own entries not sent yet. The API checks each again when it gets it;
  // purged here, an entry would be lost without a word.
  'attendance.queue': 'own entries to send',
  'consumptions.queue': 'own entries to send',
  'deliveries.queue': 'own entries to send',
  'equipmentDay.queue': 'own entries to send',
  'expenses.queue': 'own entries to send',
  'hse.queue': 'own entries to send',
  'journal.queue': 'own entries to send',
  'quantities.queue': 'own entries to send',
  'done.queue': 'own entries to send',
  'controls.queue': 'own entries to send',
  // What was given up of those queues, said once to the person (`givenUpList`): keys of their own entries.
  'attendance.dropped': 'own entries given up',
  'consumptions.dropped': 'own entries given up',
  'deliveries.dropped': 'own entries given up',
  'done.dropped': 'own entries given up',
  'equipmentDay.dropped': 'own entries given up',
  'expenses.dropped': 'own entries given up',
  'hse.dropped': 'own entries given up',
  'journal.dropped': 'own entries given up',
  'quantities.dropped': 'own entries given up',
};

/** The write queues: the person's own entries not sent yet. */
export const QUEUES: readonly string[] = Object.keys(EXCEPTIONS).filter((name) => name.endsWith('.queue'));

/**
 * A name the phone may keep under: an exception, a list, or a shelf built on
 * its prefix. `keep` refuses any other in development and in the tests — the
 * names built at run time (concatenated, imported, through `givenUpList` or a
 * write queue) are checked there, where reading the sources cannot.
 */
export const isKnownName = (name: string): boolean =>
  name in EXCEPTIONS ||
  (Object.values(LISTS) as string[]).includes(name) ||
  // `<prefix><worksite id>` or `<prefix><worksite id>.<more>`: exactly what the purge reads — nothing else under a prefix.
  Object.values(SHELVES).some((prefix) => name.startsWith(prefix) && isUuid(name.slice(prefix.length).split('.')[0]));
