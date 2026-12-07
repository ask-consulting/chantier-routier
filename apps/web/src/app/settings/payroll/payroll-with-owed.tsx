'use client';

import { PayrollScreen } from '@/features/payroll';
import { OwedLink, REIMBURSEMENTS_READY } from '@/features/reimbursements';

/**
 * The pay, with what the company owes beside it (docs/21, step E). On the
 * client, as its own file: the route's page is a server component, and a
 * function — the `owed` slot — cannot cross from a server component to a
 * client one.
 */
export function PayrollWithOwed() {
  return <PayrollScreen owed={REIMBURSEMENTS_READY ? (workerId) => <OwedLink workerId={workerId} /> : undefined} />;
}
