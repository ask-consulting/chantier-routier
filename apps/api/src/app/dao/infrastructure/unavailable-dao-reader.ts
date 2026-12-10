import { Injectable } from '@nestjs/common';
import { DAO_IMPORT_FAILURES } from '@chantia/shared';
import type { DaoReader, DaoReading } from '../domain/dao-reader.port';

/** No AI on this server, no key yet (docs/29): a PDF is not read, and the screen says so. */
@Injectable()
export class UnavailableDaoReader implements DaoReader {
  async read(): Promise<DaoReading> {
    return { failure: DAO_IMPORT_FAILURES.aiDisabled };
  }
}
