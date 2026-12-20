import { PharmacyShortageService } from './pharmacy-shortage.service';
import { runWithMarketContext } from '../../markets/market-context';

/**
 * Shortage flags are market data: a flag raised in one market must never
 * list or be approved/rejected/resolved from another market's request, a
 * new flag is stamped with its creating market, and the patient lookup
 * must not serve the launch market's shortage badge (written on the global
 * medicine row) to a non-launch request. Unstamped pre-slice rows are
 * launch legacy: SA keeps them (correct-market rows never vanish), EG
 * never inherits them. No request context keeps today's global behaviour.
 * The fakes really apply the filters the service builds.
 */

const ctx = (market_id: string) => ({ market_id }) as any;

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries(filter ?? {})) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const cell = row?.[k];
    if (v !== null && typeof v === 'object' && !(v instanceof RegExp)) {
      const ops = v as any;
      if ('$exists' in ops && (cell !== undefined) !== ops.$exists) return false;
      if ('$in' in ops && !ops.$in.includes(cell)) return false;
      continue;
    }
    if (v instanceof RegExp) { if (!v.test(String(cell ?? ''))) return false; continue; }
    if (cell !== v) return false;
  }
  return true;
}

const FLAGS = [
  { id: 'sa-1', sku: '111', source: 'admin', status: 'approved', market_id: 'SA' },
  { id: 'legacy-1', sku: '222', source: 'admin', status: 'pending' },
  { id: 'eg-1', sku: '333', source: 'pharmacy', status: 'pending', market_id: 'EG', reported_by_pharmacy_account_id: 'ph-eg' },
];
const MEDS = [
  { id: 'm1', barcode: '111', active_ingredient: 'paracetamol', availability_status: 'admin_flagged_shortage', shortage_notes: 'SA note' },
];

function makeService() {
  const created: any[] = [];
  const chain = (rows: any[]) => ({
    sort: () => chain(rows),
    limit: () => chain(rows),
    lean: async () => rows.map((r) => ({ ...r })),
  });
  const svc: any = Object.create(PharmacyShortageService.prototype);
  svc.flags = {
    create: async (doc: any) => { created.push(doc); return doc; },
    find: (filter: any) => chain(FLAGS.filter((r) => matches(r, filter))),
    findOneAndUpdate: async (filter: any, update: any) => {
      const row = FLAGS.find((r) => matches(r, filter));
      return row ? { ...row, ...(update?.$set ?? {}) } : null;
    },
  };
  svc.medicines = {
    findOne: (filter: any) => ({
      lean: async () => MEDS.find((r) => matches(r, filter)) ?? null,
    }),
    updateOne: async () => ({}),
  };
  svc.rejections = {};
  svc.orders = {};
  return { svc: svc as PharmacyShortageService, created };
}

describe('PharmacyShortageService flags market scope', () => {
  it('EG list sees only EG flags, never SA or unstamped legacy', async () => {
    const { svc } = makeService();
    const rows = await runWithMarketContext(ctx('EG'), () => svc.list({ role: 'admin' }));
    expect(rows.map((r: any) => r.id)).toEqual(['eg-1']);
  });

  it('SA list keeps SA + unstamped legacy, excludes EG', async () => {
    const { svc } = makeService();
    const rows = await runWithMarketContext(ctx('SA'), () => svc.list({ role: 'admin' }));
    expect(rows.map((r: any) => r.id).sort()).toEqual(['legacy-1', 'sa-1']);
  });

  it('cross-market approve answers not-found; same-market approve works', async () => {
    const { svc } = makeService();
    await expect(
      runWithMarketContext(ctx('EG'), () => svc.approve({ role: 'admin', id: 'a1' }, 'legacy-1')),
    ).rejects.toThrow();
    const ok = await runWithMarketContext(ctx('EG'), () => svc.approve({ role: 'admin', id: 'a1' }, 'eg-1'));
    expect(ok.status).toBe('approved');
  });

  it('new flags are stamped with the creating market', async () => {
    const { svc, created } = makeService();
    await runWithMarketContext(ctx('EG'), () =>
      svc.reportByPharmacy({ role: 'pharmacy', id: 'ph-eg' }, { sku: '999' }));
    expect(created[0].market_id).toBe('EG');
  });

  it('patient lookup does not serve the launch shortage badge to EG', async () => {
    const { svc } = makeService();
    const eg = await runWithMarketContext(ctx('EG'), () => svc.lookupForPatient('111'));
    expect(eg).toBeNull();
    const sa = await runWithMarketContext(ctx('SA'), () => svc.lookupForPatient('111'));
    expect(sa.availability_status).toBe('admin_flagged_shortage');
  });

  it('no context keeps the global list and lookup', async () => {
    const { svc } = makeService();
    const rows = await svc.list({ role: 'admin' });
    expect(rows.map((r: any) => r.id).sort()).toEqual(['eg-1', 'legacy-1', 'sa-1']);
    const hit = await svc.lookupForPatient('111');
    expect(hit.availability_status).toBe('admin_flagged_shortage');
  });
});
