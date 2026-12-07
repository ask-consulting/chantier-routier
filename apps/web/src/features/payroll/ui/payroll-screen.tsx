'use client';

import type { ReactNode } from 'react';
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `owed`: what the company owes beside the pay, given by the route that
 * composes the screen — for the month (`null`), or for a worker.
 */
export function PayrollScreen({ owed }: { owed?: (workerId: string | null) => ReactNode } = {}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = monthOf(new Date());
  const asked = params.get('month');
  const month = isMonth(asked) && asked <= current ? asked : current;
  // Only an id can name a worker: anything else (a link cut short, typed by hand)
  // opens the month rather than an error from the API.
  const askedWorker = params.get('worker');
  const worker = askedWorker && UUID.test(askedWorker) ? askedWorker : null;

  const go = (to: { month: string; worker?: string }) => {
    const query = new URLSearchParams({ month: to.month });
    if (to.worker) {
      query.set('worker', to.worker);
    }
    router.push(`${pathname}?${query.toString()}`);
  };

  return worker ? (
    <PayStatement month={month} workerId={worker} onBack={() => go({ month })} owed={owed?.(worker)} />
  ) : (
    <PayrollMonth month={month} onMonth={(to) => go({ month: to })} onWorker={(id) => go({ month, worker: id })} owed={owed?.(null)} />
  );
}
