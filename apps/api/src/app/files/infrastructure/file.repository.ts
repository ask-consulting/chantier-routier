import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IStoredFile } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { ClaimedFileKind, FileRepositoryPort, SpaceUsed, StoredFileRecord } from '../domain/file.ports';

/** What claiming means, per kind: the row that points at the file. */
const UNCLAIMED: Record<ClaimedFileKind, Prisma.StoredFileWhereInput> = {
  expense_receipt: { expense: { is: null } },
  // No note's photo row points at it — the NO ACTION key would refuse the delete otherwise.
  journal_photo: { journalPhoto: { is: null } },
  control_photo: { controlPhoto: { is: null } },
  // A safety report's photo, or a safety talk's signed sheet.
  hse_photo: { hsePhoto: { is: null }, talkSheet: { is: null } },
};

type Row = {
  id: string;
  worksiteId: string;
  kind: string;
  storageKey: string;
  contentType: string;
  size: number;
  originalName: string;
  createdAt: Date;
};

const toRecord = (row: Row): StoredFileRecord => ({
  id: row.id,
  worksiteId: row.worksiteId,
  kind: row.kind,
  storageKey: row.storageKey,
  contentType: row.contentType,
  size: row.size,
  originalName: row.originalName,
  createdAt: row.createdAt.toISOString(),
});

@Injectable()
export class FileRepository implements FileRepositoryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async create(
    record: Omit<StoredFileRecord, 'createdAt'> & { organizationId: string; uploadedById: string },
  ): Promise<StoredFileRecord> {
    return toRecord(await this.prisma.storedFile.create({ data: record }));
  }

  async findById(id: string): Promise<StoredFileRecord | null> {
    const row = await this.prisma.storedFile.findFirst({ where: { id, worksite: { deletedAt: null } } });
    return row ? toRecord(row) : null;
  }

  async worksiteIsLive(worksiteId: string): Promise<boolean> {
    return (await this.prisma.worksite.count({ where: { id: worksiteId, deletedAt: null } })) > 0;
  }

  async usedBytes(): Promise<number> {
    return (await this.prisma.storedFile.aggregate({ _sum: { size: true } }))._sum.size ?? 0;
  }

  async spaceUsed(): Promise<SpaceUsed> {
    // The drafts first: one validated meanwhile moves to the files, and is counted twice rather than not at all.
    const drafts = await this.prisma.daoImportFile.aggregate({ where: { daoImport: { validatedAt: null } }, _sum: { size: true } });
    return { drafts: drafts._sum.size ?? 0, files: await this.usedBytes() };
  }

  async findForWorksite(fileId: string, worksiteId: string, kind: string, uploadedById?: string): Promise<IStoredFile | null> {
    const row = await this.prisma.storedFile.findFirst({
      where: { id: fileId, worksiteId, kind, worksite: { deletedAt: null }, ...(uploadedById === undefined ? {} : { uploadedById }) },
    });
    if (!row) {
      return null;
    }
    const { storageKey: _key, ...file } = toRecord(row);
    return file;
  }

  async findUnclaimed(kind: ClaimedFileKind, before: Date, limit: number): Promise<{ id: string; storageKey: string }[]> {
    return this.prisma.storedFile.findMany({
      where: { kind, createdAt: { lt: before }, ...UNCLAIMED[kind] },
      select: { id: true, storageKey: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  async deleteIfUnclaimed(id: string, kind: ClaimedFileKind): Promise<boolean> {
    // One statement, the claim checked in it: an expense written meanwhile
    // keeps its receipt — the foreign key holds the row while it is checked.
    const { count } = await this.prisma.storedFile.deleteMany({ where: { id, kind, ...UNCLAIMED[kind] } });
    return count === 1;
  }
}
