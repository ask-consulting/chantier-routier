import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';
import appConfig from '@config/app.config';
import authConfig from '@config/auth.config';
import multiTenantConfig from '@config/multi-tenant.config';
import throttlingConfig from '@config/throttling.config';
import demoConfig from '@config/demo.config';
import storageConfig from '@config/storage.config';
import { IdentityModule } from '@identity/identity.module';
import { AccessControlModule } from '@shared/auth';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { ResendModule } from '@shared/resend';
import { TenantContextMiddleware, TenantModule } from '@shared/tenant';
import { ThrottlingModule } from '@shared/throttling';
import { AccessRequestModule } from './access-request/access-request.module';
import { AccessModule } from './access/access.module';
import { FilesModule } from './files/files.module';
import { AttendanceModule } from './attendance/attendance.module';
import { PlanLibraryModule } from './plan-library/plan-library.module';
import { PlanningModule } from './planning/planning.module';
import { DemoModule } from './demo/demo.module';
import { ClientModule } from './client/client.module';
import { SupplierModule } from './supplier/supplier.module';
import { PurchaseModule } from './purchase/purchase.module';
import { CostReportModule } from './cost-report/cost-report.module';
import { ExpenseModule } from './expense/expense.module';
import { JournalModule } from './journal/journal.module';
import { ControlChecksModule } from './control-checks/control-checks.module';
import { HseModule } from './hse/hse.module';
import { SubcontractModule } from './subcontract/subcontract.module';
import { ProgressModule } from './progress/progress.module';
import { ContractModule } from './contract/contract.module';
import { DaoModule } from './dao/dao.module';
import { MeasurementModule } from './measurement/measurement.module';
import { EquipmentModule } from './equipment/equipment.module';
import { MaterialModule } from './material/material.module';
import { HealthModule } from './health/health.module';
import { NotificationModule } from './notification/notification.module';
import { PayrollModule } from './payroll/payroll.module';
import { ConsumptionModule } from './consumption/consumption.module';
import { ReimbursementModule } from './reimbursement/reimbursement.module';
import { ActivityModule } from './activity/activity.module';
import { WorkerModule } from './worker/worker.module';
import { WorkerLookupModule } from './worker/worker-lookup.module';
import { WorksiteModule } from './worksite/worksite.module';

const ENV = process.env.NODE_ENV;

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: !ENV ? '.env' : `.env.${ENV}`,
      load: [appConfig, authConfig, multiTenantConfig, throttlingConfig, demoConfig, storageConfig],
    }),
    // The daily purge (#149): cron jobs, run in every instance — each is idempotent.
    ScheduleModule.forRoot(),
    // Must precede PrismaModule: the tenant-filtered client is built from it.
    TenantModule,
    PrismaModule,
    // Guards every route by default; a route opts out with `@Public()`.
    AccessControlModule,
    // After the guards: a creation that arrives twice for one sending runs once.
    ResendModule,
    // Profiles and accesses: what the guard above checks each caller against.
    AccessModule,
    // Registers ThrottlerGuard globally as a *provider*, not as a global guard:
    // only the authentication routes ask for it. See ThrottlingModule.
    ThrottlingModule,
    HealthModule,
    // Before IdentityModule: identity calls the send use case directly.
    NotificationModule,
    IdentityModule,
    WorkerModule,
    PayrollModule,
    ReimbursementModule,
    ActivityModule,
    ConsumptionModule,
    WorkerLookupModule,
    ClientModule,
    SupplierModule,
    PurchaseModule,
    ExpenseModule,
    CostReportModule,
    JournalModule,
    ControlChecksModule,
    HseModule,
    SubcontractModule,
    ProgressModule,
    ContractModule,
    DaoModule,
    MeasurementModule,
    EquipmentModule,
    MaterialModule,
    WorksiteModule,
    AccessRequestModule,
    PlanLibraryModule,
    PlanningModule,
    AttendanceModule,
    FilesModule,
    DemoModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Middleware rather than an interceptor: it runs before the guards, so the
    // tenant store already exists when JwtAuthGuard fills it in.
    consumer.apply(TenantContextMiddleware).forRoutes('*');
  }
}
