import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PLAN_PROPOSAL_HANDLERS } from './application/plan-proposal.handlers';
import { PLAN_PROPOSAL_PORT } from './domain/ports/plan-proposal.port';
import { PlanProposalRepository } from './infrastructure/repositories/plan-proposal.repository';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  AddWorksiteTaskHandler,
  DeleteWorksiteTaskHandler,
  DeleteWorksitePlanHandler,
  GetWorksitePlanHandler,
  InitializeWorksitePlanHandler,
  UpdateWorksiteTaskHandler,
} from './application/worksite-plan.handlers';
import {
  GetMyWorksiteHandler,
  GetMyWorksitesHandler,
  GetWorksiteMembersHandler,
  SetWorksiteMembersHandler,
  UpdateTaskProgressHandler,
} from './application/worksite-team.handlers';
import {
  AssignTaskWorkerHandler,
  AttachWorksiteWorkerHandler,
  ChangeTaskWorkerRateHandler,
  ChangeWorksiteWorkerRateHandler,
  DetachWorksiteWorkerHandler,
  GetTaskTeamHandler,
  LinkTaskEquipmentHandler,
  RemoveTaskWorkerHandler,
  UnlinkTaskEquipmentHandler,
} from './application/task-team.handlers';
import {
  GetTaskMaterialsHandler,
  PlanTaskMaterialHandler,
  RemoveTaskMaterialHandler,
  UpdateTaskMaterialHandler,
} from './application/task-materials.handlers';
import { TASK_MATERIALS_PORT } from './domain/ports/task-materials.port';
import { TaskMaterialsRepository } from './infrastructure/repositories/task-materials.repository';
import { TaskMaterialsController } from './presentation/controllers/task-materials.controller';
import { PLAN_SOURCE_PORT } from './domain/ports/plan-source.port';
import { TASK_TEAM_PORT } from './domain/ports/task-team.port';
import { WORKSITE_TEAM_PORT } from './domain/ports/worksite-team.port';
import { WORKSITE_PLAN_REPOSITORY_PORT } from './domain/ports/worksite-plan-repository.port';
import { PlanSourceRepository } from './infrastructure/repositories/plan-source.repository';
import { WorksitePlanRepository } from './infrastructure/repositories/worksite-plan.repository';
import { TaskTeamRepository } from './infrastructure/repositories/task-team.repository';
import { WorksiteTeamRepository } from './infrastructure/repositories/worksite-team.repository';
import { TaskTeamController } from './presentation/controllers/task-team.controller';
import {
  MyWorksitesController,
  WorksiteMembersController,
} from './presentation/controllers/my-worksites.controller';
import {
  WorksitePlanController,
  WorksiteTaskController,
} from './presentation/controllers/worksite-plan.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [
    WorksitePlanController,
    WorksiteTaskController,
    MyWorksitesController,
    WorksiteMembersController,
    TaskTeamController,
    TaskMaterialsController,
  ],
  providers: [
    GetWorksitePlanHandler,
    InitializeWorksitePlanHandler,
    DeleteWorksitePlanHandler,
    UpdateWorksiteTaskHandler,
    AddWorksiteTaskHandler,
    DeleteWorksiteTaskHandler,
    GetMyWorksitesHandler,
    GetMyWorksiteHandler,
    UpdateTaskProgressHandler,
    GetWorksiteMembersHandler,
    SetWorksiteMembersHandler,
    GetTaskTeamHandler,
    AssignTaskWorkerHandler,
    AttachWorksiteWorkerHandler,
    DetachWorksiteWorkerHandler,
    ChangeTaskWorkerRateHandler,
    ChangeWorksiteWorkerRateHandler,
    RemoveTaskWorkerHandler,
    LinkTaskEquipmentHandler,
    UnlinkTaskEquipmentHandler,
    GetTaskMaterialsHandler,
    PlanTaskMaterialHandler,
    UpdateTaskMaterialHandler,
    RemoveTaskMaterialHandler,
    { provide: TASK_MATERIALS_PORT, useClass: TaskMaterialsRepository },
    { provide: WORKSITE_TEAM_PORT, useClass: WorksiteTeamRepository },
    { provide: TASK_TEAM_PORT, useClass: TaskTeamRepository },
    { provide: WORKSITE_PLAN_REPOSITORY_PORT, useClass: WorksitePlanRepository },
    { provide: PLAN_SOURCE_PORT, useClass: PlanSourceRepository },
    ...PLAN_PROPOSAL_HANDLERS,
    { provide: PLAN_PROPOSAL_PORT, useClass: PlanProposalRepository },
  ],
})
export class PlanningModule {}
