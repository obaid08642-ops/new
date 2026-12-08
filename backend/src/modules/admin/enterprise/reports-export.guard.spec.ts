import { ForbiddenException } from '@nestjs/common';
import { ReportsExportGuard } from './reports-export.guard';
import { StepUpService } from '../../../common/step-up.guard';
import { Permission } from '../../../common/permissions';

/**
 * S4-3: the reports export path (?format=csv|xlsx) must meet the governed
 * export pattern — DATA_EXPORT permission + step-up (when a passkey is
 * enrolled) + one audit entry — while plain JSON reads pass through to the
 * controller's ANALYTICS_READ permission check.
 */
describe('ReportsExportGuard (S4-3)', () => {
  // F-B2 moved StepUpService token records into Redis; like common/step-up.spec.ts,
  // this spec substitutes the protected store seam with an in-memory Map so the
  // REAL issue/verify logic runs without a Redis server.
  const tokenStore = new Map<string, any>();
  class TestStepUp extends StepUpService {
    protected async setTokenRecord(hash: string, rec: any) { tokenStore.set(hash, rec); }
    protected async takeTokenRecord(hash: string) { const r = tokenStore.get(hash) ?? null; tokenStore.delete(hash); return r; }
  }
  const stepUp = new TestStepUp({} as any);

  function makeGuard(opts: { userRecord?: any; passkey?: any }) {
    const auditInserts: any[] = [];
    const conn: any = {
      collection: (name: string) => {
        if (name === 'users') return { findOne: jest.fn().mockResolvedValue(opts.userRecord ?? null) };
        if (name === 'auditlogs') return { insertOne: jest.fn(async (row: any) => { auditInserts.push(row); }) };
        throw new Error(`unexpected collection ${name}`);
      },
    };
    const passkeyModel: any = { findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(opts.passkey ?? null) }) };
    const guard = new ReportsExportGuard(conn, stepUp, passkeyModel);
    return { guard, auditInserts };
  }

  function ctxFor(req: any) {
    return { switchToHttp: () => ({ getRequest: () => req }) } as any;
  }

  const adminUser = { id: 'admin-1', role: 'admin' };
  const withExport = { id: 'admin-1', email: 'a@x.io', permissions: [Permission.DATA_EXPORT], custom_role_keys: [] };
  const withoutExport = { id: 'admin-1', email: 'a@x.io', permissions: [], custom_role_keys: [] };

  it('passes plain JSON reads (no format) without touching the export gate', async () => {
    const { guard } = makeGuard({ userRecord: withoutExport });
    await expect(guard.canActivate(ctxFor({ query: {}, user: adminUser, headers: {} }))).resolves.toBe(true);
  });

  it('rejects an export when the admin lacks DATA_EXPORT', async () => {
    const { guard } = makeGuard({ userRecord: withoutExport });
    await expect(guard.canActivate(ctxFor({ query: { format: 'csv' }, user: adminUser, headers: {}, method: 'GET', path: '/admin/reports/revenue' })))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows an export with DATA_EXPORT and no enrolled passkey, and writes one audit entry', async () => {
    const { guard, auditInserts } = makeGuard({ userRecord: withExport, passkey: null });
    await expect(guard.canActivate(ctxFor({ query: { format: 'xlsx' }, user: adminUser, headers: {}, method: 'GET', path: '/admin/reports/revenue' })))
      .resolves.toBe(true);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].action).toBe('admin_report_exported');
    expect(auditInserts[0].resource_id).toBe('revenue');
    expect(auditInserts[0].details).toEqual({ format: 'xlsx' });
  });

  it('demands a step-up token when the admin has a passkey enrolled', async () => {
    const { guard } = makeGuard({ userRecord: withExport, passkey: { user_id: 'admin-1' } });
    await expect(guard.canActivate(ctxFor({ query: { format: 'csv' }, user: adminUser, headers: {}, method: 'GET', path: '/admin/reports/revenue' })))
      .rejects.toThrow('step_up_required');
    await expect(guard.canActivate(ctxFor({ query: { format: 'csv' }, user: adminUser, headers: { 'x-step-up-token': 'bogus' }, method: 'GET', path: '/admin/reports/revenue' })))
      .rejects.toThrow('step_up_invalid');
  });

  it('accepts a valid step-up token bound to method:path', async () => {
    const { guard } = makeGuard({ userRecord: withExport, passkey: { user_id: 'admin-1' } });
    const token = await stepUp.issue('admin-1', 'GET:/admin/reports/revenue');
    await expect(guard.canActivate(ctxFor({ query: { format: 'csv' }, user: adminUser, headers: { 'x-step-up-token': token }, method: 'GET', path: '/admin/reports/revenue' })))
      .resolves.toBe(true);
  });
});
