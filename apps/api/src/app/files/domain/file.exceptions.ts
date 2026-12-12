import { STORAGE_QUOTA_EXCEEDED } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

export class UnsupportedFileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Accepted: a photo (JPEG, PNG, WebP), a PDF, or a spreadsheet (XLSX, CSV)';
    super(message, [{ field: 'file', code: 'form.errors.unsupportedFile', message }]);
  }
}

/** The iPhone's photo format: the phone converts to JPEG before sending. */
export class HeicNotSupportedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'HEIC photos are not accepted: convert to JPEG before sending';
    super(message, [{ field: 'file', code: 'form.errors.heicNotSupported', message }]);
  }
}

export class FileTooLargeException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(maxBytes: number) {
    const message = `A file may weigh ${Math.round(maxBytes / 1024 / 1024)} MB at most`;
    super(message, [{ field: 'file', code: 'form.errors.fileTooLarge', message }]);
  }
}

/** A company's storage is full: what is there must be cleaned before more is sent. */
export class StorageQuotaExceededException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'The company has used all of its file storage';
    super(message, [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message }]);
  }
}

/** No storage on this server: production before its bucket is set up. */
export class StorageUnavailableException extends DomainException {
  readonly kind: DomainErrorKind = 'unavailable';

  constructor() {
    super('File storage is not configured on this server');
  }
}

export class InvalidFileKindException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Say what the file is for: one of the known kinds';
    super(message, [{ field: 'kind', code: 'form.errors.invalidFileKind', message }]);
  }
}

/** The worksite is visible, the kind of file is not the caller's to send there. */
export class FileKindForbiddenException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    super('Sending this kind of file needs another permission on this worksite');
  }
}

export class MissingFileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'No file was sent';
    super(message, [{ field: 'file', code: 'form.errors.missingFile', message }]);
  }
}
