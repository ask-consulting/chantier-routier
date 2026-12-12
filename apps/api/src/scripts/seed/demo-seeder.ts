/**
 * Writes the demo organization: what `seed-demo.ts` runs by hand, and what the
 * API runs on its own when `DEMO_ENABLED` is set (see `app/demo`). Every row has
 * a fixed id, and `refreshDemo` deletes the organization before writing it
 * again, so a visitor's changes last until the next refresh.
 */
import { randomBytes } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  BASE_PROFILES,
  PRESET_PROFILES,
  baseProfileFor,
  HOURS_PER_DAY,
  Locale,
  PayMode,
  PlanNodeLevel,
  proposeSchedule,
  RateChangeScope,
  toMinorUnits,
  UserRole,
} from '@chantia/shared';
import { checkPasswordPolicy } from '@chantia/shared/security';
import { ScryptPasswordHasher } from '../../identity/infrastructure/security/scrypt-password-hasher';
import {
  DEMO_ORGANIZATION_ID,
  DEMO_ORGANIZATION_NAME,
  buildDemoData,
  demoAhead,
  demoMeasure,
  demoProgress,
  isDemoMeasured,
  seedId,
  shift,
  type DemoData,
} from './demo-data';

function date(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function money(value: number | null | undefined): bigint | null {
  return value === null || value === undefined ? null : BigInt(toMinorUnits(value, 'TND'));
}

/**
 * Deletes the demo organization and everything in it — including what somebody
 * added by hand while testing. Business tables hold the tenant as a soft
 * reference (no foreign key to `identity`), so they are emptied first; the
 * organization's delete then cascades to its accounts.
 */
export async function reset(prisma: PrismaClient): Promise<void> {
  const inDemo = { organizationId: DEMO_ORGANIZATION_ID };
  await prisma.$transaction([
    // Opens, for this transaction and this company alone, the delete of what
    // the database otherwise keeps frozen: a statement signed, a month of pay
    // closed while testing.
    prisma.$executeRaw`SELECT set_config('chantia.purge_org', ${DEMO_ORGANIZATION_ID}, true)`,
    // First: the rate history points at the workers with no cascade — it must
    // outlive an assignment — so it would block their delete below.
    prisma.workerRateChange.deleteMany({ where: inDemo }),
    // Accesses refer to profiles with no cascade; their worksites go with them.
    prisma.userAccess.deleteMany({ where: inDemo }),
    prisma.accessProfile.deleteMany({ where: inDemo }),
    // A month of pay closed while testing restricts the delete of its workers
    // and tasks; frozen, it goes only under the purge's door above.
    prisma.payrollMonthRegularization.deleteMany({ where: inDemo }),
    // A line's validation holds its worker, and is frozen the same way.
    prisma.payrollLineValidation.deleteMany({ where: inDemo }),
    prisma.payrollSettings.deleteMany({ where: inDemo }),
    // Never deleted either, but here: before the workers its pay ones name.
    prisma.expenseReimbursement.deleteMany({ where: inDemo }),
    prisma.payrollMonthLumpSum.deleteMany({ where: inDemo }),
    prisma.payrollMonthLine.deleteMany({ where: inDemo }),
    prisma.payrollMonth.deleteMany({ where: inDemo }),
    prisma.equipmentAssignment.deleteMany({ where: inDemo }),
    // An expense that pays a machine holds it.
    prisma.expense.deleteMany({ where: { ...inDemo, equipmentId: { not: null } } }),
    prisma.equipment.deleteMany({ where: inDemo }),
    // The contract schedule restricts the delete of its tasks and worksites:
    // the links first, then the items.
    // The statements restrict the delete of their worksite and items; their
    // lines go with them.
    prisma.measurementStatement.deleteMany({ where: inDemo }),
    // What the tasks used of the materials holds them: one statement, a correction and its line together.
    prisma.materialConsumption.deleteMany({ where: inDemo }),
    prisma.quantityEntry.deleteMany({ where: inDemo }),
    prisma.taskContractItem.deleteMany({ where: inDemo }),
    prisma.contractItem.deleteMany({ where: inDemo }),
    // Their chapters restrict the delete of the worksite: an import's, or a tender file's validated.
    prisma.contractSection.deleteMany({ where: inDemo }),
    // The market sheet restricts it too; its sources go with it.
    prisma.worksiteContract.deleteMany({ where: inDemo }),
    // The notes, and with them their photos, before the worksite: a photo
    // holds its file, and the worksite's cascade reaches the files first — the
    // journal's tables are younger. One statement: a correction and the note
    // it cites go together.
    prisma.journalEntry.deleteMany({ where: inDemo }),
    // A tender file validated holds its worksite (restrict): its draft first, its files' rows with it.
    prisma.daoImport.deleteMany({ where: inDemo }),
    // The feed tells of the worksites: gone before them (its trigger lets only this purge delete).
    prisma.activityEvent.deleteMany({ where: inDemo }),
    // Subcontracting, in the order of its restricting keys (docs/35 §6): the
    // payments linked, the statements and amendments (frozen, gone only under
    // this purge), then the contracts — their lines go with them.
    prisma.expense.deleteMany({ where: { ...inDemo, subcontractId: { not: null } } }),
    prisma.subcontractStatement.deleteMany({ where: inDemo }),
    prisma.subcontractAmendment.deleteMany({ where: inDemo }),
    prisma.subcontract.deleteMany({ where: inDemo }),
    // A safety report holds its worksite, its plan line and its victims (restrict), never deleted but here; its victims go with it.
    prisma.hseEvent.deleteMany({ where: inDemo }),
    // A safety talk holds its worksite, its participants and its sheet's file the same way; they go with it.
    prisma.safetyTalk.deleteMany({ where: inDemo }),
    // Cascades to their timesheets, journal days, files, task assignments and crews.
    prisma.worksite.deleteMany({ where: inDemo }),
    // Cascades to their contacts.
    prisma.client.deleteMany({ where: inDemo }),
    prisma.worker.deleteMany({ where: inDemo }),
    prisma.organization.deleteMany({ where: { id: DEMO_ORGANIZATION_ID } }),
  ]);
}

/**
 * A password the policy accepts — the same one the sign-up form enforces — so
 * the accounts can sign in through the real login.
 */
export function demoPassword(forbiddenTerms: string[]): string {
  const given = process.env.SEED_DEMO_PASSWORD;
  if (given) {
    const broken = checkPasswordPolicy(given, { forbiddenTerms });
    if (broken.length > 0) {
      throw new Error(`SEED_DEMO_PASSWORD breaks the password policy: ${broken.join(', ')}`);
    }
    return given;
  }
  for (;;) {
    const candidate = `Chantier-${randomBytes(6).toString('base64url')}-7`;
    if (checkPasswordPolicy(candidate, { forbiddenTerms }).length === 0) {
      return candidate;
    }
  }
}

export async function seedAccounts(
  prisma: PrismaClient,
  data: DemoData,
  password: string,
): Promise<void> {
  const passwordHash = await new ScryptPasswordHasher().hash(password);
  await prisma.organization.upsert({
    where: { id: DEMO_ORGANIZATION_ID },
    create: { id: DEMO_ORGANIZATION_ID, name: DEMO_ORGANIZATION_NAME, currency: 'TND' },
    update: { name: DEMO_ORGANIZATION_NAME, currency: 'TND' },
  });
  for (const account of data.accounts) {
    // The person, then their account in the demonstration company: the
    // person keeps the account's id, as for every account made before people.
    const person = {
      email: account.email.toLowerCase(),
      passwordHash,
      firstName: account.firstName,
      lastName: account.lastName,
      locale: Locale.FRENCH,
    };
    await prisma.person.upsert({
      where: { id: account.id },
      create: { id: account.id, ...person },
      update: person,
    });
    const row = {
      organizationId: DEMO_ORGANIZATION_ID,
      personId: account.id,
      role: account.role,
      active: true,
      workerId: account.workerId,
      // Every demonstration account is in use already.
      joinedAt: new Date(),
    };
    await prisma.user.upsert({
      where: { id: account.id },
      create: { id: account.id, ...row },
      update: row,
    });
  }
  await seedAccesses(prisma, data);
}

/**
 * The base profiles, and each account's: its role's, on every worksite for the
 * administrator and the project lead, on the worksites it is put on otherwise
 * (`seedPlans` adds them). Written straight to the tables, as the accounts are.
 */
async function seedAccesses(prisma: PrismaClient, data: DemoData): Promise<void> {
  await prisma.accessProfile.createMany({
    data: BASE_PROFILES.map((profile) => ({
      organizationId: DEMO_ORGANIZATION_ID,
      name: profile.name,
      description: profile.description,
      permissions: [...profile.permissions],
      isAdmin: profile.key === UserRole.ADMIN,
      baseKey: profile.key,
    })),
    skipDuplicates: true,
  });
  await prisma.accessProfile.createMany({
    data: PRESET_PROFILES.map((profile) => ({
      organizationId: DEMO_ORGANIZATION_ID,
      name: profile.name,
      description: profile.description,
      permissions: [...profile.permissions],
      presetKey: profile.key,
    })),
    skipDuplicates: true,
  });
  const profiles = await prisma.accessProfile.findMany({ where: { organizationId: DEMO_ORGANIZATION_ID } });
  for (const account of data.accounts) {
    const base = baseProfileFor(account.role);
    const profile = base && profiles.find((candidate) => candidate.baseKey === base.key);
    if (!base || !profile) {
      continue;
    }
    await prisma.userAccess.upsert({
      where: {
        userId_profileId_allWorksites: {
          userId: account.id,
          profileId: profile.id,
          allWorksites: base.allWorksites,
        },
      },
      create: {
        organizationId: DEMO_ORGANIZATION_ID,
        userId: account.id,
        profileId: profile.id,
        allWorksites: base.allWorksites,
      },
      update: {},
    });
  }
}

export async function seed(
  prisma: PrismaClient,
  organizationId: string,
  data: DemoData,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const client of data.clients) {
      const row = {
        organizationId,
        type: client.type,
        firstName: client.firstName,
        lastName: client.lastName,
        legalName: client.legalName,
        displayName: client.displayName,
        billingLine1: client.billingLine1,
        billingPostalCode: client.billingPostalCode,
        billingCity: client.billingCity,
        billingCountry: 'TN',
        deletedAt: null,
      };
      await tx.client.upsert({
        where: { id: client.id },
        create: { id: client.id, ...row },
        update: row,
      });
      await tx.clientContact.deleteMany({ where: { clientId: client.id } });
      await tx.clientContact.createMany({
        data: client.contacts.map((contact) => ({ ...contact, clientId: client.id })),
      });
    }

    for (const worksite of data.worksites) {
      const row = {
        organizationId,
        code: worksite.code,
        name: worksite.name,
        clientId: worksite.clientId,
        address: worksite.address,
        plannedStartDate: date(worksite.plannedStartDate),
        plannedEndDate: date(worksite.plannedEndDate),
        status: worksite.status,
        totalBudget: money(worksite.totalBudget),
        deletedAt: null,
      };
      await tx.worksite.upsert({
        where: { id: worksite.id },
        create: { id: worksite.id, ...row },
        update: row,
      });
    }

    for (const worker of data.workers) {
      const row = {
        organizationId,
        name: worker.name,
        qualification: worker.qualification,
        hourlyRate: money(worker.hourlyRate)!,
        active: worker.active,
        deletedAt: null,
      };
      await tx.worker.upsert({
        where: { id: worker.id },
        create: { id: worker.id, ...row },
        update: row,
      });
    }

    const catalogTypes = await tx.equipmentType.findMany({ select: { id: true, code: true } });
    const typeIdOf = (code: string): string => {
      const type = catalogTypes.find((candidate) => candidate.code === code);
      if (!type) {
        throw new Error(`Unknown equipment type in the demo data: ${code}`);
      }
      return type.id;
    };

    for (const machine of data.equipment) {
      const { pricing } = machine;
      const row = {
        organizationId,
        typeId: typeIdOf(machine.typeCode),
        designation: machine.designation,
        fleetNumber: machine.fleetNumber,
        brand: machine.brand,
        model: machine.model,
        registrationNumber: machine.registrationNumber,
        manufactureYear: machine.manufactureYear,
        status: machine.status,
        supplier: machine.supplier,
        acquisitionMethod: pricing.acquisitionMethod,
        acquisitionDate: date(pricing.acquisitionDate),
        purchasePrice: money(pricing.purchasePrice),
        residualValue: money(pricing.residualValue),
        usefulLifeMonths: pricing.usefulLifeMonths ?? null,
        monthlyPayment: money(pricing.monthlyPayment),
        buyoutValue: money(pricing.buyoutValue),
        dailyRate: money(pricing.dailyRate),
        contractEndDate: pricing.contractEndDate ? date(pricing.contractEndDate) : null,
        disposalDate: null,
        deletedAt: null,
      };
      await tx.equipment.upsert({
        where: { id: machine.id },
        create: { id: machine.id, ...row },
        update: row,
      });
    }

    for (const assignment of data.assignments) {
      const row = {
        organizationId,
        equipmentId: assignment.equipmentId,
        worksiteId: assignment.worksiteId,
        startDate: date(assignment.startDate),
        endDate: date(assignment.endDate),
        pricing: assignment.pricing as unknown as Prisma.InputJsonObject,
        // Already in millimes: computed from the pricing, which is.
        cost: BigInt(assignment.cost),
        notes: assignment.notes,
      };
      await tx.equipmentAssignment.upsert({
        where: { id: assignment.id },
        create: { id: assignment.id, ...row },
        update: row,
      });
    }
  });
}

interface PlanLine {
  code: string;
  label: string;
  isControl: boolean;
  startPercent: number | null;
  durationPercent: number | null;
  children: PlanLine[];
}

const LEVELS = [PlanNodeLevel.PHASE, PlanNodeLevel.TASK, PlanNodeLevel.SUBTASK];

/** A reference plan of the library as a tree, its labels in French. */
async function referencePlan(prisma: PrismaClient, code: string): Promise<PlanLine[]> {
  const template = await prisma.planTemplate.findUnique({
    where: { code },
    include: {
      nodes: {
        orderBy: { sortOrder: 'asc' },
        include: { translations: { where: { locale: 'fr' }, select: { label: true } } },
      },
    },
  });
  if (!template) {
    throw new Error(`Reference plan « ${code} » not found: apply the migrations first.`);
  }
  const lines = new Map<string | null, typeof template.nodes>();
  for (const node of template.nodes) {
    lines.set(node.parentId, [...(lines.get(node.parentId) ?? []), node]);
  }
  const childrenOf = (parent: string | null): PlanLine[] =>
    (lines.get(parent) ?? []).map((node) => ({
      code: node.code,
      label: node.translations[0]?.label ?? node.code,
      isControl: node.isControl,
      startPercent: node.startPercent,
      durationPercent: node.durationPercent,
      children: childrenOf(node.id),
    }));
  return childrenOf(null);
}

/**
 * Each planned worksite gets its planning, as « Créer le planning » would make
 * it, its progress as of today, and its team. Replaced whole on every run.
 */
/** A box is done or not (docs/27): the demonstration's pace rounds it down. */
const boxProgress = (progress: number, box: boolean): number => (box ? (progress >= 100 ? 100 : 0) : progress);

export async function seedPlans(
  prisma: PrismaClient,
  organizationId: string,
  data: DemoData,
  today: string,
): Promise<void> {
  const scopedAccesses = await prisma.userAccess.findMany({
    where: { organizationId, allWorksites: false },
    select: { id: true, userId: true },
  });
  for (const plan of data.plans) {
    const worksite = data.worksites.find((candidate) => candidate.id === plan.worksiteId)!;
    const tree = await referencePlan(prisma, plan.templateCode);
    const dates = proposeSchedule(tree, worksite.plannedStartDate, worksite.plannedEndDate);
    const rows: Prisma.WorksiteTaskCreateManyInput[] = [];
    // The lowest lines measured against the bill of quantities: their progress is the quantities'.
    const measured: { taskId: string; label: string; plannedStart: string; plannedEnd: string }[] = [];
    // The other lowest lines are boxes (docs/27): done or not, never between.
    const marked: { taskId: string; on: string }[] = [];
    let lowest = 0;
    const visit = (lines: PlanLine[], parentId: string | null, depth: number): void => {
      lines.forEach((line, index) => {
        const id = seedId(organizationId, `task:${worksite.code}:${line.code}`);
        const planned = dates.get(line);
        const leaf = line.children.length === 0 && !line.isControl && planned !== undefined;
        const at = leaf ? lowest++ : -1;
        if (leaf && isDemoMeasured(at)) {
          measured.push({ taskId: id, label: line.label, plannedStart: planned.plannedStart, plannedEnd: planned.plannedEnd });
        }
        rows.push({
          id,
          organizationId,
          worksiteId: worksite.id,
          parentId,
          level: LEVELS[depth] ?? PlanNodeLevel.SUBTASK,
          label: line.label,
          sortOrder: index + 1,
          isControl: line.isControl,
          sourceCode: line.code,
          plannedStart: planned ? date(planned.plannedStart) : null,
          plannedEnd: planned ? date(planned.plannedEnd) : null,
          progress: boxProgress(
            planned ? demoAhead(demoProgress(planned.plannedStart, planned.plannedEnd, today, plan.pace), at, plan.pace) : 0,
            leaf && !isDemoMeasured(at),
          ),
        });
        if (leaf && !isDemoMeasured(at) && rows.at(-1)!.progress === 100) {
          marked.push({ taskId: id, on: planned.plannedEnd < today ? planned.plannedEnd : today });
        }
        visit(line.children, id, depth + 1);
      });
    };
    visit(tree, null, 0);

    // « To control »: the first unfinished check falls due tomorrow.
    if (plan.pace === 'control') {
      const check = rows.find(
        (row) => row.isControl && (row.progress ?? 0) < 100 && row.plannedStart,
      );
      if (check) {
        check.plannedStart = date(shift(today, 1));
        check.plannedEnd = date(shift(today, 1));
        check.progress = 0;
      }
    }

    // The bill of quantities: an item per measured line, linked to it, measured
    // on several days — up to the progress the line shows today.
    const items: Prisma.ContractItemCreateManyInput[] = [];
    const shares: Prisma.TaskContractItemCreateManyInput[] = [];
    const entries: Prisma.QuantityEntryCreateManyInput[] = [];
    const enteredById = plan.memberIds[0]!;
    measured.forEach((line, index) => {
      const progress = rows.find((row) => row.id === line.taskId)!.progress ?? 0;
      const measure = demoMeasure(line.label, line.plannedStart, line.plannedEnd, today, progress);
      const itemId = seedId(organizationId, `contract-item:${line.taskId}`);
      const shareId = seedId(organizationId, `task-contract-item:${line.taskId}`);
      items.push({
        id: itemId,
        organizationId,
        worksiteId: worksite.id,
        number: `${Math.floor(index / 10) + 1}.${String((index % 10) + 1).padStart(2, '0')}`,
        label: line.label,
        unit: measure.unit,
        unitPrice: BigInt(measure.unitPrice),
        contractQuantity: measure.planned,
        position: index + 1,
      });
      shares.push({ id: shareId, organizationId, taskId: line.taskId, contractItemId: itemId, plannedQuantity: measure.planned });
      measure.entries.forEach((entry, at) =>
        entries.push({
          id: seedId(organizationId, `quantity:${line.taskId}:${at}`),
          organizationId,
          worksiteId: worksite.id,
          taskContractItemId: shareId,
          doneOn: date(entry.day),
          quantity: entry.quantity,
          enteredById,
        }),
      );
    });

    // Marked done by the worksite's first member, on its last planned day.
    // Always an account: never a mark by no one, which the clients would say « taken over ».
    const marker = data.accounts.find((account) => account.id === plan.memberIds[0]);
    if (!marker) {
      throw new Error(`The demo worksite ${worksite.code} has no account first among its members`);
    }
    const completions: Prisma.TaskCompletionCreateManyInput[] = marked.map((box) => ({
      id: seedId(organizationId, `completion:${box.taskId}`),
      organizationId,
      worksiteId: worksite.id,
      taskId: box.taskId,
      kind: 'done',
      at: new Date(`${box.on}T15:00:00.000Z`),
      byId: marker.id,
      byLabel: `${marker.firstName} ${marker.lastName}`,
    }));

    await prisma.$transaction([
      // Restricted by the contract's links to the tasks: they go first.
      prisma.measurementStatement.deleteMany({ where: { worksiteId: worksite.id } }),
      prisma.quantityEntry.deleteMany({ where: { worksiteId: worksite.id } }),
      prisma.taskContractItem.deleteMany({ where: { task: { worksiteId: worksite.id } } }),
      prisma.contractItem.deleteMany({ where: { worksiteId: worksite.id } }),
      prisma.worksiteTask.deleteMany({ where: { worksiteId: worksite.id } }),
      prisma.worksiteTask.createMany({ data: rows }),
      prisma.taskCompletion.createMany({ data: completions }),
      prisma.contractItem.createMany({ data: items }),
      prisma.taskContractItem.createMany({ data: shares }),
      prisma.quantityEntry.createMany({ data: entries }),
      prisma.userAccessWorksite.deleteMany({ where: { worksiteId: worksite.id } }),
      // The team: the members' accesses limited to a list of worksites take this
      // one. A member holding them all is already on it.
      prisma.userAccessWorksite.createMany({
        data: scopedAccesses
          .filter((access) => plan.memberIds.includes(access.userId))
          .map((access) => ({ organizationId, accessId: access.id, worksiteId: worksite.id })),
      }),
    ]);
  }
}

/** The working days before `today`, latest first — Sundays skipped. */
function workingDaysBefore(today: string, count: number): string[] {
  const days: string[] = [];
  for (let back = 1; days.length < count; back += 1) {
    const day = shift(today, -back);
    if (date(day).getUTCDay() !== 0) {
      days.push(day);
    }
  }
  return days;
}

/**
 * Who works on the planned worksites, so the roll call has somebody to call
 * and the labour cost something to count.
 *
 * On each worksite: two workers on the subtasks under way today, a third
 * attached to the worksite itself (on no task). Crews are taken in turn from
 * the active workers, so the first two worksites share nobody — those are
 * the ones whose last working days are recorded and validated by the foreman.
 * Every rate starts its history, a month back for the assignments.
 */
export async function seedCrews(
  prisma: PrismaClient,
  organizationId: string,
  data: DemoData,
  today: string,
): Promise<void> {
  const active = data.workers.filter((worker) => worker.active);
  const foremanId = data.accounts.find((account) => account.role === UserRole.FOREMAN)?.id ?? null;
  const dayRate = (hourlyRate: number) => money(hourlyRate * HOURS_PER_DAY)!;
  const since = shift(today, -30);
  const history: Prisma.WorkerRateChangeCreateManyInput[] = data.workers.map((worker) => ({
    organizationId,
    workerId: worker.id,
    scope: RateChangeScope.WORKER,
    payMode: PayMode.HOUR,
    rate: money(worker.hourlyRate)!,
    effectiveFrom: date(shift(today, -90)),
  }));
  const taskWorkers: Prisma.TaskWorkerCreateManyInput[] = [];
  const crews: Prisma.WorksiteWorkerCreateManyInput[] = [];
  const timesheets: Prisma.TimesheetCreateManyInput[] = [];

  for (const [index, plan] of data.plans.entries()) {
    const under = { worksiteId: plan.worksiteId, level: PlanNodeLevel.SUBTASK };
    const covering = await prisma.worksiteTask.findMany({
      where: { ...under, plannedStart: { lte: date(today) }, plannedEnd: { gte: date(today) } },
      orderBy: { sortOrder: 'asc' },
      take: 2,
    });
    // Nothing planned today: the latest lines already started.
    const tasks =
      covering.length > 0
        ? covering
        : await prisma.worksiteTask.findMany({
            where: { ...under, plannedStart: { lte: date(today) } },
            orderBy: { plannedStart: 'desc' },
            take: 2,
          });
    const crew = [0, 1, 2].map((offset) => active[(index * 3 + offset) % active.length]!);

    crew.forEach((worker, position) => {
      const task = position < 2 ? tasks[position % Math.max(1, tasks.length)] : undefined;
      const rate = dayRate(worker.hourlyRate);
      const assignmentId = seedId(organizationId, `crew:${plan.worksiteId}:${worker.id}`);
      if (task) {
        taskWorkers.push({ id: assignmentId, organizationId, worksiteTaskId: task.id, workerId: worker.id, payMode: PayMode.DAY, rate });
      } else {
        crews.push({ id: assignmentId, organizationId, worksiteId: plan.worksiteId, workerId: worker.id, payMode: PayMode.DAY, rate });
      }
      history.push({
        organizationId,
        workerId: worker.id,
        scope: task ? RateChangeScope.TASK : RateChangeScope.WORKSITE,
        worksiteId: plan.worksiteId,
        taskId: task?.id ?? null,
        assignmentId,
        payMode: PayMode.DAY,
        rate,
        effectiveFrom: date(since),
      });
      if (index < 2) {
        workingDaysBefore(today, 3).forEach((day, back) => {
          // One absence, so the roll call does not read as a formality.
          const present = !(position === 2 && back === 1);
          timesheets.push({
            organizationId,
            worksiteId: plan.worksiteId,
            workerId: worker.id,
            taskId: present ? (task?.id ?? null) : null,
            date: date(day),
            present,
            hoursWorked: present ? HOURS_PER_DAY : 0,
            payMode: present ? PayMode.DAY : null,
            rate: present ? rate : null,
            validatedAt: date(day),
            validatedById: foremanId,
          });
        });
      }
    });
  }

  await prisma.$transaction([
    prisma.taskWorker.createMany({ data: taskWorkers }),
    prisma.worksiteWorker.createMany({ data: crews }),
    prisma.workerRateChange.createMany({ data: history }),
    prisma.timesheet.createMany({ data: timesheets }),
  ]);
}

/** Deletes the demo organization and writes it again, its dates around `today`. */
export async function refreshDemo(
  prisma: PrismaClient,
  today: string,
): Promise<{ data: DemoData; password: string }> {
  const data = buildDemoData(DEMO_ORGANIZATION_ID, today);
  const password = demoPassword(
    data.accounts.flatMap((a) => [a.email, a.firstName, a.lastName]).concat(DEMO_ORGANIZATION_NAME),
  );
  await reset(prisma);
  // The accounts first: the business rows hang off the organization, and the
  // foreman's account points at a worker created just after — a soft
  // reference, so the order does not break anything.
  await seedAccounts(prisma, data, password);
  await seed(prisma, DEMO_ORGANIZATION_ID, data);
  await seedPlans(prisma, DEMO_ORGANIZATION_ID, data, today);
  await seedCrews(prisma, DEMO_ORGANIZATION_ID, data, today);
  return { data, password };
}
