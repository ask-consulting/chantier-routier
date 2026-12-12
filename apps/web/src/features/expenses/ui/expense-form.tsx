'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import {
  EXPENSE_AMOUNT_MAX,
  EXPENSE_LABEL_MAX,
  EXPENSE_PAID_FROM_LABELS,
  EXPENSE_SUPPLIER_MAX,
  EXPENSE_TYPE_LABELS,
  ExpensePaidFrom,
  ExpenseType,
  isExpenseAmount,
  moneyInWords,
  Permission,
  readTypedMoney,
  type IExpense,
  type TaskOption,
} from '@chantia/shared';
import { Alert, AnswerAlert, Button, Card, CardBody, Field, MoneyField } from '@/shared/ui';
import { useAccessSettled, usePermission, useSession } from '@/features/auth';
import { getCurrency, typedAmount } from '@/shared/lib/currency';
import { formatAmount } from '@/shared/lib/format';
import { toldApart } from '@/shared/lib/told-apart';
import type { Locale } from '@/shared/i18n/config';
import { recordExpense, uploadReceipt } from '../api/expense-entry.api';
import { CONTRACTS_KEY, expenseKeys, useExpenseEquipment, useExpenseWorkers, usePayableContracts } from '../api/expense.queries';
import { entryError, latestExpenseDay, RESTART_AFTER, siteDay } from '../model/expense-entry';
import { machineName } from '@/shared/lib/naming';
import { paysMachine } from '../model/expense-equipment';
import { EXPENSE_EQUIPMENT_READY, SUBCONTRACTS_READY } from '../model/ready';
import { ContractField, OUTSIDE } from './contract-field';

/** A select, greyed when it is closed, as the fields are. */
const SELECT =
  'rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-fg-muted';

/**
 * One try at recording an expense: its key, the worksite it is for, and the
 * receipt once sent. Fixed at the first send — a retry after an answer lost
 * goes under the same key, to the same worksite, with the same receipt. The
 * tasks offered then are kept too: the one chosen still reads by its name.
 */
interface Attempt {
  clientId: string;
  worksiteId: string;
  worksiteName: string;
  receiptFileId: string | null;
  tasks: readonly TaskOption[];
}

/**
 * Whether the worksite given takes an expense now. `waiting`: still being read,
 * nothing leaves meanwhile. `closed`: gone, unreadable, or no right to record
 * there; the caller says why, and the form keeps what was typed out of sight.
 */
export type ExpenseFormState = 'open' | 'waiting' | 'closed';

/**
 * Entering an expense of a worksite, on the API. The amount is read as written
 * in Tunisia (« 12,500 »), and what is understood is shown before anything is
 * sent. From the first send, the entry is held to its key and its worksite:
 * sent again, the API gives back the expense recorded, never a second one.
 * « Another expense » starts a new entry.
 *
 * What is typed lives here: the caller keeps the form mounted through a change
 * of worksite, and says where it stands (`state`). An entry already sent stays
 * shown and can be sent again whatever the new worksite is — lost with the
 * form, it would be typed a second time and recorded twice.
 */
export function ExpenseForm({
  worksiteId,
  worksiteName,
  tasks = [],
  state = 'open',
}: {
  worksiteId: string;
  worksiteName: string;
  /** The worksite's tasks to book it on; none chosen, the worksite's general costs. */
  tasks?: readonly TaskOption[];
  state?: ExpenseFormState;
}) {
  const t = useTranslations('expenseEntry');
  const tCommon = useTranslations('common');
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const { sessionSignal } = useSession();
  const [type, setType] = useState<ExpenseType | ''>('');
  const [amount, setAmount] = useState('');
  const [spentOn, setSpentOn] = useState(() => siteDay(new Date()));
  const [label, setLabel] = useState('');
  const [supplier, setSupplier] = useState('');
  const [paidFrom, setPaidFrom] = useState<ExpensePaidFrom>(ExpensePaidFrom.WORKSITE_CASH);
  const [taskId, setTaskId] = useState('');
  // An advance's worker: it comes off their pay of the month (docs/21 §3).
  const [workerId, setWorkerId] = useState('');
  // The machine a fuel or repair expense pays, if one (docs/30 §12.4): of that day, so another day or kind empties it.
  const [equipmentId, setEquipmentId] = useState('');
  // The contract a subcontracting payment settles: its id, « outside any contract », or not said yet.
  const [contract, setContract] = useState('');
  /** The worksite those four were chosen on. */
  const [chosenOn, setChosenOn] = useState(worksiteId);
  const [receipt, setReceipt] = useState<File | null>(null);
  // Changed to empty the file field: a file input cannot be cleared through its value.
  const [fileField, setFileField] = useState(0);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [recorded, setRecorded] = useState<IExpense | null>(null);
  // Two submits in one frame: the state is not there yet, this is.
  const sending = useRef(false);

  const read = typedAmount(amount);
  const millimes = isExpenseAmount(read) ? read : null;
  const advance = type === ExpenseType.ADVANCE;
  // What was sent stays on its worksite, its worker and its machine shown from there.
  const site = attempt?.worksiteId ?? worksiteId;
  const asks = attempt !== null || state !== 'closed';
  const team = useExpenseWorkers(site, asks && advance);
  // Nothing in the list tells the one chosen from another of the same name.
  const alike = team.data?.some((worker) => worker.id === workerId && worker.alike) ?? false;
  const taskList = attempt?.tasks ?? tasks;
  const workerField = useId();
  const machineField = useId();
  // The worker's own refusal is said under its field too, where a screen reader looks.
  const workerFailure = failure === 'worker' || failure === 'workerId' ? failure : null;
  // From the first send, what was sent is held: an answer lost, the same key
  // must carry the same content — changed, it would be refused as another
  // expense's key, and « start again » would record a second one. Only
  // « start again » and « another expense » free it.
  const held = attempt !== null;
  // Another worksite with nothing sent, or freed since: its tasks, its people
  // and its machines are not those chosen. The rest of the entry stays.
  if (!held && chosenOn !== worksiteId) {
    setChosenOn(worksiteId);
    setTaskId('');
    setWorkerId('');
    setEquipmentId('');
    setContract('');
  }
  const latest = latestExpenseDay(new Date());
  // A day being typed (« 0002-12-06 ») asks nothing.
  const asksMachine = EXPENSE_EQUIPMENT_READY && paysMachine(type);
  const machines = useExpenseEquipment(site, spentOn, asks && asksMachine && spentOn >= '2000' && spentOn <= latest);
  // Only one still there that day as last read; once sent, the one sent: the same key carries the same content.
  const machineId = asksMachine && (held || machines.data?.some((machine) => machine.id === equipmentId)) ? equipmentId : '';

  const asksContract = SUBCONTRACTS_READY && type === ExpenseType.SUBCONTRACTING;
  const readsContracts = usePermission(Permission.PURCHASE_READ, site);
  // Refused only once the rights are read: until then, never « no contract to choose ».
  const contractsDenied = useAccessSettled() && !readsContracts;
  const contracts = usePayableContracts(site, readsContracts, asks && asksContract);
  // As the machine: one still there as last read; once sent, the one sent.
  const contractId = asksContract && (held || contracts.data?.some((one) => one.id === contract)) && contract !== OUTSIDE ? contract : '';
  const contractSaid = !asksContract || contractsDenied || contracts.data?.length === 0 || contract === OUTSIDE || contractId !== '';

  /** `withoutReceipt`: no room for it, the expense goes alone — the same content from then on. */
  const send = async (withoutReceipt = false) => {
    // The switcher already shows the next worksite while it is read: nothing leaves for the one before.
    if (sending.current || state === 'waiting' || (state === 'closed' && !attempt)) {
      return;
    }
    // Refused for its machine, nothing was recorded: sent again without it, as
    // the button says, under the same key. All else goes as it was.
    const machine = failure === 'equipmentId' ? '' : machineId;
    setEquipmentId(machine);
    setFailure(null);
    if (!type) {
      setFailure('type');
      return;
    }
    if (millimes === null) {
      setFailure(readTypedMoney(amount, { currency: getCurrency() }).kind === 'unclear' ? 'amountUnclear' : read === null ? 'amount' : 'amountRange');
      return;
    }
    if (!spentOn || spentOn > latest) {
      setFailure('spentOn');
      return;
    }
    // Required here before the API asks it: an advance with no worker stays out of the pay.
    if (advance && !workerId) {
      setFailure('worker');
      return;
    }
    // Left out, the payment would count on top of the contract's certified amount: said, never supposed.
    if (!held && !contractSaid) {
      setFailure('contract');
      return;
    }
    const current: Attempt = attempt ?? { clientId: crypto.randomUUID(), worksiteId, worksiteName, receiptFileId: null, tasks };
    setAttempt(current);
    if (withoutReceipt) {
      setReceipt(null);
      setFileField((field) => field + 1);
    }
    sending.current = true;
    setPending(true);
    // This session's: a switch or a sign-out stops what it started here.
    const signal = sessionSignal();
    try {
      // The receipt once: a retry does not send the photo again.
      const receiptFileId = current.receiptFileId ?? (receipt && !withoutReceipt ? await uploadReceipt(current.worksiteId, receipt, signal) : null);
      if (signal.aborted) {
        // The session ended while the photo went: no expense under the next one.
        return;
      }
      if (receiptFileId !== current.receiptFileId) {
        setAttempt({ ...current, receiptFileId });
      }
      const expense = await recordExpense(current.worksiteId, {
        clientId: current.clientId,
        type,
        amount: millimes,
        spentOn,
        label: label.trim() || null,
        supplier: supplier.trim() || null,
        paidFrom,
        taskId: taskId || null,
        receiptFileId,
        // On an advance only: on any other kind, the API refuses it.
        ...(advance ? { workerId } : {}),
        ...(machine ? { equipmentId: machine } : {}),
        ...(contractId ? { subcontractId: contractId } : {}),
      }, signal);
      setRecorded(expense);
      if (contractId) {
        void queryClient.invalidateQueries({ queryKey: CONTRACTS_KEY });
      }
      await queryClient.invalidateQueries({ queryKey: expenseKeys.ofWorksite(current.worksiteId) });
    } catch (error) {
      if (signal.aborted) {
        // Stopped by the session's end: nothing to say on a page about to leave.
        return;
      }
      const key = entryError(error, contractId !== '');
      if (key === 'receiptTaken' || key === 'receiptFileId') {
        // That photo is another expense's, or cannot be attached: the field is
        // freed for another one, and the next send uploads it.
        setReceipt(null);
        setFileField((field) => field + 1);
        setAttempt({ ...current, receiptFileId: null });
      }
      setFailure(key);
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  /** After a refusal that says nothing was recorded: the same entry, under a new key, open to change. */
  const restart = () => {
    if (failure === 'equipmentId') {
      // Not there that day any more: chosen again, from the list read again.
      setEquipmentId('');
      void machines.refetch();
    }
    if (failure === 'subcontractId') {
      setContract('');
      // The right may be what went: nothing is asked for without it.
      if (readsContracts) {
        void contracts.refetch();
      }
    }
    setAttempt(null);
    setFailure(null);
  };

  const another = () => {
    setType('');
    setAmount('');
    setSpentOn(siteDay(new Date()));
    setLabel('');
    setSupplier('');
    setTaskId('');
    setWorkerId('');
    setEquipmentId('');
    setContract('');
    setReceipt(null);
    setFileField((field) => field + 1);
    setAttempt(null);
    setFailure(null);
    setRecorded(null);
  };

  if (recorded) {
    return (
      <Card>
        <CardBody className="flex flex-col gap-3">
          <Alert tone="success">
            {t('recorded', {
              amount: formatAmount(recorded.amount, locale),
              type: EXPENSE_TYPE_LABELS[recorded.type][locale],
              worksite: attempt?.worksiteName ?? worksiteName,
            })}
          </Alert>
          <div>
            <Button variant="primary" onClick={another}>
              {t('another')}
            </Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    // Out of sight, never unmounted: the photo picked stays in its field.
    <Card hidden={state === 'closed' && !held}>
      <CardBody>
        <form method="post" onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void send();
          }} className="flex flex-col gap-4">
          {/* Held to the worksite of the first send: the same key never goes to another. */}
          <p className="text-sm text-fg-muted">
            {t(attempt ? 'worksiteLocked' : 'worksite', { name: attempt?.worksiteName ?? worksiteName })}
          </p>

          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t('type')}
            <select
              value={type}
              onChange={(event) => {
                setType(event.target.value as ExpenseType);
                setEquipmentId('');
                setContract('');
              }}
              required
              disabled={held}
              className={SELECT}
            >
              <option value="" disabled>
                {t('chooseType')}
              </option>
              {Object.values(ExpenseType).map((value) => (
                <option key={value} value={value}>
                  {EXPENSE_TYPE_LABELS[value][locale]}
                </option>
              ))}
            </select>
          </label>

          {asksContract && (
            <ContractField
              contracts={contracts}
              tasks={taskList}
              denied={contractsDenied}
              value={held || contractId ? contract : contract === OUTSIDE ? OUTSIDE : ''}
              onChange={(chosen) => {
                setContract(chosen);
                setFailure((was) => (was === 'contract' ? null : was));
              }}
              disabled={held}
              failure={failure === 'contract' || failure === 'subcontractId' ? failure : null}
              className={SELECT}
            />
          )}

          {advance && (
            <div className="flex flex-col gap-1.5 text-sm font-medium">
              <label htmlFor={workerField}>{t('worker')}</label>
              <select
                id={workerField}
                value={workerId}
                onChange={(event) => setWorkerId(event.target.value)}
                // Checked on send, with its own message: not the browser's bubble.
                aria-required
                aria-invalid={workerFailure ? true : undefined}
                aria-describedby={[
                  workerFailure ? `${workerField}-error` : null,
                  team.data?.length === 0 ? `${workerField}-empty` : null,
                  team.isError ? `${workerField}-load` : null,
                  alike ? `${workerField}-alike` : null,
                  `${workerField}-hint`,
                ]
                  .filter(Boolean)
                  .join(' ')}
                disabled={held || team.isPending}
                className={SELECT}
              >
                <option value="" disabled>
                  {t('chooseWorker')}
                </option>
                {team.data?.map((worker) => (
                  <option key={worker.id} value={worker.id}>
                    {toldApart(worker)}
                  </option>
                ))}
              </select>
              {workerFailure && (
                <span id={`${workerField}-error`} className="text-xs font-normal text-danger">
                  {t(`errors.${workerFailure}`)}
                </span>
              )}
              {alike && (
                <span id={`${workerField}-alike`} className="text-xs font-normal">
                  {tCommon('workerAlike')}
                </span>
              )}
              {team.data?.length === 0 && (
                <span id={`${workerField}-empty`} className="text-xs font-normal text-fg-muted">
                  {t('noTeam')}
                </span>
              )}
              {team.isError && (
                <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-danger">
                  <span id={`${workerField}-load`}>{t('teamError')}</span>
                  <Button variant="secondary" size="sm" loading={team.isFetching} onClick={() => void team.refetch()}>
                    {t('teamRetry')}
                  </Button>
                </span>
              )}
              <span id={`${workerField}-hint`} className="text-xs font-normal text-fg-muted">
                {t('workerHint')}
              </span>
            </div>
          )}

          <MoneyField
            label={t('amount')}
            required
            disabled={held}
            value={amount}
            onValue={(typed) => {
              setAmount(typed);
              setFailure((was) => (was === 'amount' || was === 'amountUnclear' || was === 'amountRange' ? null : was));
            }}
            hint={t('amountHint')}
          />
          <Field
            label={t('spentOn')}
            type="date"
            required
            disabled={held}
            max={latest}
            value={spentOn}
            onChange={(event) => {
              setSpentOn(event.target.value);
              setEquipmentId('');
            }}
          />

          {asksMachine && (
            <div className="flex flex-col gap-1.5 text-sm font-medium">
              <label htmlFor={machineField}>{t('machine')}</label>
              <select
                id={machineField}
                value={machineId}
                onChange={(event) => setEquipmentId(event.target.value)}
                aria-invalid={failure === 'equipmentId' ? true : undefined}
                aria-describedby={`${machineField}-said`}
                disabled={held || !machines.data?.length}
                className={SELECT}
              >
                <option value="">{t(machines.isLoading ? 'machinesLoading' : 'noMachine')}</option>
                {machines.data?.map((machine) => (
                  <option key={machine.id} value={machine.id}>
                    {machineName(machine)}
                  </option>
                ))}
              </select>
              <span id={`${machineField}-said`} className={`text-xs font-normal ${machines.isError || failure === 'equipmentId' ? 'text-danger' : 'text-fg-muted'}`}>
                {t(failure === 'equipmentId' ? 'errors.equipmentId' : machines.isError ? 'machinesError' : machines.data?.length === 0 ? 'noMachineThatDay' : 'machineHint')}
              </span>
              {machines.isError && (
                <div>
                  <Button variant="secondary" size="sm" loading={machines.isFetching} onClick={() => void machines.refetch()}>
                    {t('teamRetry')}
                  </Button>
                </div>
              )}
            </div>
          )}

          <Field label={t('label')} disabled={held} maxLength={EXPENSE_LABEL_MAX} value={label} onChange={(event) => setLabel(event.target.value)} />
          <Field label={t('supplier')} disabled={held} maxLength={EXPENSE_SUPPLIER_MAX} value={supplier} onChange={(event) => setSupplier(event.target.value)} />

          {taskList.length > 0 && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('task')}
              <select
                value={taskId}
                disabled={held}
                onChange={(event) => setTaskId(event.target.value)}
                className={SELECT}
              >
                <option value="">{t('generalCosts')}</option>
                {taskList.map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          <fieldset disabled={held} className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">{t('paidFrom')}</legend>
            {Object.values(ExpensePaidFrom).map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input type="radio" name="paidFrom" value={value} checked={paidFrom === value} onChange={() => setPaidFrom(value)} />
                {EXPENSE_PAID_FROM_LABELS[value][locale]}
              </label>
            ))}
          </fieldset>

          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t('receipt')}
            <input
              key={fileField}
              type="file"
              accept="image/*,application/pdf"
              // Once sent, the photo stays that entry's: no other one to pick.
              disabled={attempt?.receiptFileId != null}
              onChange={(event) => setReceipt(event.target.files?.[0] ?? null)}
              className="text-sm font-normal"
            />
          </label>

          {/* By the buttons: on a phone, the top of the form is off the screen. */}
          {failure && (
            <AnswerAlert tone="danger" answer={failure}>
              {failure === 'amountUnclear' ? tCommon('money.choose') : t(`errors.${failure}`, { max: moneyInWords(EXPENSE_AMOUNT_MAX, locale, getCurrency()) })}
            </AnswerAlert>
          )}
          {failure !== null && RESTART_AFTER.has(failure) && (
            <div>
              <Button variant="secondary" className="h-auto min-h-10 py-2" onClick={restart}>
                {t('restart')}
              </Button>
            </div>
          )}
          <Button type="submit" variant="primary" loading={pending || state === 'waiting'}>
            {t(failure === 'equipmentId' ? 'sendWithoutMachine' : attempt ? 'retry' : 'submit')}
          </Button>
          {failure === 'storageFull' && (
            <Button variant="secondary" onClick={() => void send(true)}>
              {t('sendWithoutReceipt')}
            </Button>
          )}
        </form>
      </CardBody>
    </Card>
  );
}
