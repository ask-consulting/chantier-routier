import { ICreateSubcontract } from '@chantia/shared';
import { digestOf } from '@shared/digest/request-digest';

/**
 * What was asked for under a key (docs/35 §5): all the person entered, as it is
 * kept — the label trimmed, the lines in no order. Compared with a resend, never
 * with the contract, which an amendment may have changed since.
 */
export function contractDigest(worksiteId: string, asked: ICreateSubcontract): string {
  return digestOf({
    worksiteId,
    supplierId: asked.supplierId,
    label: asked.label.trim(),
    amount: asked.amount,
    retentionRateBp: asked.retentionRateBp,
    taskIds: [...asked.taskIds].sort(),
  });
}
