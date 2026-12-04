import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IAssistantConsent, IOrganization, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import {
  GetAssistantHistoryQuery,
  GetOrganizationQuery,
  SetAssistantCommand,
  UpdateOrganizationCommand,
} from '../../application/organization.handlers';
import { SetAssistantDto, UpdateOrganizationDto } from '../dto/organization.dto';

/**
 * The caller's own company — never another, whatever the request says: the id
 * comes from the token, not from the address.
 */
@ApiTags('Organization')
@ApiBearerAuth()
@Controller('organization')
export class OrganizationController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.ORGANIZATION_READ)
  @ApiOperation({ summary: 'The caller’s company, and whether its AI assistant is on' })
  find(@CurrentUser('organizationId') organizationId: string): Promise<IOrganization> {
    return this.queryBus.execute(new GetOrganizationQuery(organizationId));
  }

  @Patch()
  @RequirePermissions(Permission.ORGANIZATION_MANAGE)
  @ApiOperation({ summary: 'Change the company’s facts — not its currency' })
  update(
    @CurrentUser('organizationId') organizationId: string,
    @Body() dto: UpdateOrganizationDto,
  ): Promise<IOrganization> {
    return this.commandBus.execute(new UpdateOrganizationCommand(organizationId, dto));
  }

  @Put('assistant')
  @RequirePermissions(Permission.ORGANIZATION_MANAGE)
  @ApiOperation({ summary: 'Turn the AI assistant on or off — recorded with who and when' })
  setAssistant(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SetAssistantDto,
  ): Promise<IOrganization> {
    return this.commandBus.execute(new SetAssistantCommand(organizationId, userId, dto.enabled));
  }

  @Get('assistant/history')
  @RequirePermissions(Permission.ORGANIZATION_READ)
  @ApiOperation({ summary: 'Who turned the AI assistant on or off, and when — newest first' })
  history(@CurrentUser('organizationId') organizationId: string): Promise<IAssistantConsent[]> {
    return this.queryBus.execute(new GetAssistantHistoryQuery(organizationId));
  }
}
