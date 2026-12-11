import { type PayrollProblem } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** 400: a pay on the file refused as `workerPayProblem` says (docs/21), the same rule as the screen's. */
export class WorkerPayException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(problem: PayrollProblem) {
    super(`Pay refused: ${problem.code}`, [{ field: problem.field, code: problem.code, message: problem.code, ...(problem.params ? { params: problem.params } : {}) }]);
  }
}
