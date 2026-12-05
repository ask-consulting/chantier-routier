import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { grantAllows, grantAllowsEvery, Permission } from '@chantia/shared';
import {
  ACCESS_GRANTS,
  AccessGrants,
  WORKSITE_LOCATOR,
  WorksiteLocator,
  WorksiteResource,
} from './access-grants.port';
import { AUTH_USER_KEY, RequestWithUser } from './authenticated-user';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY, WORKSITE_PARAM_KEY } from './require-permissions.decorator';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The parameter a route names its worksite by, when it does not say otherwise. */
const DEFAULT_WORKSITE_PARAM = 'worksiteId';

/**
 * Loads what the caller may do, then checks the permissions a route asks for.
 *
 * Permissions come from the caller's accesses — profiles on scopes of
 * worksites — read on every request (cached by the access module), not from
 * the token: a profile changed by the administrator applies at once.
 *
 * **On a route about one worksite** — named in it, or found from a task, a
 * worker or a machine of it (`@WorksiteOf`) — the permissions must hold *on it*. A
 * worksite outside every access the caller holds does not exist for them —
 * `404`, as a row of another tenant; one they see but may not act on is a
 * `403`. Elsewhere, a permission held on any access is enough: clients or
 * workers belong to no worksite.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ACCESS_GRANTS) private readonly grants: AccessGrants,
    @Inject(WORKSITE_LOCATOR) private readonly locator: WorksiteLocator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, targets);
    const request = context
      .switchToHttp()
      .getRequest<RequestWithUser & { params?: Record<string, string> }>();
    const user = request[AUTH_USER_KEY];

    if (!user) {
      if (required?.length) {
        // Only reachable if a route carries @RequirePermissions() with @Public().
        throw new UnauthorizedException('Authentication required');
      }
      return true;
    }

    // Loaded for every route, asked for or not: handlers read it to narrow
    // what they return — the worksites listed, the money shown.
    user.grant = await this.grants.grantFor(user.id);
    if (!required?.length) {
      return true;
    }

    const target = await this.worksiteOf(targets, request.params ?? {});
    const worksiteId = target?.worksiteId;

    // Out of the caller's reach: the very answer an unknown id gets — naming
    // what was asked for, with the id given, never the worksite behind it.
    if (target && !grantAllows(user.grant, Permission.WORKSITE_READ, target.worksiteId)) {
      throw notFound(target.resource, target.id);
    }
    if (!grantAllowsEvery(user.grant, required, worksiteId)) {
      throw new ForbiddenException(`Missing permission: ${required.join(', ')}`);
    }
    return true;
  }

  /** The worksite the route is about: named in it, found from a resource of it, or none. */
  private async worksiteOf(
    targets: Parameters<Reflector['getAllAndOverride']>[1],
    params: Record<string, string>,
  ): Promise<{ resource: WorksiteResource; id: string; worksiteId: string } | undefined> {
    const of = this.reflector.getAllAndOverride<{ resource: WorksiteResource; param: string }>(
      WORKSITE_OF_KEY,
      targets,
    );
    if (of) {
      return this.locate(of.resource, params[of.param]);
    }
    const param =
      this.reflector.getAllAndOverride<string>(WORKSITE_PARAM_KEY, targets) ?? DEFAULT_WORKSITE_PARAM;
    const named = params[param];
    // Named in the route: it must still be one of the caller's company's, and
    // live. An access on every worksite covers any id — the id itself has to
    // be checked, or a route would act on a worksite that is not theirs.
    return named === undefined ? undefined : this.locate('worksite', named);
  }

  /** The worksite of a resource, looked up within the caller's company — or 404. */
  private async locate(
    resource: WorksiteResource,
    id: string | undefined,
  ): Promise<{ resource: WorksiteResource; id: string; worksiteId: string }> {
    if (!id || !UUID.test(id)) {
      throw new BadRequestException(`Invalid ${resource} id`);
    }
    const worksiteId = await this.locator.worksiteOf(resource, id);
    if (!worksiteId) {
      // Unknown, deleted, or another tenant's: the same 404 the handler would give.
      throw notFound(resource, id);
    }
    return { resource, id, worksiteId };
  }
}

/**
 * The one 404 of this guard, worded as the handlers word theirs
 * (`ResourceNotFoundException`): « Worksite with id … not found ». The same
 * whether the resource does not exist or is out of reach.
 */
function notFound(resource: WorksiteResource, id: string): NotFoundException {
  return new NotFoundException(`${resource.charAt(0).toUpperCase()}${resource.slice(1)} with id ${id} not found`);
}
