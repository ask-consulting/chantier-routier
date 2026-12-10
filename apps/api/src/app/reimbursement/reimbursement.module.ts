import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { REIMBURSEMENT_HANDLERS } from './application/reimbursement.handlers';
import { REIMBURSEMENT_PORT } from './domain/reimbursement.port';
import { ReimbursementRepository } from './infrastructure/reimbursement.repository';
import { MyReimbursementsController } from './presentation/my-reimbursements.controller';
import { ReimbursementController } from './presentation/reimbursement.controller';

/** What the company owes those who paid from their own pocket (docs/21, step E). */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ReimbursementController, MyReimbursementsController],
  providers: [...REIMBURSEMENT_HANDLERS, { provide: REIMBURSEMENT_PORT, useClass: ReimbursementRepository }],
})
export class ReimbursementModule {}
