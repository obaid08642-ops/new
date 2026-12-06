import { AdminController } from './admin.controller';
import { ProviderAdminController } from '../provider/provider.controllers';
import { SupportController } from '../support/support.controller';
import { buildReportsCsv } from './enterprise/report-export.helpers';

/**
 * FP-A-39 (E-14): admin list exports. The CSV shape must be the reports
 * shape — buildReportsCsv is the helper AdminReportsController delegates
 * to, so equality against it pins the export shape to the reports shape.
 */
const mockRes = () => {
  const headers: Record<string, string> = {};
  const res: any = {
    headers,
    setHeader: (k: string, v: string) => { headers[k] = v; },
    send: jest.fn(),
  };
  return res;
};

describe('buildReportsCsv (reports shape)', () => {
  it('BOM + union header + quoted/escaped values, exactly like the reports helper', () => {
    const csv = buildReportsCsv([{ id: '1', name: 'a"b' }, { id: '2', extra: 3 }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\n');
    expect(lines[0]).toBe('id,name,extra');
    expect(lines[1]).toBe('"1","a""b",""');
    expect(lines[2]).toBe('"2","","3"');
  });
});

describe('AdminController.exportUsers', () => {
  it('serves users.csv in the reports shape, with the list projection (no secrets)', async () => {
    const fixture = [{ id: 'u1', full_name: 'Sara', email: 's@x.io', phone: '0500', role: 'patient', active: true, verified: true, city: 'Riyadh', createdAt: new Date('2026-01-02T03:04:05.000Z'), last_login_at: null, password_hash: 'SECRET' }];
    const lean = jest.fn().mockResolvedValue(fixture);
    const limit = jest.fn().mockReturnValue({ lean });
    const sort = jest.fn().mockReturnValue({ limit });
    const find = jest.fn().mockReturnValue({ sort });
    const ctrl = new AdminController({ find } as any, {} as any, {} as any, {} as any);
    const res = mockRes();
    await ctrl.exportUsers('patient', undefined, res);
    expect(find).toHaveBeenCalledWith({ role: 'patient' }, { password_hash: 0, otp_codes: 0 });
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="users.csv"');
    const body: string = res.send.mock.calls[0][0];
    expect(body).toBe(buildReportsCsv([{ id: 'u1', full_name: 'Sara', email: 's@x.io', phone: '0500', role: 'patient', active: true, verified: true, city: 'Riyadh', createdAt: '2026-01-02T03:04:05.000Z', last_login_at: '' }]));
    expect(body).not.toContain('SECRET');
    expect(body).not.toContain('password_hash');
  });
});

describe('ProviderAdminController.exportProviders', () => {
  it('serves providers.csv in the reports shape, paging through svc.list with the same filters', async () => {
    const fixture = { id: 'p1', display_name_ar: 'مزود', display_name_en: 'Provider', email: 'p@x.io', provider_type: 'lab', status: 'pending', createdAt: new Date('2026-02-03T00:00:00.000Z') };
    const svc: any = { list: jest.fn().mockResolvedValue({ items: [fixture], total: 1, page: 1, limit: 100, pages: 1 }) };
    const ctrl = new ProviderAdminController(svc, {} as any);
    const res = mockRes();
    await ctrl.exportProviders({ id: 'a1', role: 'admin' }, { status: 'pending' }, res);
    expect(svc.list).toHaveBeenCalledWith({ id: 'a1', role: 'admin' }, { status: 'pending', page: 1, limit: 100 });
    expect(res.headers['content-disposition']).toBe('attachment; filename="providers.csv"');
    const body: string = res.send.mock.calls[0][0];
    expect(body).toBe(buildReportsCsv([{ id: 'p1', display_name_ar: 'مزود', display_name_en: 'Provider', email: 'p@x.io', provider_type: 'lab', status: 'pending', createdAt: '2026-02-03T00:00:00.000Z' }]));
  });
});

describe('SupportController.adminExport (tickets)', () => {
  it('serves tickets.csv in the reports shape with the status filter, without thread bodies', async () => {
    const fixture = { id: 't1', subject: 'مشكلة دفع', category: 'PAYMENT', status: 'OPEN', priority: 'high', source_role: 'patient', user_id: 'u1', user_name: 'Sara', user_phone: '0500', createdAt: new Date('2026-03-04T00:00:00.000Z'), resolved_at: null, thread: [{ message: 'SECRET-THREAD' }] };
    const svc: any = { adminList: jest.fn().mockResolvedValue([fixture]) };
    const ctrl = new SupportController(svc);
    const res = mockRes();
    await ctrl.adminExport('OPEN', res);
    expect(svc.adminList).toHaveBeenCalledWith('OPEN');
    expect(res.headers['content-disposition']).toBe('attachment; filename="tickets.csv"');
    const body: string = res.send.mock.calls[0][0];
    expect(body).toBe(buildReportsCsv([{ id: 't1', subject: 'مشكلة دفع', category: 'PAYMENT', status: 'OPEN', priority: 'high', source_role: 'patient', user_id: 'u1', user_name: 'Sara', user_phone: '0500', createdAt: '2026-03-04T00:00:00.000Z', resolved_at: '' }]));
    expect(body).not.toContain('SECRET-THREAD');
  });
});
