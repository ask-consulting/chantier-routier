'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { isMonth, monthOf } from '@chantia/shared';
import { PayrollMonth } from './payroll-month';
import { PayStatement } from './pay-statement';

/**
 * The pay, reached from Paramètres (docs/21): the month in `?month=YYYY-MM`,
 * a worker's statement with `&worker=<id>`, so that a month or a statement
 * can be sent as a link and the browser's back goes back to the month.
 *
 * A month that is not one, or one still to come, falls back to this month:
 * it never reaches the API.
 */
export function PayrollScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = monthOf(new Date());
  const asked = params.get('month');
  const month = isMonth(asked) && asked <= current ? asked : current;
  const worker = params.get('worker');

  const go = (to: { month: string; worker?: string }) => {
    const query = new URLSearchParams({ month: to.month });
    if (to.worker) {
      query.set('worker', to.worker);
    }
    router.push(`${pathname}?${query.toString()}`);
  };

  return worker ? (
    <PayStatement month={month} workerId={worker} onBack={() => go({ month })} />
  ) : (
    <PayrollMonth month={month} onMonth={(to) => go({ month: to })} onWorker={(id) => go({ month, worker: id })} />
  );
}
