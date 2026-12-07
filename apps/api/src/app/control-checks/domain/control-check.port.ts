import type { ControlResult, IControlCheck } from '@chantia/shared';
import type { NamedAuthor } from '@shared/accounts/named-author';

/** A check as stored: its photos as file ids, in their order — the links are made on the way out. */
export type ControlCheckRow = Omit<IControlCheck, 'photos'> & { photoFileIds: string[] };

export interface NewControlCheck {
  organizationId: string;
  worksiteId: string;
  taskId: string;
  result: ControlResult;
  comment: string | null;
  photoFileIds: string[];
  author: NamedAuthor;
  /** The phone's time as sent: brought within bounds of the reception, which is taken once the line is locked. */
  sentAt: Date;
  clientId: string;
  requestDigest: string;
}

/** The controls of the caller's company, scoped by the tenant filter. */
export interface ControlCheckPort {
  /** A task's worksite and whether it is a control; `null` for none. */
  taskFacts(taskId: string): Promise<{ worksiteId: string; isControl: boolean } | null>;
  findByClientId(clientId: string): Promise<{ check: ControlCheckRow; authorId: string; requestDigest: string } | null>;
  /** The author's control photos of this worksite among `ids`, and whether a check took each already. */
  photoFiles(ids: readonly string[], worksiteId: string, authorId: string): Promise<{ id: string; taken: boolean }[]>;
  /**
   * Locks the task, takes the reception time, records the check and, in the
   * same transaction, sets the task's progress
   * — 100 accepted, 0 refused — unless it comes from the quantities.
   * Throws `ControlPhotoTakenException` or `ControlClientIdTakenException` on a clash.
   */
  create(check: NewControlCheck): Promise<ControlCheckRow>;
  /** A task's checks, newest first. */
  history(taskId: string): Promise<ControlCheckRow[]>;
}

export const CONTROL_CHECK_PORT = Symbol('ControlCheckPort');
