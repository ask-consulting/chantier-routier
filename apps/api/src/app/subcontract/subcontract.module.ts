import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { SUBCONTRACT_HANDLERS } from './application/subcontract.handlers';
import { SUBCONTRACT_PORT } from './domain/subcontract.port';
import { SubcontractRepository } from './infrastructure/subcontract.repository';
import { SubcontractController } from './presentation/subcontract.controller';

/** Subcontracting (docs/35): contracts, statements, amendments — money under `budget:read`. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [SubcontractController],
  providers: [...SUBCONTRACT_HANDLERS, { provide: SUBCONTRACT_PORT, useClass: SubcontractRepository }],
})
export class SubcontractModule {}
