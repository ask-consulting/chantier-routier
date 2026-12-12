import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HSE_ERRORS, isoDay, type SafetyTalkTopic } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { HseRequestIdTakenException, SafetyTalkRefusedException } from '../domain/hse.exceptions';
import type { NewSafetyTalk, SafetyTalkKeys, SafetyTalkPort, SafetyTalkRow } from '../domain/safety-talk.port';
import { holdOnWorksite, holdPhotos } from './hse-locks';

const WITH_PARTICIPANTS = { participants: { select: { workerId: true, worker: { select: { name: true } } } } } as const satisfies Prisma.SafetyTalkInclude;
type Stored = Prisma.SafetyTalkGetPayload<{ include: typeof WITH_PARTICIPANTS }>;

const toRow = (row: Stored): SafetyTalkRow => ({
  id: row.id,
  worksiteId: row.worksiteId,
  heldOn: isoDay(row.heldOn),
  topicCode: row.topicCode as SafetyTalkTopic | null,
  topicText: row.topicText,
  notes: row.notes,
  ledById: row.ledById,
  photoFileId: row.photoFileId,
  createdAt: row.createdAt,
  participants: row.participants.map((one) => ({ workerId: one.workerId, name: one.worker.name })).sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId)),
});

const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

@Injectable()
export class SafetyTalkRepository implements SafetyTalkPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async byRequestId(requestId: string): Promise<SafetyTalkRow | null> {
    const row = await this.prisma.safetyTalk.findFirst({ where: { requestId }, include: WITH_PARTICIPANTS });
    return row ? toRow(row) : null;
  }

  async page(worksiteId: string, { ledById, before, take }: { ledById?: string; before: SafetyTalkKeys | null; take: number }): Promise<SafetyTalkRow[]> {
    const day = before ? asDate(before.heldOn) : null;
    const rows = await this.prisma.safetyTalk.findMany({
      where: {
        worksiteId,
        ...(ledById === undefined ? {} : { ledById }),
        ...(before && day ? { OR: [{ heldOn: { lt: day } }, { heldOn: day, createdAt: { lt: before.createdAt } }, { heldOn: day, createdAt: before.createdAt, id: { lt: before.id } }] } : {}),
      },
      orderBy: [{ heldOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take,
      include: WITH_PARTICIPANTS,
    });
    return rows.map(toRow);
  }

  async sheetOf(worksiteId: string, talkId: string): Promise<string | null> {
    return (await this.prisma.safetyTalk.findFirst({ where: { id: talkId, worksiteId }, select: { photoFileId: true } }))?.photoFileId ?? null;
  }

  async create({ participants, heldOn, ...talk }: NewSafetyTalk): Promise<SafetyTalkRow> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!(await holdOnWorksite(tx, talk.organizationId, talk.worksiteId, participants))) {
          throw new SafetyTalkRefusedException([{ field: 'participants', code: HSE_ERRORS.participantNotOnWorksite }]);
        }
        if (talk.photoFileId !== null && !(await holdPhotos(tx, talk.organizationId, talk.worksiteId, talk.ledById, [talk.photoFileId]))) {
          throw new SafetyTalkRefusedException([{ field: 'photoId', code: HSE_ERRORS.invalid }]);
        }
        const created = await tx.safetyTalk.create({
          data: { ...talk, heldOn: asDate(heldOn), participants: { create: participants.map((workerId) => ({ workerId })) } },
          include: WITH_PARTICIPANTS,
        });
        // Told in the feed with it: the topic's code, `other` for a free text — never the text, the notes nor who attended.
        await ActivityLog.record(tx, talk.organizationId, {
          worksiteId: talk.worksiteId,
          kind: 'safety_talk.held',
          occurredAt: created.createdAt,
          actorId: talk.ledById,
          task: null,
          subject: { id: created.id, label: null },
          params: { topic: talk.topicCode ?? 'other' },
        });
        return toRow(created);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HseRequestIdTakenException();
      }
      throw error;
    }
  }
}
