import { Prisma } from '@prisma/client';

/** Prisma's code for "unique constraint failed". */
const UNIQUE_CONSTRAINT_VIOLATION = 'P2002';

/**
 * True when the write lost a race on a unique index covering `field`.
 *
 * Checking uniqueness with a `SELECT` before inserting is a check-then-act race:
 * two concurrent sign-ups on the same email both see "free" and both insert. The
 * database index is the only real arbiter, so the pre-check stays for the nice
 * error message and this translates the constraint violation that settles it.
 */
export function isUniqueViolationOn(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  if (error.code !== UNIQUE_CONSTRAINT_VIOLATION) {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes(field);
  }
  return typeof target === 'string' && target.includes(field);
}

/** The unique link of an account to a worker (`uq_app_users_worker_id`), however the driver names it. */
export function isWorkerLinkClash(error: unknown): boolean {
  return ['workerId', 'worker_id', 'uq_app_users_worker_id'].some((field) => isUniqueViolationOn(error, field));
}

/** A foreign key that points at nothing — here, a person removed in the meantime. */
export function isMissingReference(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003';
}
