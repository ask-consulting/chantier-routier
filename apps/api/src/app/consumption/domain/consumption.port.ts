import type { IMaterialConsumption, MaterialUnit } from '@chantia/shared';
import type { KeyedConsumption } from './consumption';

/** A material that may be consumed: the catalog's, or the company's own not archived. */
export interface UsableMaterial {
  kind: 'catalog' | 'own';
  id: string;
  unit: MaterialUnit;
}

/** What a new line is written from: checked by the handler, the author named. */
export interface NewConsumption {
  organizationId: string;
  worksiteId: string;
  taskId: string;
  material: UsableMaterial;
  quantity: number;
  usedOn: string;
  clientId: string;
  requestDigest: string;
  author: { id: string; label: string };
}

/** Under the task's lock, what refuses a line: a line under it now, or a worksite completed. */
export type TaskRefusal = 'unknown' | 'hasChildren' | 'completed';

/** Under the line's lock, what refuses touching it: cancelled or replaced already, its worksite completed, none. */
export type LineRefusal = 'unknown' | 'cancelled' | 'completed';

export interface ConsumptionPort {
  /** A material by id: the catalog's, or the company's own not deleted; `null` for none. */
  usableMaterial(materialId: string): Promise<UsableMaterial | null>;
  /** The line under a key in the caller's company, with who sent it and what. */
  findByClientId(clientId: string): Promise<KeyedConsumption | null>;
  /** One line of the caller's company: its worksite and `usedOn`, whether cancelled; `null` for none. */
  findLine(id: string): Promise<{ worksiteId: string; usedOn: string; cancelled: boolean } | null>;
  /** Writes it, the task locked: refused by the task, or the line. A key taken in between: `ConsumptionClientIdClash`. */
  record(line: NewConsumption): Promise<TaskRefusal | IMaterialConsumption>;
  /** Cancels it, locked: refused by the line. */
  cancel(id: string, organizationId: string, by: { id: string; label: string }): Promise<LineRefusal | IMaterialConsumption>;
  /** Cancels `id` and writes `line` in one transaction, the line then the task locked: refused by either. */
  replace(id: string, line: NewConsumption): Promise<TaskRefusal | LineRefusal | IMaterialConsumption>;
  /** The worksite's lines on `[from, to]`, one task's with `taskId`, the latest first; the cancelled ones too. */
  list(worksiteId: string, from: string, to: string, taskId?: string): Promise<IMaterialConsumption[]>;
}

export const CONSUMPTION_PORT = Symbol('ConsumptionPort');

/** The key was taken by another request between the look and the write. */
export class ConsumptionClientIdClash extends Error {}
