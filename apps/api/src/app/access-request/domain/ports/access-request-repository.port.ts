import { AccessRequest } from '../entities/access-request.entity';

/** How long a request is kept (docs/39 §3): a company's name and the number to call it back on. */
export const ACCESS_REQUEST_KEPT_MONTHS = 12;

export interface AccessRequestRepositoryPort {
  save(request: AccessRequest): Promise<AccessRequest>;
  countSince(date: Date): Promise<number>;
  /**
   * Housekeeping: drops the requests older than `ACCESS_REQUEST_KEPT_MONTHS`,
   * as of now. No date is taken: a caller could not move the cut-off forward.
   */
  deleteExpired(): Promise<number>;
}

export const ACCESS_REQUEST_REPOSITORY_PORT = Symbol('AccessRequestRepositoryPort');
