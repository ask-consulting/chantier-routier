'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { MEASUREMENT_REASON_MAX, MeasurementStatus, Permission, SignatureMode, type IMeasurementLine, type IMeasurementStatement } from '@chantia/shared';
import { Alert, Badge, Button, ButtonLink, ConfirmDialog, Dialog, EmptyState, Field, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { EditIcon } from '@/shared/lib/icons';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { usePermission, useSession } from '@/features/auth';
import { useAdjustLine, useDeleteStatement, useResetLine, useStatement, useTransition } from '../api/measurement.queries';
import { formatQuantity, refusal, signedQuantity, standingOf, STATUS_TONE } from '../model/measurement-display';

/** The reason dialogs: taking back, refusing, an offline signature. */
type Asking = 'return' | 'refusal' | 'offline-signature' | null;
/** The confirmations: submitting, signing, deleting. */
type Confirming = 'submit' | 'signature' | 'delete' | null;

/**
 * One statement: its lines, and what the caller may do with it at its status —
 * the company drafts, adjusts and submits; the engineer signs or refuses; an
 * administrator records a signature given on paper. The buttons are the
 * API's rules shown; the API decides.
 */
export function MeasurementStatement({ id }: { id: string }) {
  const t = useTranslations('measurements');
  const statement = useStatement(id);

  if (statement.isPending) {
    return <Skeleton className="h-48" />;
  }
  if (statement.isError) {
    const missing = statement.error instanceof ApiError && statement.error.status === 404;
    return missing ? (
      <EmptyState title={t('missingTitle')} description={t('missingDescription')} action={<ButtonLink href="/measurements">{t('back')}</ButtonLink>} />
    ) : (
      <Alert tone="danger">{t('loadError')}</Alert>
    );
  }
  return <Statement statement={statement.data} />;
}

function Statement({ statement }: { statement: IMeasurementStatement }) {
  const t = useTranslations('measurements');
  const tForm = useTranslations('form.errors');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const { user } = useSession();
  const standing = standingOf(user);
  const canManage = usePermission(Permission.MEASUREMENT_MANAGE, statement.worksiteId) && !standing.outside;
  const canSign = usePermission(Permission.MEASUREMENT_SIGN, statement.worksiteId) && standing.engineer;
  const change = useTransition(statement.id);
  const remove = useDeleteStatement(statement);
  const reset = useResetLine(statement.id);
  const [asking, setAsking] = useState<Asking>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [adjusting, setAdjusting] = useState<IMeasurementLine | null>(null);

  const draft = statement.status === MeasurementStatus.DRAFT;
  const submitted = statement.status === MeasurementStatus.SUBMITTED;
  const lines = statement.lines ?? [];
  // The proposals are the company's own figures: the API leaves them out for an outside party.
  const proposed = lines.some((line) => line.proposedQuantity !== undefined);
  const failed = change.error ?? remove.error ?? reset.error;
  const why = refusal(failed, (key) => tForm.has(key));
  const stale = failed instanceof ApiError && failed.fields?.[0]?.code === 'form.errors.stale';

  const confirm = () => {
    const done = { onSettled: () => setConfirming(null) };
    if (confirming === 'delete') {
      remove.mutate(undefined, { onSuccess: () => router.push('/measurements'), onSettled: done.onSettled });
    } else if (confirming) {
      change.mutate({ kind: confirming, version: statement.version }, done);
    }
  };

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold">{t('numbered', { number: statement.number })}</h2>
          <p className="text-sm text-fg-muted">
            {t('periodRange', { start: formatDate(statement.periodStart, locale), end: formatDate(statement.periodEnd, locale) })}
            {' · '}
            {t('drawnBy', { name: statement.createdByLabel })}
          </p>
        </div>
        <Badge tone={STATUS_TONE[statement.status]}>{t(`statuses.${statement.status}`)}</Badge>
      </header>

      {statement.returnReason && (
        <Alert tone="signal">
          <p className="font-medium">
            {statement.returnedByLabel
              ? t(statement.returnedByEngineer ? 'refusedBy' : 'takenBackBy', { name: statement.returnedByLabel })
              : t('returned')}
          </p>
          <p className="whitespace-pre-line">{statement.returnReason}</p>
        </Alert>
      )}
      {statement.status === MeasurementStatus.SIGNED && <Signature statement={statement} locale={locale} />}
      {failed && <Alert tone="danger">{stale ? t('stale') : why ? tForm(why) : t('saveError')}</Alert>}

      {lines.length === 0 ? (
        <EmptyState title={t('noLinesTitle')} description={t('noLinesDescription')} />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t('item')}</TH>
              <TH>{t('label')}</TH>
              <TH>{t('unit')}</TH>
              {proposed && <TH numeric>{t('proposed')}</TH>}
              <TH numeric>{t('quantity')}</TH>
              <TH>{t('note')}</TH>
              {draft && canManage && <TH />}
            </tr>
          </THead>
          <tbody>
            {lines.map((line) => (
              <TRow key={line.contractItemId}>
                <TD className="font-medium tabular-nums" dir="ltr">
                  {line.number}
                </TD>
                <TD className="min-w-48">{line.label}</TD>
                <TD>{line.unit}</TD>
                {proposed && (
                  <TD numeric className="whitespace-nowrap">
                    {line.proposedQuantity === undefined ? '—' : formatQuantity(line.proposedQuantity, locale)}
                  </TD>
                )}
                <TD numeric className="whitespace-nowrap font-medium">{formatQuantity(line.quantity, locale)}</TD>
                <TD className="min-w-40 whitespace-pre-line text-sm">{line.note ?? ''}</TD>
                {draft && canManage && (
                  <TD className="whitespace-nowrap text-end">
                    <Button variant="ghost" size="sm" aria-label={t('adjustItem', { number: line.number })} title={t('adjust')} onClick={() => setAdjusting(line)}>
                      <EditIcon className="size-4" aria-hidden />
                    </Button>
                    {line.note !== null && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={reset.isPending && reset.variables?.contractItemId === line.contractItemId}
                        onClick={() => reset.mutate({ contractItemId: line.contractItemId, version: statement.version })}
                      >
                        {t('reset')}
                      </Button>
                    )}
                  </TD>
                )}
              </TRow>
            ))}
          </tbody>
        </Table>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {draft && canManage && (
          <>
            <Button variant="secondary" className="text-danger" onClick={() => setConfirming('delete')}>
              {t('delete')}
            </Button>
            <Button variant="primary" onClick={() => setConfirming('submit')}>
              {t('submit')}
            </Button>
          </>
        )}
        {submitted && canManage && (
          <>
            <Button variant="secondary" onClick={() => setAsking('return')}>
              {t('takeBack')}
            </Button>
            {standing.administrator && (
              <Button variant="secondary" onClick={() => setAsking('offline-signature')}>
                {t('offlineSignature')}
              </Button>
            )}
          </>
        )}
        {submitted && canSign && (
          <>
            <Button variant="secondary" onClick={() => setAsking('refusal')}>
              {t('refuse')}
            </Button>
            <Button variant="primary" onClick={() => setConfirming('signature')}>
              {t('sign')}
            </Button>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title={confirming ? t(`confirm.${confirming}.title`, { number: statement.number }) : ''}
        description={confirming ? t(`confirm.${confirming}.description`) : ''}
        confirmLabel={confirming ? t(`confirm.${confirming}.action`) : ''}
        cancelLabel={t('cancel')}
        tone={confirming === 'delete' ? 'danger' : 'primary'}
        pending={change.isPending || remove.isPending}
        onConfirm={confirm}
        onCancel={() => setConfirming(null)}
      />
      {asking && (
        <ReasonDialog
          asking={asking}
          number={statement.number}
          pending={change.isPending}
          error={change.error}
          onClose={() => {
            change.reset();
            setAsking(null);
          }}
          onConfirm={(reason, signerName) =>
            change.mutate(
              asking === 'offline-signature'
                ? { kind: asking, version: statement.version, reason, signerName: signerName ?? '' }
                : { kind: asking, version: statement.version, reason },
              { onSuccess: () => setAsking(null) },
            )
          }
        />
      )}
      {adjusting && <AdjustDialog statement={statement} line={adjusting} onClose={() => setAdjusting(null)} />}
    </div>
  );
}

/** Who signed, and how: the engineer in Chantia, or on paper, recorded by an administrator. */
function Signature({ statement, locale }: { statement: IMeasurementStatement; locale: Locale }) {
  const t = useTranslations('measurements');
  const on = formatDate(statement.signedAt, locale);
  return statement.signatureMode === SignatureMode.OFFLINE ? (
    <Alert tone="success">
      <p className="font-medium">{t('signedOffline', { name: statement.signerName ?? '', date: on })}</p>
      {/* Who recorded it and why are the company's: an outside account (the client's engineer) is sent neither. */}
      {statement.recordedByLabel && <p>{t('recordedBy', { name: statement.recordedByLabel })}</p>}
      {statement.signatureReason && <p className="whitespace-pre-line">{statement.signatureReason}</p>}
    </Alert>
  ) : (
    <Alert tone="success">
      <p className="font-medium">{t('signedByEngineer', { name: statement.signerName ?? '', date: on })}</p>
    </Alert>
  );
}

/** A reason, always — and, for a signature given on paper, who gave it. */
function ReasonDialog({
  asking,
  number,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  asking: Exclude<Asking, null>;
  number: number;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: (reason: string, signerName?: string) => void;
}) {
  const t = useTranslations('measurements');
  const tForm = useTranslations('form.errors');
  const [reason, setReason] = useState('');
  const [signerName, setSignerName] = useState('');
  const offline = asking === 'offline-signature';
  const complete = reason.trim() !== '' && (!offline || signerName.trim() !== '');
  const why = refusal(error, (key) => tForm.has(key));

  return (
    <Dialog
      open
      size="md"
      title={t(`ask.${asking}.title`, { number })}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={pending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={pending} disabled={!complete} onClick={() => onConfirm(reason.trim(), offline ? signerName.trim() : undefined)}>
            {t(`ask.${asking}.action`)}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t(`ask.${asking}.description`)}</p>
        {Boolean(error) && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}
        {offline && (
          <Field label={t('signerName')} required maxLength={100} value={signerName} onChange={(event) => setSignerName(event.target.value)} />
        )}
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t('reason')}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            maxLength={MEASUREMENT_REASON_MAX}
            required
            className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
          />
        </label>
      </div>
    </Dialog>
  );
}

/** Another quantity for an item of a draft: one that parts from the proposal, or deducts, says why. */
function AdjustDialog({ statement, line, onClose }: { statement: IMeasurementStatement; line: IMeasurementLine; onClose: () => void }) {
  const t = useTranslations('measurements');
  const tForm = useTranslations('form.errors');
  const adjust = useAdjustLine(statement.id);
  const [amount, setAmount] = useState(String(line.quantity));
  const [note, setNote] = useState(line.note ?? '');
  const quantity = signedQuantity(amount);
  const needsNote = quantity !== null && (quantity < 0 || quantity !== line.proposedQuantity);
  const complete = quantity !== null && (!needsNote || note.trim() !== '');
  const why = refusal(adjust.error, (key) => tForm.has(key));

  return (
    <Dialog
      open
      size="md"
      title={t('adjustTitle', { number: line.number })}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={adjust.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={adjust.isPending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={adjust.isPending}
            disabled={!complete}
            onClick={() =>
              quantity !== null &&
              adjust.mutate(
                { contractItemId: line.contractItemId, data: { version: statement.version, quantity, note: note.trim() || null } },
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
        <p className="text-sm text-fg-muted">{line.label}</p>
        {adjust.isError && <Alert tone="danger">{why ? tForm(why) : t('saveError')}</Alert>}
        <Field
          label={t('quantityIn', { unit: line.unit })}
          hint={line.proposedQuantity === undefined ? undefined : t('proposedHint', { quantity: line.proposedQuantity })}
          required
          inputMode="decimal"
          dir="ltr"
          value={amount}
          error={amount.trim() && quantity === null ? t('invalidQuantity') : undefined}
          onChange={(event) => setAmount(event.target.value)}
        />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {needsNote ? t('noteRequired') : t('note')}
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            maxLength={MEASUREMENT_REASON_MAX}
            className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
          />
        </label>
      </div>
    </Dialog>
  );
}
