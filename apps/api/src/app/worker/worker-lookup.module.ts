import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { WORKER_LOOKUP } from '@shared/workers/worker-lookup.port';
import { PrismaWorkerLookup } from './infrastructure/lookup/worker-lookup';

/** Global, so identity asks through `WORKER_LOOKUP` without importing the worker module. */
@Global()
@Module({
  imports: [PrismaModule],
  providers: [{ provide: WORKER_LOOKUP, useClass: PrismaWorkerLookup }],
  exports: [WORKER_LOOKUP],
})
export class WorkerLookupModule {}
