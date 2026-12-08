import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DAO_IMPORT_ERRORS } from '@chantia/shared';

/** Uploads under way in the process, every company together: each holds a PDF of up to 22 MiB in memory. */
export const DAO_UPLOADS_AT_ONCE = 2;

/**
 * One upload at a time per company (its quota never counted twice), two in the
 * process. Another is told to come back, 429, its body unread. In memory, as
 * the import's gate.
 */
@Injectable()
export class DaoUploadGate {
  private readonly uploading = new Set<string>();

  async alone<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    if (this.uploading.has(organizationId) || this.uploading.size >= DAO_UPLOADS_AT_ONCE) {
      const message = 'A tender file is being sent: try again in a moment';
      throw new HttpException(
        { message, errors: [{ field: 'files', code: DAO_IMPORT_ERRORS.busy, message }], error: 'Too Many Requests', statusCode: HttpStatus.TOO_MANY_REQUESTS },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.uploading.add(organizationId);
    try {
      return await work();
    } finally {
      this.uploading.delete(organizationId);
    }
  }
}
