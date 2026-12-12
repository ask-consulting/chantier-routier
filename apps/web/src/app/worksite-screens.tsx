'use client';

import { ACTIVITY_FEED_READY, ActivityFeed } from '@/features/activity';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Permission, siteToday, taskOptions, WorksiteStatus } from '@chantia/shared';
import { Card, CardBody, EmptyState } from '@/shared/ui';
import { Can, useEveryPermission, useOutsideParty, usePermission, useSession } from '@/features/auth';
import { ClientContacts, ClientSelect } from '@/features/clients';
import { ContractItems, ExpectedLatePenalty, useForgetContractWhenDenied, LinearView, MarketDeadline, MarketSheet, TaskQuantities, useContractualEnd } from '@/features/contract';
import { CONSUMPTION_READY, WorksiteConsumptions } from '@/features/consumptions';
import { WorksiteEquipment } from '@/features/equipment';
import { EquipmentLogs } from '@/features/equipment-logs';
import { MaterialPicker, TaskMaterials } from '@/features/materials';
import { MeasurementStatement, MeasurementStatements } from '@/features/measurements';
import { ExpenseForm, WorksiteExpenses, type ExpenseFormState } from '@/features/expenses';
import {
  CurrentWorksite,
  WorksiteHome,
  WorksiteMembers,
  currentPhaseIndex,
  useCurrentWorksite,
} from '@/features/my-worksites';
import { useWorksitePlan, WorksitePlanning } from '@/features/planning';
import { JournalTodayCard, WorksiteJournal } from '@/features/journal';
import { StorageNotice } from '@/features/organization';
import { PurchaseOrders } from '@/features/purchases';
import { ForgetContracts, Subcontracts } from '@/features/subcontracts';
import { TeamPage, useAttendanceDay, WorkerMonth } from '@/features/team';
import { HseEvents, SafetyTalks, talkMembers } from '@/features/hse';
import { useWorksite, WorksitePage } from '@/features/worksites';
import { TaskBudgets, WorksiteCostDashboard } from '@/features/costs';

/**
 * The pages of the current worksite, composed.
 *
 * Each feature draws a screen for *a* worksite; which one is the current one
 * is the my-worksites feature's business. The route is where the two meet —
 * features do not import each other (docs/13). These are client components
 * because the composition is a function of the worksite, and a function does
 * not cross from a server page to a client one.
 */

/**
 * A page reached by its address without the right to it: said, rather than a
 * page of errors. The menu already hides its entry; this is for the typed
 * address and the shared link. The API refuses anyway — this is the words.
 */
function Allowed({
  permission,
  children,
  worksiteId,
}: {
  permission: Permission | readonly Permission[];
  children: ReactNode;
  /** Held on this worksite — not merely on another one. */
  worksiteId?: string;
}) {
  const t = useTranslations('worksiteNav');
  return (
    <Can permission={permission} worksiteId={worksiteId} fallback={<EmptyState title={t('noAccess')} description={t('noAccessDescription')} />}>
      {children}
    </Can>
  );
}

/** A page the API keeps for the company's own accounts: said to an outside party, and nothing asked. */
function CompanyOnly({ children }: { children: ReactNode }) {
  const t = useTranslations('worksiteNav');
  return useOutsideParty() ? <EmptyState title={t('noAccess')} description={t('companyOnlyDescription')} /> : children;
}

/** A page of the worksite that has no profile card: its name, then the section. */
function Section({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-section">
      <header>
        <p className="text-sm text-fg-muted">{name}</p>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      </header>
      {children}
    </section>
  );
}

export function HomeScreen() {
  return (
    <div className="flex flex-col gap-4">
      <StorageNotice />
      <CurrentWorksite>
        {(worksite) => (
          <div className="flex flex-col gap-5">
            {/* Today's journal, a tap away — for one who reads this worksite's journal. */}
            <Can permission={Permission.JOURNAL_READ} worksiteId={worksite.id}>
              <JournalTodayCard worksiteId={worksite.id} />
            </Can>
            <WorksiteHome worksite={worksite} deadline={<MarketDeadline worksiteId={worksite.id} />} />
            {/* What happened on the site, newest first (docs/26): the home's feed, once the API serves it. */}
            {ACTIVITY_FEED_READY && <ActivityFeed worksiteId={worksite.id} />}
          </div>
        )}
      </CurrentWorksite>
    </div>
  );
}

/**
 * The planning, told whether its worksite is completed: then it is only read
 * (docs/22). And the market's last day, drawn on its chart (docs/28).
 */
function Planning({ worksiteId }: { worksiteId: string }) {
  const worksite = useWorksite(worksiteId);
  const contractualEnd = useContractualEnd(worksiteId);
  return (
    <WorksitePlanning
      worksiteId={worksiteId}
      contractualEnd={contractualEnd}
      completed={worksite.data?.status === WorksiteStatus.COMPLETED}
      onCompleted={() => void worksite.refetch()}
    />
  );
}

export function PlanningScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <Section title={t('planning')} name={worksite.name}>
          <Card>
            <CardBody>
              <Planning worksiteId={worksite.id} />
            </CardBody>
          </Card>
        </Section>
      )}
    </CurrentWorksite>
  );
}

export function TeamScreen() {
  // A day opened from a worker's month comes as `?date=`.
  const date = useSearchParams().get('date');
  return <CurrentWorksite>{(worksite) => <TeamPage worksiteId={worksite.id} initialDate={date} />}</CurrentWorksite>;
}

/** A worker's month on the current worksite: read with the roll call's permission. */
export function WorkerMonthScreen({ workerId }: { workerId: string }) {
  return (
    <Allowed permission={Permission.TIMESHEET_READ}>
      <CurrentWorksite>{(worksite) => <WorkerMonth worksiteId={worksite.id} workerId={workerId} />}</CurrentWorksite>
    </Allowed>
  );
}

export function EquipmentScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <Section title={t('equipment')} name={worksite.name}>
          <Card>
            <CardBody>
              <WorksiteEquipment worksiteId={worksite.id} />
            </CardBody>
          </Card>
        </Section>
      )}
    </CurrentWorksite>
  );
}

/** What the worksite's machines did, day by day (docs/30 §12.1): under `worksite:read` on this worksite. */
export function EquipmentLogsScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <CompanyOnly>
          <Allowed permission={Permission.WORKSITE_READ} worksiteId={worksite.id}>
            <Section title={t('equipmentLogs')} name={worksite.name}>
              <EquipmentLogs worksiteId={worksite.id} />
            </Section>
          </Allowed>
        </CompanyOnly>
      )}
    </CurrentWorksite>
  );
}

export function MaterialsScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <CompanyOnly>
          <Allowed permission={Permission.MATERIAL_READ}>
            <Section title={t('materials')} name={worksite.name}>
              <Card>
                <CardBody>
                  <TaskMaterials
                    worksiteId={worksite.id}
                    initialPhaseIndex={currentPhaseIndex(worksite)}
                  />
                </CardBody>
              </Card>
              {/* What was used, beside what was planned: no price on it, whatever the right (docs/25). */}
              {CONSUMPTION_READY && <UsedMaterials worksiteId={worksite.id} />}
            </Section>
          </Allowed>
        </CompanyOnly>
      )}
    </CurrentWorksite>
  );
}

function UsedMaterials({ worksiteId }: { worksiteId: string }) {
  const plan = useWorksitePlan(worksiteId);
  return (
    <Card>
      <CardBody>
        <WorksiteConsumptions worksiteId={worksiteId} tasks={plan.data?.tasks ?? []} />
      </CardBody>
    </Card>
  );
}

export function PurchasesScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <Section title={t('purchases')} name={worksite.name}>
          <PurchaseOrders worksiteId={worksite.id} MaterialPicker={MaterialPicker} />
        </Section>
      )}
    </CurrentWorksite>
  );
}

/**
 * The worksite's subcontracts (docs/35): under `purchase:read` on this
 * worksite, like its orders. The planning's lines come from the planning
 * feature, for the lines a contract covers and their progress.
 */
export function SubcontractsScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <>
          <ForgetContracts worksiteId={worksite.id} />
          <Allowed permission={Permission.PURCHASE_READ} worksiteId={worksite.id}>
            <Section title={t('subcontracts')} name={worksite.name}>
              <SubcontractsWithPlan worksiteId={worksite.id} />
            </Section>
          </Allowed>
        </>
      )}
    </CurrentWorksite>
  );
}

function SubcontractsWithPlan({ worksiteId }: { worksiteId: string }) {
  const plan = useWorksitePlan(worksiteId);
  return <Subcontracts worksiteId={worksiteId} tasks={plan.data?.tasks ?? []} />;
}

/** The market sheet, the schedule of items, then the quantities done task by task. */
export function ContractScreen() {
  const t = useTranslations('worksiteNav');
  const tc = useTranslations('contract');
  // The screen stays when the right goes everywhere: what was read under it goes now.
  // The same answer as the gate below (`Can`, held on some worksite).
  useForgetContractWhenDenied(useEveryPermission([Permission.CONTRACT_READ]));
  return (
    <Allowed permission={Permission.CONTRACT_READ}>
      <CurrentWorksite>
        {(worksite) => (
          <Section title={t('contract')} name={worksite.name}>
            <MarketSheet worksiteId={worksite.id} />
            <ContractItems worksiteId={worksite.id} />
            <h2 className="text-lg font-semibold">{tc('quantitiesTitle')}</h2>
            <TaskQuantities worksiteId={worksite.id} />
          </Section>
        )}
      </CurrentWorksite>
    </Allowed>
  );
}

/** The statements the company draws up, and the engineer signs (attachements). */
/** Entering an expense of the current worksite — nothing typed under one account stays under the next. */
export function NewExpenseScreen() {
  const { user } = useSession();
  return <NewExpense key={user?.id ?? ''} />;
}

/**
 * Not a child of `CurrentWorksite`: that one unmounts its page while the next
 * worksite is read, and the form would lose what was typed — worse, an expense
 * sent with no answer, typed again and recorded twice. Once open, the form
 * stays through any change of worksite; only where it stands changes.
 */
function NewExpense() {
  const t = useTranslations('worksiteNav');
  const { id, worksite, worksites, isPending, isMissing, isError } = useCurrentWorksite();
  // On this worksite: a right to record on another one does not open the form here.
  const records = usePermission(Permission.EXPENSE_RECORD, id ?? '');
  const [opened, setOpened] = useState(false);
  if (!opened && worksite && records) {
    setOpened(true);
  }
  const waiting = worksite === null && id !== null && isPending && !isMissing && !isError;
  const state: ExpenseFormState = !records || (worksite === null && !waiting) ? 'closed' : waiting ? 'waiting' : 'open';
  const why =
    worksite === null && !(waiting && opened) ? (
      // Being read for the first time, gone, unreadable, or none at all: its own words.
      <CurrentWorksite>{() => null}</CurrentWorksite>
    ) : !records ? (
      <EmptyState title={t('noAccess')} description={t('noAccessDescription')} />
    ) : null;
  if (!opened) {
    return why;
  }
  // The switcher's own name for it, before the worksite itself is read.
  const name = worksite?.name ?? worksites.find((entry) => entry.id === id)?.name ?? '…';
  return (
    <Section title={t('newExpense')} name={name}>
      {why}
      <ExpenseFormOnPlan worksiteId={id ?? ''} worksiteName={name} state={state} />
    </Section>
  );
}

/**
 * The form, with the worksite's tasks to book on — read here, where the two
 * features meet (planning and expenses do not import each other). The plan
 * not read yet, or not readable: the form still works, on the general costs.
 */
function ExpenseFormOnPlan({ worksiteId, worksiteName, state }: { worksiteId: string; worksiteName: string; state: ExpenseFormState }) {
  const plan = useWorksitePlan(worksiteId, state !== 'closed');
  return <ExpenseForm worksiteId={worksiteId} worksiteName={worksiteName} tasks={taskOptions(plan.data?.tasks ?? [])} state={state} />;
}

/**
 * The current worksite's expenses. One who reads them sees them all — cancel,
 * receipt; one who only records sees their own (« Mes dépenses »).
 */
export function ExpensesScreen() {
  return <CurrentWorksite>{(worksite) => <WorksiteExpensesFor worksite={worksite} />}</CurrentWorksite>;
}

function WorksiteExpensesFor({ worksite }: { worksite: { id: string; name: string } }) {
  const t = useTranslations('worksiteNav');
  const reads = usePermission(Permission.EXPENSE_READ, worksite.id);
  const records = usePermission(Permission.EXPENSE_RECORD, worksite.id);
  if (!reads && !records) {
    return <EmptyState title={t('noAccess')} description={t('noAccessDescription')} />;
  }
  return (
    <Section title={t(reads ? 'expenses' : 'myExpenses')} name={worksite.name}>
      <WorksiteExpenses worksiteId={worksite.id} mine={!reads} />
    </Section>
  );
}

/** The journal, with the plan's tasks to take a note on — the plan not readable, notes go on the day. */
function JournalOnPlan({ worksiteId }: { worksiteId: string }) {
  const plan = useWorksitePlan(worksiteId);
  return <WorksiteJournal worksiteId={worksiteId} tasks={taskOptions(plan.data?.tasks ?? [])} />;
}

/** The current worksite's journal: its days, and the page of one. */
export function JournalScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        // On this worksite: a right to read the journal of another one does not open it here.
        <Allowed permission={Permission.JOURNAL_READ} worksiteId={worksite.id}>
          <Section title={t('journal')} name={worksite.name}>
            <JournalOnPlan worksiteId={worksite.id} />
          </Section>
        </Allowed>
      )}
    </CurrentWorksite>
  );
}

export function MeasurementsScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <Allowed permission={Permission.MEASUREMENT_READ}>
      <CurrentWorksite>
        {(worksite) => (
          <Section title={t('measurements')} name={worksite.name}>
            <MeasurementStatements worksiteId={worksite.id} />
          </Section>
        )}
      </CurrentWorksite>
    </Allowed>
  );
}

/** One statement, reached from the list or by its link: the API says whether it is the caller's to read. */
export function MeasurementScreen({ id }: { id: string }) {
  const t = useTranslations('worksiteNav');
  return (
    <section className="flex flex-col gap-section">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t('measurements')}</h1>
      </header>
      <MeasurementStatement id={id} />
    </section>
  );
}

/** Along the road: where each layer was planned, and where it is done. */
export function LinearScreen() {
  const t = useTranslations('worksiteNav');
  // The screen stays when the right goes everywhere: what was read under it goes now.
  useForgetContractWhenDenied(useEveryPermission([Permission.CONTRACT_READ]));
  return (
    <Allowed permission={[Permission.WORKSITE_READ, Permission.CONTRACT_READ]}>
      <CurrentWorksite>
        {(worksite) => (
          <Section title={t('linear')} name={worksite.name}>
            <Card>
              <CardBody>
                <LinearView worksiteId={worksite.id} />
              </CardBody>
            </Card>
          </Section>
        )}
      </CurrentWorksite>
    </Allowed>
  );
}

/**
 * The worksite's cost dashboard (docs/20): its figures for whoever reads the
 * worksite, its money only with `budget:read` there — the dashboard reads
 * that right itself and never asks for the money without it.
 */
export function CostsScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <Allowed permission={Permission.WORKSITE_READ} worksiteId={worksite.id}>
          <Section title={t('costs')} name={worksite.name}>
            <div className="flex flex-col gap-section">
              <WorksiteCostDashboard
                worksiteId={worksite.id}
                // The market's penalties, under the forecast end: they read contract:read and budget:read themselves.
                latePenalty={(forecastEnd) => <ExpectedLatePenalty worksiteId={worksite.id} forecastEnd={forecastEnd} />}
              />
              {/* Shown only with budget:read on the worksite: it reads that right itself. */}
              <TaskBudgets worksiteId={worksite.id} />
            </div>
          </Section>
        </Allowed>
      )}
    </CurrentWorksite>
  );
}

export function WorksiteSettingsScreen() {
  return (
    <CurrentWorksite>
      {(worksite) => (
        <WorksitePage
          id={worksite.id}
          ClientPicker={ClientSelect}
          ClientContacts={ClientContacts}
          Members={WorksiteMembers}
        />
      )}
    </CurrentWorksite>
  );
}

/**
 * The worksite's safety reports (docs/36), behind `HSE_READY`. The victims of
 * a report are picked from the day's roll call — who is on the worksite today
 * (PROVISIONAL: the contract names no team route; the API checks again that
 * each one is on the worksite). Read only for whoever may report: unread, or
 * refused (no `timesheet:read`), an accident cannot be reported from here.
 */
function HseOnSite({ worksiteId }: { worksiteId: string }) {
  const reports = usePermission(Permission.HSE_REPORT, worksiteId);
  // The report's victims come from its own route (`…/hse-events/team`, hse:report alone): no roll call read for it.
  // The talk's day: its roll call offers who was there (docs/36 §3) — read under timesheet:read only, while the form is open.
  const readsTeam = usePermission(Permission.TIMESHEET_READ, worksiteId);
  const [talkDay, setTalkDay] = useState(() => siteToday(new Date()));
  const [holding, setHolding] = useState(false);
  const talkRead = useAttendanceDay(reports && readsTeam && holding ? worksiteId : null, talkDay, { brief: true });
  const talkTeam = !readsTeam
    ? null
    : talkRead.isSuccess
      ? talkMembers(talkRead.data.entries)
      : talkRead.isError
        ? null
        : undefined;
  return (
    <div className="flex flex-col gap-section">
      <HseEvents worksiteId={worksiteId} />
      <SafetyTalks worksiteId={worksiteId} day={talkDay} onDay={setTalkDay} team={talkTeam} onHolding={setHolding} />
    </div>
  );
}

/** The page itself answers 404 while `HSE_READY` is closed (`app/hse/page.tsx`). */
export function HseScreen() {
  const t = useTranslations('worksiteNav');
  return (
    <CurrentWorksite>
      {(worksite) => (
        <Section title={t('hse')} name={worksite.name}>
          <HseOnSite worksiteId={worksite.id} />
        </Section>
      )}
    </CurrentWorksite>
  );
}
