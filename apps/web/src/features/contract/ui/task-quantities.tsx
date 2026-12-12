'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  durationFromRates,
  formatPk,
  latestEntryDay,
  parsePk,
  Permission,
  planDays,
  QUANTITY_ERRORS,
  type IQuantityEntry,
  type IRecordQuantity,
  type ITaskContractItem,
} from '@chantia/shared';
import { Alert, Badge, Button, Card, CardBody, Checkbox, Dialog, EmptyState, Field, Select, Skeleton } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { savedNothing } from '@/shared/lib/request-id';
import { today, typed } from '@/shared/lib/typed';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import {
  useContractItems,
  useCorrectQuantity,
  useCorrections,
  usePlanTasks,
  useRecordQuantity,
  useSetTaskShares,
  useTaskQuantities,
  useTaskShares,
} from '../api/contract.queries';
import { formatQuantity, leafTasks, refusal } from '../model/contract-display';

/**
 * Quantities, task by task: the items a lowest line carries, what is done of
 * each, the day's entry, and what was entered before. A task linked to items
 * takes its progress from them.
 */
export function TaskQuantities({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('contract');
  const plan = usePlanTasks(worksiteId);
  const [taskId, setTaskId] = useState<string | null>(null);
  const leaves = leafTasks(plan.data?.tasks ?? []);
  const chosen = leaves.find((leaf) => leaf.task.id === taskId) ?? leaves[0];

  if (plan.isPending) {
    return <Skeleton className="h-24" />;
  }
  if (!chosen) {
    return <EmptyState title={t('noTasksTitle')} description={t('noTasksDescription')} />;
  }
  return (
    <div className="flex flex-col gap-section">
      <div className="sm:max-w-3xl">
        <Select
          label={t('task')}
          // By phase, as the planning reads; the label is what is left of the path, so it fits.
          // Isolated: a Latin label in an Arabic page must not carry the « % » away.
          options={leaves.map((leaf) => ({
            value: leaf.task.id,
            // By the phase's id: two phases of the same name stay two groups.
            group: leaf.phase?.label,
            groupId: leaf.phase?.id,
            label: `\u2068${leaf.within}\u2069 · ${leaf.task.progress} %`,
          }))}
          value={chosen.task.id}
          onChange={(event) => setTaskId(event.target.value)}
        />
      </div>
      <TaskPanel
        key={chosen.task.id}
        worksiteId={worksiteId}
        taskId={chosen.task.id}
        plannedDays={chosen.task.plannedStart && chosen.task.plannedEnd ? planDays(chosen.task.plannedStart, chosen.task.plannedEnd) : null}
      />
    </div>
  );
}

function TaskPanel({ worksiteId, taskId, plannedDays }: { worksiteId: string; taskId: string; plannedDays: number | null }) {
  const t = useTranslations('contract');
  const locale = useLocale() as Locale;
  const shares = useTaskShares(taskId);
  const entries = useTaskQuantities(worksiteId, taskId);
  const canManage = usePermission(Permission.CONTRACT_MANAGE, worksiteId);
  const canRecord = usePermission(Permission.QUANTITY_RECORD, worksiteId);
  const canCorrect = usePermission(Permission.QUANTITY_CORRECT, worksiteId);
  const [correcting, setCorrecting] = useState<IQuantityEntry | null>(null);
  const [linking, setLinking] = useState(false);
  const byItem = new Map(shares.data?.map((share) => [share.contractItemId, share]));

  return (
    <div className="flex flex-col gap-section">
      {linking && (
        <LinkDialog worksiteId={worksiteId} taskId={taskId} shares={shares.data ?? []} onClose={() => setLinking(false)} />
      )}
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">{t('taskItems')}</h2>
            {canManage && (
              <Button variant="secondary" size="sm" onClick={() => setLinking(true)}>
                {t('linkItems')}
              </Button>
            )}
          </div>
          {shares.isPending && <Skeleton className="h-12" />}
          {shares.data?.length === 0 && <p className="text-sm text-fg-muted">{t('noShares')}</p>}
          <ul className="flex flex-col gap-2 text-sm">
            {shares.data?.map((share) => (
              <li key={share.id} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-2 first:border-t-0">
                <span>
                  {/* The task's own quantity: its number is an inner key, never shown (docs/27). */}
                  {share.ownMeasure ? (
                    <span className="font-medium">{t('ownMeasure')}</span>
                  ) : (
                    <span className="font-medium tabular-nums" dir="ltr">
                      {share.number}
                    </span>
                  )}{' '}
                  {share.label}
                </span>
                <span className="tabular-nums">
                  {t('doneOfPlanned', {
                    done: formatQuantity(share.done, locale),
                    planned: formatQuantity(share.plannedQuantity, locale),
                    unit: share.unit,
                  })}
                  {share.done > share.plannedQuantity && (
                    <Badge tone="signal" className="ms-2">
                      {t('overPlanned')}
                    </Badge>
                  )}
                  {share.plannedValue !== undefined && (
                    <span className="ms-2 text-fg-muted">{formatAmount(share.plannedValue, locale)}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {shares.data && <TaskDuration shares={shares.data} plannedDays={plannedDays} />}
        </CardBody>
      </Card>

      {canRecord && shares.data && shares.data.length > 0 && <RecordForm worksiteId={worksiteId} shares={shares.data} />}
      {correcting && (
        <CorrectDialog
          worksiteId={worksiteId}
          entry={correcting}
          unit={byItem.get(correcting.contractItemId)?.unit ?? ''}
          onClose={() => setCorrecting(null)}
        />
      )}

      <Card>
        <CardBody className="flex flex-col gap-3">
          <h2 className="font-semibold">{t('history')}</h2>
          {entries.data?.length === 0 && <p className="text-sm text-fg-muted">{t('noEntries')}</p>}
          <ul className="flex flex-col gap-2 text-sm">
            {entries.data?.map((entry) => {
              const share = byItem.get(entry.contractItemId);
              // Cancelled at 0: it stays, struck through — what was recorded, and that it was undone.
              const cancelled = entry.quantity === 0;
              return (
                <li key={entry.id} className="flex flex-wrap justify-between gap-2 border-t border-border pt-2 first:border-t-0">
                  <span className={cancelled ? 'text-fg-muted line-through' : undefined}>
                    {formatDate(entry.doneOn, locale)}
                    {share && (
                      <span className="text-fg-muted">
                        {' · '}
                        {share.ownMeasure ? t('ownMeasure') : <span dir="ltr">{share.number}</span>}
                      </span>
                    )}
                    {entry.pkStartM !== null && entry.pkEndM !== null && (
                      <span className="text-fg-muted">
                        {' · '}
                        {/* One run, left to right in Arabic too: start, then end. */}
                        <span dir="ltr" className="inline-block tabular-nums">
                          PK {formatPk(entry.pkStartM)} → {formatPk(entry.pkEndM)}
                        </span>
                      </span>
                    )}
                    {entry.note && <span className="block text-fg-muted">{entry.note}</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    {cancelled ? (
                      <Badge tone="neutral">{t('cancelled')}</Badge>
                    ) : (
                      entry.corrections > 0 && <Badge tone="info">{t('corrected')}</Badge>
                    )}
                    <span className={`font-medium tabular-nums ${cancelled ? 'text-fg-muted line-through' : ''}`}>
                      {formatQuantity(entry.quantity, locale)} {share?.unit}
                    </span>
                    {canCorrect && (
                      <Button size="sm" variant="secondary" onClick={() => setCorrecting(entry)}>
                        {t('correct')}
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

type QuantityBody = Omit<IRecordQuantity, 'clientId'>;

/** One entry as last sent: the share it went to, and its body exactly. */
interface Attempt {
  shareId: string;
  body: QuantityBody;
}

/** The same entry again: the same share, the same body — the API's own test for its key. */
function sameEntry(attempt: Attempt | null, shareId: string, body: QuantityBody): boolean {
  return (
    attempt !== null &&
    attempt.shareId === shareId &&
    attempt.body.doneOn === body.doneOn &&
    attempt.body.quantity === body.quantity &&
    attempt.body.pkStartM === body.pkStartM &&
    attempt.body.pkEndM === body.pkEndM &&
    attempt.body.note === body.note
  );
}

/**
 * No answer, or the server's own failure: the entry may well have been
 * recorded. Sent again as it is, under its key, it counts once; changed first,
 * it would go under a new key and might count twice — the message says so.
 */
function answerLost(error: unknown): boolean {
  return !savedNothing(error);
}

function clientIdTaken(error: unknown): boolean {
  return error instanceof ApiError && (error.fields ?? []).some((field) => field.code === QUANTITY_ERRORS.clientIdTaken);
}

/**
 * The day's quantity on one of the task's items. A day not done yet is
 * refused — tomorrow is the furthest, on the site's clock, as the API says.
 * Going past what was planned is allowed: the badge says so, nothing stops it.
 */
function RecordForm({ worksiteId, shares }: { worksiteId: string; shares: ITaskContractItem[] }) {
  const t = useTranslations('contract');
  const tForm = useTranslations('form.errors');
  const record = useRecordQuantity(worksiteId);
  // The entry's key, drawn with the form, and what it was sent with: the same
  // entry sent again (an answer lost, a second click) goes under it and is
  // recorded once; an entry changed since gets a new one, as the next entry does.
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const renew = () => {
    setAttempt(null);
    setClientId(crypto.randomUUID());
  };
  const [shareId, setShareId] = useState(shares[0]!.id);
  const [doneOn, setDoneOn] = useState(today);
  const [amount, setAmount] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const quantity = typed(amount, 0);
  const pkStart = start.trim() ? parsePk(start) : null;
  const pkEnd = end.trim() ? parsePk(end) : null;
  const latest = latestEntryDay(new Date());
  const badStart = start.trim() !== '' && pkStart === null;
  const badEnd = end.trim() !== '' && pkEnd === null;
  const oneEnd = (start.trim() === '') !== (end.trim() === '');
  const reversed = pkStart !== null && pkEnd !== null && pkEnd < pkStart;
  const future = doneOn > latest;
  const ok = quantity !== null && quantity > 0 && doneOn !== '' && !future && !badStart && !badEnd && !oneEnd && !reversed;
  const why = refusal(record.error, (key) => tForm.has(key));
  const keyTaken = clientIdTaken(record.error);
  const unit = shares.find((share) => share.id === shareId)?.unit ?? '';

  const submit = () => {
    if (!ok || quantity === null || record.isPending) {
      return;
    }
    const body = { doneOn, quantity, pkStartM: pkStart, pkEndM: pkEnd, note: note.trim() || null };
    const key = attempt === null || sameEntry(attempt, shareId, body) ? clientId : crypto.randomUUID();
    setClientId(key);
    setAttempt({ shareId, body });
    record.mutate(
      { shareId, data: { ...body, clientId: key } },
      {
        onSuccess: () => {
          renew();
          setAmount('');
          setStart('');
          setEnd('');
          setNote('');
        },
        onError: (error) => {
          // The key refused: nothing of this entry was recorded — sent again, it goes under a new one.
          if (clientIdTaken(error)) {
            renew();
          }
        },
      },
    );
  };

  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('recordTitle')}</h2>
        {record.isError && (
          <Alert tone="danger">
            {keyTaken ? t('clientIdTaken') : answerLost(record.error) ? t('mayBeRecorded') : why ? tForm(why) : t('saveError')}
          </Alert>
        )}
        {record.isSuccess && <Alert tone="success">{t('recorded')}</Alert>}
        {/* Closed while it goes: what is typed then would be cleared with what was recorded. */}
        <fieldset disabled={record.isPending} className="flex min-w-0 flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label={t('item')}
              options={shares.map((share) => ({ value: share.id, label: share.ownMeasure ? t('ownMeasure') : `${share.number} · ${share.label}` }))}
              value={shareId}
              onChange={(event) => setShareId(event.target.value)}
            />
            <Field
              label={t('doneOn')}
              type="date"
              required
              max={latest}
              value={doneOn}
              error={future ? tForm('dayInFuture') : undefined}
              onChange={(event) => setDoneOn(event.target.value)}
            />
            <Field
              label={t('quantityIn', { unit })}
              required
              inputMode="decimal"
              value={amount}
              error={amount.trim() && (quantity === null || quantity === 0) ? t('invalidQuantity') : undefined}
              onChange={(event) => setAmount(event.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field
                label={t('pkStart')}
                placeholder="1+200"
                dir="ltr"
                value={start}
                error={badStart ? t('invalidPk') : oneEnd && start.trim() === '' ? tForm('pkBothEnds') : undefined}
                onChange={(event) => setStart(event.target.value)}
              />
              <Field
                label={t('pkEnd')}
                placeholder="1+650"
                dir="ltr"
                value={end}
                error={
                  badEnd ? t('invalidPk') : reversed ? tForm('pkOrder') : oneEnd && end.trim() === '' ? tForm('pkBothEnds') : undefined
                }
                onChange={(event) => setEnd(event.target.value)}
              />
            </div>
          </div>
          <Field label={t('note')} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
        </fieldset>
        <div className="flex justify-end">
          <Button variant="primary" loading={record.isPending} disabled={!ok} onClick={submit}>
            {t('record')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

/**
 * A recorded quantity as it should have been — or 0, which cancels it — and
 * why. Under the same rules as a new one; what it said before is kept, and
 * listed here.
 */
function CorrectDialog({
  worksiteId,
  entry,
  unit,
  onClose,
}: {
  worksiteId: string;
  entry: IQuantityEntry;
  unit: string;
  onClose: () => void;
}) {
  const t = useTranslations('contract');
  const tForm = useTranslations('form.errors');
  const locale = useLocale() as Locale;
  const correct = useCorrectQuantity(worksiteId);
  const past = useCorrections(entry.id);
  const [doneOn, setDoneOn] = useState(entry.doneOn);
  const [amount, setAmount] = useState(String(entry.quantity));
  const [start, setStart] = useState(entry.pkStartM === null ? '' : formatPk(entry.pkStartM));
  const [end, setEnd] = useState(entry.pkEndM === null ? '' : formatPk(entry.pkEndM));
  const [reason, setReason] = useState('');
  const quantity = typed(amount, 0);
  const pkStart = start.trim() ? parsePk(start) : null;
  const pkEnd = end.trim() ? parsePk(end) : null;
  const latest = latestEntryDay(new Date());
  const badStart = start.trim() !== '' && pkStart === null;
  const badEnd = end.trim() !== '' && pkEnd === null;
  const oneEnd = (start.trim() === '') !== (end.trim() === '');
  const reversed = pkStart !== null && pkEnd !== null && pkEnd < pkStart;
  const future = doneOn > latest;
  const ok =
    quantity !== null && doneOn !== '' && !future && !badStart && !badEnd && !oneEnd && !reversed && reason.trim() !== '';
  const why = refusal(correct.error, (key) => tForm.has(key));

  const submit = () => {
    if (!ok || quantity === null) {
      return;
    }
    correct.mutate(
      { entryId: entry.id, data: { doneOn, quantity, pkStartM: pkStart, pkEndM: pkEnd, reason: reason.trim() } },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      open
      size="md"
      title={t('correctTitle')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={correct.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={correct.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={correct.isPending} disabled={!ok} onClick={submit}>
            {t('saveCorrection')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {correct.isError && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('doneOn')}
            type="date"
            required
            max={latest}
            value={doneOn}
            error={future ? tForm('dayInFuture') : undefined}
            onChange={(event) => setDoneOn(event.target.value)}
          />
          <Field
            label={t('quantityIn', { unit })}
            required
            inputMode="decimal"
            hint={t('zeroCancels')}
            value={amount}
            error={amount.trim() && quantity === null ? t('invalidQuantity') : undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
          <Field
            label={t('pkStart')}
            dir="ltr"
            value={start}
            error={badStart ? t('invalidPk') : oneEnd && start.trim() === '' ? tForm('pkBothEnds') : undefined}
            onChange={(event) => setStart(event.target.value)}
          />
          <Field
            label={t('pkEnd')}
            dir="ltr"
            value={end}
            error={
              badEnd ? t('invalidPk') : reversed ? tForm('pkOrder') : oneEnd && end.trim() === '' ? tForm('pkBothEnds') : undefined
            }
            onChange={(event) => setEnd(event.target.value)}
          />
        </div>
        <Field label={t('reason')} required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        {past.data && past.data.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-border pt-2 text-xs text-fg-muted">
            <p className="font-medium">{t('pastCorrections')}</p>
            <ul className="flex flex-col gap-1">
              {past.data.map((line) => (
                <li key={line.id}>
                  {formatDate(line.createdAt, locale)} · {line.correctedByLabel} ·{' '}
                  <span className="tabular-nums">
                    {formatQuantity(line.previous.quantity, locale)} → {formatQuantity(line.quantity, locale)}
                  </span>{' '}
                  · {line.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/**
 * How long the task takes at its crews' rates — quantity ÷ rate, the longest
 * share — beside what the planning gives it. Said, not applied: the dates
 * stay the planning's to change.
 */
function TaskDuration({ shares, plannedDays }: { shares: readonly ITaskContractItem[]; plannedDays: number | null }) {
  const t = useTranslations('contract');
  const duration = durationFromRates(shares);
  if (!duration) {
    return null;
  }
  const setBy = shares.find((share) => share.contractItemId === duration.setBy);
  const longer = plannedDays !== null && duration.days > plannedDays;
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
      <p>
        {t('durationFromRates', { days: duration.days })}{' '}
        {setBy && (
          <span className="text-fg-muted">
            {t('durationSetBy', { number: `\u2068${setBy.number}\u2069` })}
          </span>
        )}
      </p>
      {plannedDays !== null && (
        <p className="text-fg-muted">
          {t('durationPlanned', { days: plannedDays })}
          {longer && (
            <Badge tone="signal" className="ms-2">
              {t('durationLonger')}
            </Badge>
          )}
        </p>
      )}
    </div>
  );
}

/** A stretch typed as two PK, read: both or neither, each one a PK, in order. */
function readStretch(start: string, end: string) {
  const pkStart = start.trim() ? parsePk(start) : null;
  const pkEnd = end.trim() ? parsePk(end) : null;
  const badStart = start.trim() !== '' && pkStart === null;
  const badEnd = end.trim() !== '' && pkEnd === null;
  const oneEnd = (start.trim() === '') !== (end.trim() === '');
  const reversed = pkStart !== null && pkEnd !== null && pkEnd < pkStart;
  return { pkStart, pkEnd, badStart, badEnd, oneEnd, reversed, ok: !badStart && !badEnd && !oneEnd && !reversed };
}

interface ShareDraft {
  quantity: string;
  start: string;
  end: string;
  /** The crew's daily rate, in the item's unit; empty for none. */
  rate: string;
}

/**
 * Which items the task carries, how much of each it is planned to do, and
 * where along the road. The whole list is sent each time: a stretch shown
 * here is a stretch sent back, so saving never drops one.
 */
function LinkDialog({
  worksiteId,
  taskId,
  shares,
  onClose,
}: {
  worksiteId: string;
  taskId: string;
  shares: ITaskContractItem[];
  onClose: () => void;
}) {
  const t = useTranslations('contract');
  const tForm = useTranslations('form.errors');
  const items = useContractItems(worksiteId);
  const save = useSetTaskShares(worksiteId, taskId);
  const [planned, setPlanned] = useState<Record<string, ShareDraft>>(() =>
    Object.fromEntries(
      shares.map((share) => [
        share.contractItemId,
        {
          quantity: String(share.plannedQuantity),
          start: share.plannedPkStartM === null ? '' : formatPk(share.plannedPkStartM),
          end: share.plannedPkEndM === null ? '' : formatPk(share.plannedPkEndM),
          rate: share.dailyRate === null ? '' : String(share.dailyRate),
        },
      ]),
    ),
  );
  const chosen = Object.entries(planned).map(([contractItemId, draft]) => ({
    contractItemId,
    plannedQuantity: typed(draft.quantity, 0),
    stretch: readStretch(draft.start, draft.end),
    dailyRate: draft.rate.trim() ? typed(draft.rate, 0.001) : null,
    badRate: draft.rate.trim() !== '' && typed(draft.rate, 0.001) === null,
  }));
  const ok = chosen.every((share) => share.plannedQuantity !== null && share.stretch.ok && !share.badRate);
  const change = (itemId: string, field: keyof ShareDraft, value: string) =>
    setPlanned((current) => ({ ...current, [itemId]: { ...current[itemId]!, [field]: value } }));
  const why = refusal(save.error, (key) => tForm.has(key));

  return (
    <Dialog
      open
      size="md"
      title={t('linkItems')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!ok}
            onClick={() =>
              save.mutate(
                chosen.map((share) => ({
                  contractItemId: share.contractItemId,
                  plannedQuantity: share.plannedQuantity!,
                  plannedPkStartM: share.stretch.pkStart,
                  plannedPkEndM: share.stretch.pkEnd,
                  dailyRate: share.dailyRate,
                })),
                { onSuccess: onClose },
              )
            }
          >
            {t('save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {save.isError && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}
        {items.data?.length === 0 && <p className="text-sm text-fg-muted">{t('emptyDescription')}</p>}
        {items.data?.map((item) => {
          const draft = planned[item.id];
          const stretch = draft ? readStretch(draft.start, draft.end) : null;
          return (
            <div key={item.id} className="flex flex-wrap items-end gap-3 border-t border-border pt-3 first:border-t-0">
              <div className="min-w-48 flex-1">
                <Checkbox
                  label={`${item.number} · ${item.label}`}
                  checked={draft !== undefined}
                  onChange={(event) =>
                    setPlanned((current) => {
                      const next = { ...current };
                      if (event.target.checked) {
                        next[item.id] = { quantity: '', start: '', end: '', rate: '' };
                      } else {
                        delete next[item.id];
                      }
                      return next;
                    })
                  }
                />
              </div>
              {draft !== undefined && stretch !== null && (
                <>
                  <div className="w-40">
                    <Field
                      label={t('plannedIn', { unit: item.unit })}
                      inputMode="decimal"
                      value={draft.quantity}
                      error={draft.quantity.trim() && typed(draft.quantity, 0) === null ? t('invalidQuantity') : undefined}
                      onChange={(event) => change(item.id, 'quantity', event.target.value)}
                    />
                  </div>
                  <div className="w-36">
                    <Field
                      label={t('dailyRate', { unit: item.unit })}
                      inputMode="decimal"
                      value={draft.rate}
                      error={draft.rate.trim() && typed(draft.rate, 0.001) === null ? t('invalidRate') : undefined}
                      onChange={(event) => change(item.id, 'rate', event.target.value)}
                    />
                  </div>
                  <div className="w-32">
                    <Field
                      label={t('plannedPkStart')}
                      placeholder="0+000"
                      dir="ltr"
                      value={draft.start}
                      error={
                        stretch.badStart ? t('invalidPk') : stretch.oneEnd && draft.start.trim() === '' ? tForm('pkBothEnds') : undefined
                      }
                      onChange={(event) => change(item.id, 'start', event.target.value)}
                    />
                  </div>
                  <div className="w-32">
                    <Field
                      label={t('plannedPkEnd')}
                      placeholder="2+400"
                      dir="ltr"
                      value={draft.end}
                      error={
                        stretch.badEnd
                          ? t('invalidPk')
                          : stretch.reversed
                            ? tForm('pkOrder')
                            : stretch.oneEnd && draft.end.trim() === ''
                              ? tForm('pkBothEnds')
                              : undefined
                      }
                      onChange={(event) => change(item.id, 'end', event.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
