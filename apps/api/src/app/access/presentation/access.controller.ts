import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  grantedPermissions,
  IAccessGrant,
  IAccessProfile,
  IUserAccesses,
  Permission,
} from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, RequirePermissions } from '@shared/auth';
import { AccessService } from '../application/access.service';
import { SaveAccessProfileDto, SetUserAccessesDto } from './access.dto';
import { UuidPipe } from '@shared/validation/uuid';

@ApiTags('Access')
@ApiBearerAuth()
@Controller()
export class AccessController {
  constructor(private readonly access: AccessService) {}

  /**
   * The profiles of the company. Open to its staff: their names are what a
   * team is built with. Not to an outside party: how the company splits its
   * rights is its own business.
   */
  @Get('access-profiles')
  @ApiOperation({ summary: 'The access profiles of the organization, with how many hold each' })
  @ApiResponse({ status: 403, description: 'An outside party' })
  listProfiles(@CurrentUser('external') external: boolean): Promise<IAccessProfile[]> {
    staffOnly(external);
    return this.access.listProfiles();
  }

  @Get('access-profiles/:id')
  @ApiOperation({ summary: 'One access profile' })
  @ApiResponse({ status: 404, description: 'Unknown, or another tenant’s' })
  @ApiResponse({ status: 403, description: 'An outside party' })
  getProfile(
    @CurrentUser('external') external: boolean,
    @Param('id', UuidPipe) id: string,
  ): Promise<IAccessProfile> {
    staffOnly(external);
    return this.access.getProfile(id);
  }

  @Post('access-profiles')
  @RequirePermissions(Permission.USER_MANAGE)
  @ApiOperation({ summary: 'Create an access profile' })
  @ApiResponse({ status: 409, description: 'Another profile has that name' })
  @ApiResponse({ status: 403, description: 'A permission that changes the company, from a non-administrator' })
  createProfile(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') callerId: string,
    @Body() dto: SaveAccessProfileDto,
  ): Promise<IAccessProfile> {
    return this.access.createProfile(organizationId, dto, callerId);
  }

  @Patch('access-profiles/:id')
  @RequirePermissions(Permission.USER_MANAGE)
  @ApiOperation({ summary: 'Rename an access profile, or change its permissions — for everybody holding it' })
  @ApiResponse({ status: 403, description: 'The administrator profile is locked' })
  @ApiResponse({ status: 409, description: 'Another profile has that name' })
  @ApiResponse({ status: 403, description: 'A profile the caller holds, and the caller is no administrator' })
  updateProfile(
    @CurrentUser('id') callerId: string,
    @Param('id', UuidPipe) id: string,
    @Body() dto: SaveAccessProfileDto,
  ): Promise<IAccessProfile> {
    return this.access.updateProfile(id, dto, callerId);
  }

  @Delete('access-profiles/:id')
  @RequirePermissions(Permission.USER_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an access profile nobody holds' })
  @ApiResponse({ status: 403, description: 'The administrator profile is locked' })
  @ApiResponse({ status: 409, description: 'Somebody holds it' })
  async deleteProfile(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.access.deleteProfile(id);
  }

  @Get('user-accesses')
  @RequirePermissions(Permission.USER_READ)
  @ApiOperation({ summary: 'Everybody’s accesses: which profile, on which worksites' })
  listUserAccesses(): Promise<IUserAccesses[]> {
    return this.access.listUserAccesses();
  }

  @Put('users/:userId/accesses')
  @RequirePermissions(Permission.USER_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Set what one person may do, and where: the list replaces theirs' })
  @ApiResponse({ status: 403, description: 'One’s own accesses' })
  @ApiResponse({ status: 409, description: 'It would leave no administrator' })
  async setUserAccesses(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('userId', UuidPipe) userId: string,
    @Body() dto: SetUserAccessesDto,
  ): Promise<void> {
    await this.access.setUserAccesses(caller, userId, dto.accesses);
  }

  /** What the caller may do and where: the interface hides what would answer 403. */
  @Get('me/access')
  @ApiOperation({ summary: 'The caller’s permissions, and the worksites each holds on' })
  mine(@CurrentUser('grant') grant: IAccessGrant): IAccessGrant & { permissions: Permission[] } {
    return { ...grant, permissions: grantedPermissions(grant) };
  }
}

function staffOnly(external: boolean): void {
  if (external) {
    throw new ForbiddenException('The company’s profiles are not shown to an outside party');
  }
}
