import { Suspense } from 'react';
import { PayrollWithOwed } from './payroll-with-owed';

/** The company's pay for a month, and a worker's statement (docs/21); the month and the worker are in the address. */
export default function Page() {
  return (
    // The month and the worker are read from the address on the client.
    <Suspense>
      <PayrollWithOwed />
    </Suspense>
  );
}
