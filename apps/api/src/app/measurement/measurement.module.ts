import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  AdjustMeasurementLineHandler,
  CreateMeasurementStatementHandler,
  DeleteMeasurementStatementHandler,
  GetMeasurementStatementHandler,
  GetMeasurementStatementsHandler,
  RecordOfflineSignatureHandler,
  ResetMeasurementLineHandler,
  ReturnMeasurementStatementHandler,
  SignMeasurementStatementHandler,
  SubmitMeasurementStatementHandler,
} from './application/measurement.handlers';
import { MEASUREMENT_PORT } from './domain/measurement.port';
import { MeasurementRepository } from './infrastructure/measurement.repository';
import { MeasurementController } from './presentation/measurement.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [MeasurementController],
  providers: [
    GetMeasurementStatementsHandler,
    GetMeasurementStatementHandler,
    CreateMeasurementStatementHandler,
    AdjustMeasurementLineHandler,
    ResetMeasurementLineHandler,
    DeleteMeasurementStatementHandler,
    SubmitMeasurementStatementHandler,
    ReturnMeasurementStatementHandler,
    SignMeasurementStatementHandler,
    RecordOfflineSignatureHandler,
    { provide: MEASUREMENT_PORT, useClass: MeasurementRepository },
  ],
})
export class MeasurementModule {}
