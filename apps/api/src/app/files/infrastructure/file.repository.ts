import { Inject, Injectable } from '@nestjs/common';
import { IStoredFile } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { FileRepositoryPort, StoredFileRecord } from '../domain/file.ports';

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
}
