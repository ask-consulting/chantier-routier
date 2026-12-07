import { Suspense } from 'react';
import { PayrollScreen } from '@/features/payroll';
import { OwedLink, REIMBURSEMENTS_READY } from '@/features/reimbursements';

/** The company's pay for a month, and a worker's statement (docs/21); the month and the worker are in the address. */
export default function Page() {
  return (
    // The month and the worker are read from the address on the client.
    <Suspense>
      {/* Beside the pay, what the company owes from one's own pocket: once its routes are served (E1). */}
      <PayrollScreen owed={REIMBURSEMENTS_READY ? (workerId) => <OwedLink workerId={workerId} /> : undefined} />
    </Suspense>
  );
}
