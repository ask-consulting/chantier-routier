import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DAO_IMPORT_ERRORS } from '@chantia/shared';

/** Uploads under way in the process, every company together: each holds a PDF of up to 22 MiB in memory. */
export const DAO_UPLOADS_AT_ONCE = 2;

/**
 * The longest an upload may last, 60 MiB at about 4 Mbit/s (provisional):
 * past it, its connection is cut. Fastify sets no time of its own, so a body
 * sent drop by drop would hold the company's place for as long as it lives.
 */
export const DAO_UPLOAD_MAX_MS = 120_000;

/**
 * One upload at a time per company (its quota never counted twice), two in the
 * process. Another is told to come back, 429, its body unread. In memory, as
 * the import's gate.
 */
@Injectable()
export class DaoUploadGate {
  private readonly uploading = new Set<string>();

  constructor(private readonly maxMs: number = DAO_UPLOAD_MAX_MS) {}

  /**
   * `stop` cuts the upload's connection once past its time: its files then
   * fail, and what was kept goes. The place is given back then, even should
   * the work never end.
   */
  async alone<T>(organizationId: string, work: () => Promise<T>, stop: () => void): Promise<T> {
    if (this.uploading.has(organizationId) || this.uploading.size >= DAO_UPLOADS_AT_ONCE) {
      const message = 'A tender file is being sent: try again in a moment';
      throw new HttpException(
        { message, errors: [{ field: 'files', code: DAO_IMPORT_ERRORS.busy, message }], error: 'Too Many Requests', statusCode: HttpStatus.TOO_MANY_REQUESTS },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.uploading.add(organizationId);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        stop();
        reject(new Error('The upload took longer than it may'));
      }, this.maxMs);
    });
    try {
      return await Promise.race([work(), late]);
    } finally {
      clearTimeout(timer);
      this.uploading.delete(organizationId);
    }
  }
}
