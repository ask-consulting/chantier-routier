import { SetMetadata } from '@nestjs/common';
import { Permission } from '@chantia/shared';
import type { WorksiteResource } from './access-grants.port';

export const PERMISSIONS_KEY = 'auth:permissions';

/**
 * Declares the capabilities a route needs. All of them are required.
 *
 *   @RequirePermissions(Permission.WORKSITE_MANAGE)
 *
 * Prefer this over `@Roles(...)`: it states *what the route does* rather than
 * who is currently allowed to do it, so re-balancing the roles is a one-line
 * change in `ROLE_PERMISSIONS`.
 */
export const RequirePermissions = (...permissions: Permission[]): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const WORKSITE_PARAM_KEY = 'auth:worksite-param';

/**
 * The route parameter holding the worksite the route is about. The guard then
 * checks the permissions on *that* worksite, not anywhere. A parameter named
 * `worksiteId` is found without this; it is for routes that call it `id`.
 */
export const WorksiteParam = (name: string): MethodDecorator & ClassDecorator =>
  SetMetadata(WORKSITE_PARAM_KEY, name);

export const WORKSITE_OF_KEY = 'auth:worksite-of';

/**
 * The route names a resource of one worksite by its own id — `/task-workers/:id`.
 * The guard finds that worksite, then checks the permissions on it, as if the
 * route had named the worksite itself.
 */
export const WorksiteOf = (resource: WorksiteResource, param = 'id'): MethodDecorator & ClassDecorator =>
  SetMetadata(WORKSITE_OF_KEY, { resource, param });
