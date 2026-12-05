import { ExternalRole, MeasurementStatus, UserKind, UserRole, type IUser } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { intlLocale, type Locale } from '@/shared/i18n/config';

/** A quantity in the reading language, to the thousandth the API keeps. */
export function formatQuantity(value: number, locale: Locale): string {
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(value);
}

/**
 * A quantity as typed in a statement: a comma or a point, three decimals at
 * most — and negative for a deduction. `null` when it is not one.
 */
export function signedQuantity(value: string): number | null {
  const trimmed = value.trim().replace(/^[−–]/, '-');
  if (!/^-?\d+([.,]\d{1,3})?$/.test(trimmed)) {
    return null;
  }
  return Number(trimmed.replace(',', '.'));
}

export const STATUS_TONE: Record<MeasurementStatus, 'neutral' | 'info' | 'success'> = {
  [MeasurementStatus.DRAFT]: 'neutral',
  [MeasurementStatus.SUBMITTED]: 'info',
  [MeasurementStatus.SIGNED]: 'success',
};

/**
 * Who the caller is, for a statement: the API decides, this only shows the
 * buttons it would accept. The engineer is an outside party in that role;
 * an offline signature is an administrator of the company's own.
 */
export function standingOf(user: IUser | null): { engineer: boolean; outside: boolean; administrator: boolean } {
  const outside = user?.kind === UserKind.EXTERNAL;
  return {
    outside,
    engineer: outside && user?.externalRole === ExternalRole.ENGINEER,
    administrator: !outside && user?.role === UserRole.ADMIN,
  };
}

/** Why the API refused, as a key under `form.errors.*` — `null` when this screen has no words for it. */
export function refusal(error: unknown, known: (key: string) => boolean): string | null {
  const code = error instanceof ApiError ? error.fields?.[0]?.code : undefined;
  const key = code?.startsWith('form.errors.') ? code.slice('form.errors.'.length) : null;
  return key !== null && known(key) ? key : null;
}
