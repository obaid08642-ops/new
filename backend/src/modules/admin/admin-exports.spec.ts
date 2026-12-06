import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { AdminController } from './admin.controller';
import { ProviderAdminController } from '../provider/provider.controllers';
import { SupportController } from '../support/support.controller';
import { buildReportsCsv, buildReportsXlsxBuffer, sanitizeExportCell } from './enterprise/report-export.helpers';
import { Permission, PERMISSIONS_KEY } from '../../common/permissions';
import { STEP_UP_KEY, StepUpGuard } from '../../common/step-up.guard';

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
    await ctrl.exportUsers('patient', undefined, res, { id: 'a1', role: 'admin' });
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
    await ctrl.adminExport('OPEN', res, { id: 'a1', role: 'admin' });
    expect(svc.adminList).toHaveBeenCalledWith('OPEN');
    expect(res.headers['content-disposition']).toBe('attachment; filename="tickets.csv"');
    const body: string = res.send.mock.calls[0][0];
    expect(body).toBe(buildReportsCsv([{ id: 't1', subject: 'مشكلة دفع', category: 'PAYMENT', status: 'OPEN', priority: 'high', source_role: 'patient', user_id: 'u1', user_name: 'Sara', user_phone: '0500', createdAt: '2026-03-04T00:00:00.000Z', resolved_at: '' }]));
    expect(body).not.toContain('SECRET-THREAD');
  });
});

describe('spreadsheet formula-injection sanitization (reviewer, PR #2907)', () => {
  it('sanitizeExportCell prefixes every trigger-leading string (= + - @ tab CR) and leaves the rest untouched', () => {
    for (const ch of ['=', '+', '-', '@', '\t', '\r']) {
      expect(sanitizeExportCell(`${ch}2+2`)).toBe(`'${ch}2+2`);
    }
    expect(sanitizeExportCell('plain text')).toBe('plain text');
    expect(sanitizeExportCell('')).toBe('');
    expect(sanitizeExportCell(-5)).toBe(-5);
    expect(sanitizeExportCell(0)).toBe(0);
    expect(sanitizeExportCell(null)).toBe(null);
    expect(sanitizeExportCell(undefined)).toBe(undefined);
  });

  it('CSV: trigger-leading cells are prefixed; numeric cells (incl. negatives) are not', () => {
    const csv = buildReportsCsv([{ a: '=cmd', b: -5, c: 'ok' }]);
    expect(csv.slice(1).split('\n')[1]).toBe(`"'=cmd","-5","ok"`);
  });

  it('XLSX: trigger-leading strings are prefixed in the workbook; numeric cells stay numeric', async () => {
    const buf = await buildReportsXlsxBuffer([{ a: '@SUM(1)', b: -5 }]);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const row = wb.getWorksheet('report').getRow(2);
    expect(row.getCell(1).value).toBe("'@SUM(1)");
    expect(row.getCell(2).value).toBe(-5);
  });
});

describe('bulk-export hardening (reviewer, PR #2907)', () => {
  const handlers: Array<[string, any]> = [
    ['AdminController.exportUsers', AdminController.prototype.exportUsers],
    ['ProviderAdminController.exportProviders', ProviderAdminController.prototype.exportProviders],
    ['SupportController.adminExport', SupportController.prototype.adminExport],
  ];

  it('every bulk-export handler requires the dedicated data.export permission', () => {
    for (const [label, fn] of handlers) {
      expect([label, Reflect.getMetadata(PERMISSIONS_KEY, fn)]).toEqual([label, [Permission.DATA_EXPORT]]);
    }
  });

  it('every bulk-export handler carries @StepUp()', () => {
    for (const [label, fn] of handlers) {
      expect([label, Reflect.getMetadata(STEP_UP_KEY, fn)]).toEqual([label, true]);
    }
  });

  it('StepUpGuard challenges a passkey-holding admin presenting no token, driven by the real handler metadata', async () => {
    const reflector = new Reflector();
    const passkeyModel: any = { findOne: jest.fn(() => ({ lean: jest.fn(async () => ({ user_id: 'a1' })) })) };
    const guard = new StepUpGuard(reflector, { verify: jest.fn(() => false) } as any, passkeyModel);
    const ctx: any = {
      getHandler: () => AdminController.prototype.exportUsers,
      getClass: () => AdminController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'a1' }, headers: {}, method: 'GET', path: '/admin/users/export' }) }),
    };
    await expect(guard.canActivate(ctx)).rejects.toThrow('step_up_required');
  });
});

describe('bulk-export audit entries (reviewer, PR #2907)', () => {
  const fakeAuditConn = () => {
    const insertOne = jest.fn(async (_doc: any) => ({}));
    const collection = jest.fn((_name: string) => ({ insertOne }));
    return { conn: { collection } as any, insertOne, collection };
  };

  it('users export writes exactly one audit entry — actor, resource, non-PII metadata only', async () => {
    const fixture = [{ id: 'u1', full_name: 'Sara', email: 's@x.io', phone: '0500', role: 'patient', active: true, verified: true, city: 'Riyadh', createdAt: new Date('2026-01-02T03:04:05.000Z'), last_login_at: null }];
    const lean = jest.fn().mockResolvedValue(fixture);
    const limit = jest.fn().mockReturnValue({ lean });
    const sort = jest.fn().mockReturnValue({ limit });
    const find = jest.fn().mockReturnValue({ sort });
    const { conn, insertOne } = fakeAuditConn();
    const ctrl = new AdminController({ find } as any, {} as any, {} as any, conn);
    await ctrl.exportUsers('patient', 'ZZZ-SEARCH-TERM', mockRes(), { id: 'a1', role: 'admin' });
    expect(insertOne).toHaveBeenCalledTimes(1);
    const entry = insertOne.mock.calls[0][0] as any;
    expect(entry).toMatchObject({ action: 'admin_users_exported', user_id: 'a1', role: 'admin', resource_kind: 'bulk_export', resource_id: 'users', severity: 'warn' });
    expect(entry.details).toEqual({ format: 'csv', rows: 1, role_filter: 'patient', search_applied: true });
    // The search term is a name/phone/email fragment — it must never reach the audit trail.
    expect(JSON.stringify(entry)).not.toContain('ZZZ-SEARCH-TERM');
    expect(JSON.stringify(entry)).not.toContain('s@x.io');
  });

  it('providers export writes exactly one audit entry — filter keys only, never filter values', async () => {
    const fixture = { id: 'p1', display_name_ar: 'مزود', display_name_en: 'Provider', email: 'p@x.io', provider_type: 'lab', status: 'pending', createdAt: new Date('2026-02-03T00:00:00.000Z') };
    const svc: any = { list: jest.fn().mockResolvedValue({ items: [fixture], total: 1, page: 1, limit: 100, pages: 1 }) };
    const { conn, insertOne } = fakeAuditConn();
    const ctrl = new ProviderAdminController(svc, {} as any, conn);
    await ctrl.exportProviders({ id: 'a1', role: 'admin' }, { status: 'pending' }, mockRes());
    expect(insertOne).toHaveBeenCalledTimes(1);
    const entry = insertOne.mock.calls[0][0] as any;
    expect(entry).toMatchObject({ action: 'admin_providers_exported', user_id: 'a1', role: 'admin', resource_kind: 'bulk_export', resource_id: 'providers', severity: 'warn' });
    expect(entry.details).toEqual({ format: 'csv', rows: 1, filter_keys: ['status'] });
  });

  it('tickets export writes exactly one audit entry — no exported names/phones in the entry', async () => {
    const fixture = { id: 't1', subject: 'مشكلة دفع', category: 'PAYMENT', status: 'OPEN', priority: 'high', source_role: 'patient', user_id: 'u1', user_name: 'Sara', user_phone: '0500', createdAt: new Date('2026-03-04T00:00:00.000Z'), resolved_at: null };
    const svc: any = { adminList: jest.fn().mockResolvedValue([fixture]) };
    const { conn, insertOne } = fakeAuditConn();
    const ctrl = new SupportController(svc, conn);
    await ctrl.adminExport('OPEN', mockRes(), { id: 'a1', role: 'admin' });
    expect(insertOne).toHaveBeenCalledTimes(1);
    const entry = insertOne.mock.calls[0][0] as any;
    expect(entry).toMatchObject({ action: 'admin_tickets_exported', user_id: 'a1', role: 'admin', resource_kind: 'bulk_export', resource_id: 'support_tickets', severity: 'warn' });
    expect(entry.details).toEqual({ format: 'csv', rows: 1, status_filter: 'OPEN' });
    expect(JSON.stringify(entry)).not.toContain('Sara');
    expect(JSON.stringify(entry)).not.toContain('0500');
  });
});
