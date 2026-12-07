import type { Locale } from './locale.enums';
import { ControlResult } from './control.enums';

/** A control's result, as people read it. */
export const CONTROL_RESULT_LABELS: Record<ControlResult, Record<Locale, string>> = {
  [ControlResult.ACCEPTED]: { fr: 'Accepté', ar: 'مقبول' },
  [ControlResult.REFUSED]: { fr: 'Refusé', ar: 'مرفوض' },
};
