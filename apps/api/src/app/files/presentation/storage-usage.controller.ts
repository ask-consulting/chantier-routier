import { Controller, Get, Header } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type IStorageUsage, Permission } from '@chantia/shared';
import { RequirePermissions } from '@shared/auth';
import { GetStorageUsageQuery } from '../application/storage-usage.handler';

@ApiTags('Organization')
@ApiBearerAuth()
@Controller('organization/storage')
export class StorageUsageController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @RequirePermissions(Permission.ORGANIZATION_MANAGE)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What the company’s files take of its space, in bytes, and whether it runs low' })
  find(): Promise<IStorageUsage> {
    return this.queryBus.execute(new GetStorageUsageQuery());
  }
}
