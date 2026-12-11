'use client';

import { useTranslations } from 'next-intl';
import type { IAttendanceEntry, IDayAbsence } from '@chantia/shared';
import { cn } from '@/shared/lib/cn';
import { ABSENCE_KINDS, absencePayload, keptAbsence, partsFor, sameAbsence, tapRemovesAbsence, withKind, withPart } from '../model/absence';

/**
 * Why a worker is absent, under their row (docs/21, step B): the kind, then
 * the part — a whole day or half. Absent with no kind is an absence « to
 * qualify », counted and never held back. Present, only half a day of leave
 * may be set: « present in the morning, on leave in the afternoon », the
 * web's case. A kind, never an amount.
 */
export function AbsenceChoice({
  entry,
  disabled,
  onChoose,
}: {
  entry: IAttendanceEntry;
  disabled: boolean;
  /** The absence to send; `null` takes the reason off. */
  onChoose: (absence: IDayAbsence | null) => void;
}) {
  const t = useTranslations('team.absence');
  const kept = keptAbsence(entry);
  const parts = partsFor(entry);
  if (parts.length === 0) {
    return null;
  }
  const present = entry.present === true;
  // A leave replaced needs the version read: without it, that choice is closed rather than silent.
  const closed = (absence: IDayAbsence | null) => disabled || absencePayload(entry, absence) === null;
  // The one already kept sends nothing.
  const choose = (absence: IDayAbsence | null) => {
    if (!sameAbsence(absence, kept)) {
      onChoose(absence);
    }
  };

  return (
    <div className="flex flex-col gap-1.5 ps-14">
      <div role="group" aria-label={t(present ? 'halfOf' : 'of', { name: entry.workerName })} className="flex flex-wrap gap-1.5">
        {ABSENCE_KINDS.map((kind) => (
          <Chip key={kind} on={kept?.kind === kind} disabled={closed(withKind(entry, kind))} onClick={() => choose(withKind(entry, kind))}>
            {t(`kind.${kind}`)}
          </Chip>
        ))}
        <Chip on={kept === null} disabled={closed(null)} onClick={() => choose(null)}>
          {t(present ? 'none' : 'toQualify')}
        </Chip>
      </div>
      {!present && kept !== null && (
        <div role="group" aria-label={t('partOf', { name: entry.workerName })} className="flex flex-wrap gap-1.5">
          {parts.map((part) => (
            <Chip key={part} on={kept.part === part} disabled={disabled} onClick={() => choose(withPart(entry, part))}>
              {t(`part.${part}`)}
            </Chip>
          ))}
        </div>
      )}
      {/* The API's rule, said before the tap: « Present » takes a whole day off, keeps half a day. */}
      {tapRemovesAbsence(entry, true) && <p className="text-xs text-fg-muted">{t('tapRemoves')}</p>}
    </div>
  );
}

function Chip({ on, disabled, onClick, children }: { on: boolean; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-8 rounded-full px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed',
        on ? 'bg-primary text-fg-on-accent' : 'bg-surface-muted text-fg-muted enabled:hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}
