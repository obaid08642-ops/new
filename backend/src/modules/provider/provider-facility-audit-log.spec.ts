import { ProviderFacilityController } from './provider-facility.controller';

// FAC-04: GET /provider/facility/audit-logs used to read `facility_audit_logs`, a collection no
// code writes — the facility Audit Log screen was permanently empty. The real audit trail lives in
// `auditlogs`, written by AuditService.write / recordAudit in the shape seeded below. The fake
// connection applies the query filter the way Mongo would ($or / $in / equality), so the facility
// scoping itself is what this spec proves.
function matches(doc: any, filter: any): boolean {
  return Object.entries(filter || {}).every(([k, v]: [string, any]) => {
    if (k === '$or') return (v as any[]).some((sub) => matches(doc, sub));
    if (v && typeof v === 'object' && '$in' in v) return (v.$in as any[]).map(String).includes(String(doc[k]));
    return String(doc[k]) === String(v);
  });
}

function make(c: Record<string, any[]>) {
  const conn: any = {
    collection: (n: string) => ({
      findOne: async (f: any) => (c[n] ?? []).find((doc) => matches(doc, f)) ?? null,
      find: (f: any) => {
        let rows = (c[n] ?? []).filter((doc) => matches(doc, f));
        const cur: any = {
          sort: (s: any) => {
            if (s?.createdAt === -1) rows = [...rows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            return cur;
          },
          limit: (m: number) => { rows = rows.slice(0, m); return cur; },
          project: () => cur,
          toArray: async () => rows,
        };
        return cur;
      },
    }),
  };
  return { ctrl: new ProviderFacilityController(conn) };
}

const t = (s: string) => new Date(s);
const base = {
  provider_accounts: [
    { id: 'h1', facility_id: 'f1' },
    { id: 's1', user_id: 'u-staff', facility_id: 'f1' },
    { id: 's9', user_id: 'u-other', facility_id: 'f2' },
  ],
};

describe('facility audit log (GET /provider/facility/audit-logs)', () => {
  it('surfaces auditlogs rows written by the audit path, scoped to the facility, in the screen shape', async () => {
    const { ctrl } = make({
      ...base,
      auditlogs: [
        // a facility staff member acting (AuditService row shape)
        { id: 'a1', action: 'provider.subaccount_created', user_id: 'u-staff', role: 'hospital', resource_kind: 'provider_account', resource_id: 's2', details: { email: 'nurse@f1.example' }, severity: 'info', createdAt: t('2026-12-01T10:00:00Z') },
        // an admin acting on the facility itself
        { id: 'a2', action: 'provider.suspended', user_id: 'admin-1', role: 'admin', resource_kind: 'provider', resource_id: 'f1', details: { reason: 'documents' }, severity: 'warn', createdAt: t('2026-12-02T10:00:00Z') },
        // an admin acting on one of the facility's staff accounts
        { id: 'a3', action: 'provider.subaccount_disabled', user_id: 'admin-1', role: 'admin', resource_kind: 'provider_account', resource_id: 's1', details: {}, severity: 'info', createdAt: t('2026-11-30T10:00:00Z') },
        // another facility's staff — must not leak in
        { id: 'a4', action: 'provider.subaccount_created', user_id: 'u-other', role: 'hospital', resource_kind: 'provider_account', resource_id: 's8', details: {}, severity: 'info', createdAt: t('2026-12-03T10:00:00Z') },
      ],
      // the phantom collection the endpoint used to read: even a row in it must never surface
      facility_audit_logs: [
        { _id: 'ghost', facility_id: 'f1', actor_id: 'ghost', action: 'ghost.action', target: 'x', meta: {}, createdAt: t('2026-12-04T10:00:00Z') },
      ],
    });
    const rows: any[] = await ctrl.auditLogs({ id: 'h1' });
    expect(rows.map((r) => r.id)).toEqual(['a2', 'a1', 'a3']); // newest first, other facility excluded
    expect(rows[0]).toMatchObject({ actor: 'admin-1', action: 'provider.suspended', target: 'f1', meta: { reason: 'documents' } });
    expect(rows[1]).toMatchObject({ actor: 'u-staff', action: 'provider.subaccount_created', target: 's2', meta: { email: 'nurse@f1.example' } });
    expect(rows.some((r) => r.action === 'ghost.action')).toBe(false);
  });

  it('a facility with no audit rows gets an empty log, not an error', async () => {
    const { ctrl } = make({ ...base, auditlogs: [], facility_audit_logs: [] });
    expect(await ctrl.auditLogs({ id: 'h1' })).toEqual([]);
  });
});
