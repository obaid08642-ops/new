import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../common/auth.guard';
import { PROVIDER_ROLES, UserRole } from '../../common/enums';
import { MedicinesController } from './medicines.controller';

// Q59 regression pin (security audit, 2026-12-04): MedicinesController carries a class-level
// @Roles(ADMIN), and JwtAuthGuard resolves roles with getAllAndOverride([handler, class]) — a handler
// without its own @Roles inherits ADMIN. The two reporter routes shipped without one, so every
// non-admin reporter received 403 'Insufficient role' over HTTP while the service-level spec passed
// (it bypasses the guard chain). This spec pins the RESOLVED roles metadata for those routes,
// resolved exactly as the guard resolves it (handler metadata wins over class metadata), and pins
// the admin needs-info route staying ADMIN-only. A suggestion's reporter is any registered account
// (the suggest routes are public and record reporter_role from the token); the service enforces
// ownership by reporter id, so the route set is PATIENT + ADMIN + every provider role — never GUEST.
const VERB: Record<number, string> = {
  [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE',
};

function resolved(handlerName: string): { route: string; roles: string[] } {
  const fn = (MedicinesController.prototype as unknown as Record<string, unknown>)[handlerName] as Function;
  const classPath = String(Reflect.getMetadata(PATH_METADATA, MedicinesController));
  const methodPath = String(Reflect.getMetadata(PATH_METADATA, fn));
  const method = Reflect.getMetadata(METHOD_METADATA, fn) as number;
  const handlerRoles = Reflect.getMetadata(ROLES_KEY, fn) as unknown[] | undefined;
  const classRoles = Reflect.getMetadata(ROLES_KEY, MedicinesController) as unknown[] | undefined;
  const roles = (handlerRoles !== undefined ? handlerRoles : classRoles) ?? [];
  return { route: `${VERB[method]} /${classPath}/${methodPath}`, roles: roles.map(String) };
}

const REPORTER_ROLES = [UserRole.PATIENT, UserRole.ADMIN, ...PROVIDER_ROLES].map(String);

describe('Q59 reporter routes — resolved @Roles metadata (guard semantics)', () => {
  it('GET /medicines/my-change-requests resolves to the reporter role set, not class ADMIN alone', () => {
    const { route, roles } = resolved('myChangeRequests');
    expect(route).toBe('GET /medicines/my-change-requests');
    expect(new Set(roles)).toEqual(new Set(REPORTER_ROLES));
    expect(roles).toContain(UserRole.PATIENT);
    expect(roles).not.toContain(UserRole.GUEST);
  });

  it('POST /medicines/change-requests/:requestId/respond resolves to the reporter role set', () => {
    const { route, roles } = resolved('respondChange');
    expect(route).toBe('POST /medicines/change-requests/:requestId/respond');
    expect(new Set(roles)).toEqual(new Set(REPORTER_ROLES));
    expect(roles).toContain(UserRole.PATIENT);
    expect(roles).not.toContain(UserRole.GUEST);
  });

  it('POST /medicines/admin/change-requests/:requestId/needs-info stays ADMIN-only', () => {
    const { route, roles } = resolved('needsInfoChange');
    expect(route).toBe('POST /medicines/admin/change-requests/:requestId/needs-info');
    expect(roles).toEqual([UserRole.ADMIN]);
  });
});
