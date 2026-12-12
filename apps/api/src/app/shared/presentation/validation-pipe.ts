import { ValidationError as PropertyError, ValidationPipe } from '@nestjs/common';
import { ValidationError, ValidationException } from './exceptions/validation.exception';

/** The most errors one answer lists: a body of a thousand wrong lines does not make an answer of as many. */
export const MAX_FIELD_ERRORS = 50;

/**
 * A field refused, by its path: a line of a list by its index, as the
 * handlers name it — `lines.1.quantity`. Its code says the last name alone,
 * `form.errors.quantity.max`, whatever the line.
 */
function* refusals(errors: readonly PropertyError[], parent = '', list = ''): Generator<ValidationError> {
  for (const error of errors) {
    const field = `${parent}${error.property}`;
    // A line that is no line has its list's name in its code, never its index.
    const name = /^\d+$/.test(error.property) ? list : error.property;
    const [rule, message] = Object.entries(error.constraints ?? {})[0] ?? [];
    if (rule !== undefined || !error.children?.length) {
      yield { field, code: `form.errors.${name}.${rule ?? 'invalid'}`, message: message ?? 'Invalid value' };
    } else {
      yield* refusals(error.children, `${field}.`, name);
    }
  }
}

function first(errors: Iterable<ValidationError>, most: number): ValidationError[] {
  const taken: ValidationError[] = [];
  for (const error of errors) {
    taken.push(error);
    if (taken.length === most) {
      break;
    }
  }
  return taken;
}

/**
 * The body's rules as the API applies them: unknown fields refused, values
 * transformed, and a field refused named by its own name and its rule's code
 * (`form.errors.<field>.<rule>`). One pipe for `main.ts` and the HTTP tests,
 * so that a test reads a 400 as a client does.
 */
export function validationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors): ValidationException => new ValidationException(first(refusals(errors), MAX_FIELD_ERRORS)),
  });
}
