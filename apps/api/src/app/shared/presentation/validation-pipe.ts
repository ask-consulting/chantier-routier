import { ValidationPipe } from '@nestjs/common';
import { ValidationException } from './exceptions/validation.exception';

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
    exceptionFactory: (errors): ValidationException =>
      new ValidationException(
        errors.map((err) => ({
          field: err.property,
          code: `form.errors.${err.property}.${Object.keys(err.constraints ?? {})[0] ?? 'invalid'}`,
          message: Object.values(err.constraints ?? {})[0] ?? 'Invalid value',
        })),
      ),
  });
}
