import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { ATTENDANCE_HANDLERS } from './application/attendance.handlers';
import { ATTENDANCE_PORT } from './domain/ports/attendance.port';
import { AttendanceRepository } from './infrastructure/repositories/attendance.repository';
import { AttendanceController, WorkerAttendanceController } from './presentation/controllers/attendance.controller';

/** The daily roll call: who was on the worksite, how long, on which task. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [AttendanceController, WorkerAttendanceController],
  providers: [...ATTENDANCE_HANDLERS, { provide: ATTENDANCE_PORT, useClass: AttendanceRepository }],
})
export class AttendanceModule {}
