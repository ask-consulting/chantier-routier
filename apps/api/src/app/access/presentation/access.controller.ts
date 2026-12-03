import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  grantedPermissions,
  IAccessGrant,
  IAccessProfile,
  Permission,
} from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { AccessService } from '../application/access.service';

@ApiTags('Access')
@ApiBearerAuth()
@Controller()
export class AccessController {
  constructor(private readonly access: AccessService) {}

  /** The profiles of the company — to choose one for a member of a worksite's team. */
  @Get('access-profiles')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: 'The access profiles of the organization' })
  listProfiles(): Promise<IAccessProfile[]> {
    return this.access.listProfiles();
  }

  /** What the caller may do and where: the interface hides what would answer 403. */
  @Get('me/access')
  @ApiOperation({ summary: 'The caller’s permissions, and the worksites each holds on' })
  mine(@CurrentUser('grant') grant: IAccessGrant): IAccessGrant & { permissions: Permission[] } {
    return { ...grant, permissions: grantedPermissions(grant) };
  }
}
