import { ForbiddenException } from '@nestjs/common';
import { WriteGuard } from './write-guard';
import { PUBLIC_KEY, ROLES_KEY, SELF_SERVICE_KEY } from './auth.guard';
import { PERMISSIONS_KEY } from './permissions';

/**
 * H-1: governed impersonation tokens are read-only. The support-session
 * context endpoint advertises `read_only: true`; before this guard change an
 * impersonation token could perform any @SelfService() write its target
 * could. These specs pin the block on the write surface (WriteGuard runs
 * after JwtAuthGuard, which has already validated the session and set
 * req.user from the token payload).
 */
describe('WriteGuard — impersonation write-block (H-1)', () => {
  const reflectorWith = (declared: { roles?: unknown[]; selfService?: boolean; isPublic?: boolean; permissions?: unknown[] }) =>
    ({
      getAllAndOverride: (key: string) => {
        if (key === ROLES_KEY) return declared.roles;
        if (key === SELF_SERVICE_KEY) return declared.selfService;
        if (key === PUBLIC_KEY) return declared.isPublic;
        if (key === PERMISSIONS_KEY) return declared.permissions;
        return undefined;
      },
    }) as any;

  const ctx = (req: Record<string, unknown>) =>
    ({
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => function handler() {},
      getClass: () => class Ctrl {},
    }) as any;

  const impersonationReq = (method: string, path: string) => ({
    method,
    path,
    url: path,
    user: { id: 'target-1', role: 'patient', scope: 'impersonation', impersonation_session_id: 'imp_1' },
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'rejects %s with an impersonation token on a @SelfService route',
    (method) => {
      const guard = new WriteGuard(reflectorWith({ selfService: true }));
      expect(() => guard.canActivate(ctx(impersonationReq(method, '/api/v1/orders')))).toThrow(ForbiddenException);
      expect(() => guard.canActivate(ctx(impersonationReq(method, '/api/v1/orders')))).toThrow('impersonation_read_only');
    },
  );

  it('rejects an impersonation write even on a @Public route', () => {
    const guard = new WriteGuard(reflectorWith({ isPublic: true }));
    expect(() => guard.canActivate(ctx(impersonationReq('POST', '/api/v1/public/feedback')))).toThrow('impersonation_read_only');
  });

  it('rejects an impersonation write on an undeclared route with the read-only error (block precedes the declaration check)', () => {
    const guard = new WriteGuard(reflectorWith({}));
    expect(() => guard.canActivate(ctx(impersonationReq('POST', '/api/v1/orders')))).toThrow('impersonation_read_only');
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])('allows %s with an impersonation token', (method) => {
    const guard = new WriteGuard(reflectorWith({}));
    expect(guard.canActivate(ctx(impersonationReq(method, '/api/v1/orders')))).toBe(true);
  });

  it('exempts the impersonation session-revoke route from the block', () => {
    const guard = new WriteGuard(reflectorWith({ roles: ['admin'] }));
    const req = impersonationReq('POST', '/api/v1/admin/impersonation/imp_1/revoke');
    expect(guard.canActivate(ctx(req))).toBe(true);
  });

  it('does not exempt other admin writes for impersonation tokens', () => {
    const guard = new WriteGuard(reflectorWith({ roles: ['admin'] }));
    expect(() => guard.canActivate(ctx(impersonationReq('POST', '/api/v1/admin/impersonation/start')))).toThrow('impersonation_read_only');
  });

  it('leaves ordinary tokens untouched: declared write passes, undeclared write still 403s', () => {
    const user = { id: 'u1', role: 'patient' };
    const declared = new WriteGuard(reflectorWith({ selfService: true }));
    expect(declared.canActivate(ctx({ method: 'POST', path: '/api/v1/orders', url: '/api/v1/orders', user }))).toBe(true);
    const undeclared = new WriteGuard(reflectorWith({}));
    expect(() => undeclared.canActivate(ctx({ method: 'POST', path: '/api/v1/orders', url: '/api/v1/orders', user }))).toThrow('role_declaration_missing');
  });
});
