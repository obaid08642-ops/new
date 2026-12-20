import { JwtAuthGuard } from './auth.guard';
import { Permission } from './permissions';
import { UserRole } from './enums';
import { runWithMarketContext } from '../modules/markets/market-context';

// SEC-3 role matrix + market binding, exercised through the real guard:
// a plain built-in admin (grants []) cannot pass a permissioned admin read,
// a custom-role holder can, the owner/super_admin can; an authenticated
// account cannot write into a market that is not its own.
describe('SEC-3 guard: admin permission matrix and market binding', () => {
  const OLD = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = 'unit-test-secret-min-32-chars-0123456789abcdef'; });
  afterAll(() => { if (OLD === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = OLD; });

  function harness(opts: { userRecord?: any; customRoles?: any[]; payload: any; roles?: any; permissions?: any }) {
    const jwt: any = { verifyAsync: jest.fn().mockResolvedValue(opts.payload) };
    const reflector: any = {
      getAllAndOverride: jest.fn((key: string) => {
        if (key === 'roles') return opts.roles ?? null;
        if (key === 'permissions') return opts.permissions ?? null;
        return null;
      }),
    };
    const cursor: any = { project: jest.fn().mockReturnThis(), toArray: jest.fn().mockResolvedValue(opts.customRoles ?? []) };
    const connection: any = {
      model: jest.fn(),
      collection: jest.fn((name: string) => {
        if (name === 'users' || name === 'provider_accounts') return { findOne: jest.fn().mockResolvedValue(opts.userRecord ?? null) };
        if (name === 'admin_custom_roles') return { find: jest.fn().mockReturnValue(cursor) };
        if (name === 'admin_devices') return { findOne: jest.fn().mockResolvedValue({ user_id: opts.payload.id }) };
        return { findOne: jest.fn().mockResolvedValue(null), insertOne: jest.fn().mockResolvedValue({}) };
      }),
    };
    return new JwtAuthGuard(jwt, reflector, connection, { validate: jest.fn() } as any);
  }
  const ctx = (method = 'GET', path = '/api/v1/admin/governance/patient/p1'): any => {
    const req = { method, path, headers: { authorization: 'Bearer x', 'x-admin-device': 'device-0123456789abcdef' }, params: {}, query: {}, body: {}, socket: { remoteAddress: '127.0.0.1' } };
    return { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => ({}), getClass: () => ({}) };
  };
  const adminRead = { roles: [UserRole.ADMIN], permissions: [Permission.USER_READ] };

  it('plain admin with no custom role is refused a permissioned admin read', async () => {
    const guard = harness({ payload: { id: 'a1', role: 'admin' }, userRecord: { email: 'staff@nabd.test' }, ...adminRead });
    await expect(guard.canActivate(ctx())).rejects.toThrow('Insufficient permissions');
  });

  it('admin holding the permission through a custom role passes', async () => {
    const guard = harness({
      payload: { id: 'a1', role: 'admin' },
      userRecord: { email: 'staff@nabd.test', custom_role_keys: ['support_desk'] },
      customRoles: [{ permissions: [Permission.USER_READ] }],
      ...adminRead,
    });
    await expect(guard.canActivate(ctx())).resolves.toBe(true);
  });

  it('admin holding a different permission only is still refused', async () => {
    const guard = harness({
      payload: { id: 'a1', role: 'admin' },
      userRecord: { email: 'staff@nabd.test', custom_role_keys: ['cms_desk'] },
      customRoles: [{ permissions: [Permission.CMS_EDIT] }],
      ...adminRead,
    });
    await expect(guard.canActivate(ctx())).rejects.toThrow('Insufficient permissions');
  });

  it('super_admin passes (owner holds every permission)', async () => {
    const guard = harness({ payload: { id: 's1', role: 'super_admin' }, ...adminRead });
    await expect(guard.canActivate(ctx())).resolves.toBe(true);
  });

  const egCtx: any = { market_id: 'EG', country: 'EG', operator_id: 'op-eg', currency: 'EGP', timezone: 'Africa/Cairo', config_version: 1, source: 'header', config: {} };

  it('a patient cannot write into a market that is not their account market', async () => {
    const guard = harness({ payload: { id: 'p1', role: 'patient' }, userRecord: { market_id: 'SA' } });
    await expect(runWithMarketContext(egCtx, () => guard.canActivate(ctx('POST', '/api/v1/orders'))))
      .rejects.toThrow('market_mismatch');
  });

  it('a patient writing in their own market passes; reads are not bound; legacy unstamped accounts pass', async () => {
    const own = harness({ payload: { id: 'p1', role: 'patient' }, userRecord: { market_id: 'EG' } });
    await expect(runWithMarketContext(egCtx, () => own.canActivate(ctx('POST', '/api/v1/orders')))).resolves.toBe(true);
    const read = harness({ payload: { id: 'p1', role: 'patient' }, userRecord: { market_id: 'SA' } });
    await expect(runWithMarketContext(egCtx, () => read.canActivate(ctx('GET', '/api/v1/doctors')))).resolves.toBe(true);
    const legacy = harness({ payload: { id: 'p1', role: 'patient' }, userRecord: {} });
    await expect(runWithMarketContext(egCtx, () => legacy.canActivate(ctx('POST', '/api/v1/orders')))).resolves.toBe(true);
  });
});
