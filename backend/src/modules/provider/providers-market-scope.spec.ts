import { ProvidersService } from './providers.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Public provider reads are market-scoped: `provider_profiles` is a
 * market-stamped collection, so an Egypt-resolved request must never list,
 * map or open a Saudi (or unstamped legacy) provider through
 * GET /providers, GET /providers/map or GET /providers/:id, and a Saudi
 * request must never discover an Egypt-stamped provider — while unstamped
 * legacy Saudi rows stay visible on SA (correct-market rows are never
 * hidden) and the market stamp itself is never exposed publicly. No
 * request context keeps today's global read.
 */

const ctx = (market_id: string) => ({ market_id }) as any;

function cellOf(row: any, key: string): any {
  return key.split('.').reduce((acc: any, part: string) => acc?.[part], row);
}

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries(filter ?? {})) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const cell = cellOf(row, k);
    if (v !== null && typeof v === 'object' && !(v instanceof RegExp)) {
      const ops = v as any;
      if ('$eq' in ops && cell !== ops.$eq) return false;
      if ('$ne' in ops && cell === ops.$ne) return false;
      if ('$exists' in ops && (cell !== undefined) !== ops.$exists) return false;
      if ('$in' in ops && !ops.$in.includes(cell)) return false;
      continue;
    }
    if (Array.isArray(cell) ? !cell.includes(v) : cell !== v) return false;
  }
  return true;
}

const base = {
  type: 'doctor', status: 'active', public_eligibility: true,
  medical_review_status: 'approved', license_verified: true,
  city: 'Riyadh', district: 'North', rating: 5, rating_count: 3,
  accepted_insurance: [], location: { lat: 24.7, lng: 46.6 },
};
const ROWS = [
  { ...base, id: 'sa-1', name_en: 'Saudi Provider', market_id: 'SA', operator_id: 'op-sa' },
  { ...base, id: 'legacy-1', name_en: 'Legacy Provider' },
  { ...base, id: 'eg-1', name_en: 'Egypt Provider', city: 'Cairo', market_id: 'EG', operator_id: 'op-eg' },
  { ...base, id: 'eg-pending', name_en: 'Pending Egypt Provider', status: 'pending', market_id: 'EG' },
];

function makeService() {
  const chain = (rows: any[]) => ({
    sort: () => chain(rows),
    limit: () => chain(rows),
    lean: async () => rows.map((r) => ({ ...r })),
  });
  const svc: any = Object.create(ProvidersService.prototype);
  svc.providerModel = {
    find: (filter: any) => chain(ROWS.filter((r) => matches(r, filter))),
    findOne: async (filter: any) => {
      const row = ROWS.find((r) => matches(r, filter));
      return row ? { toObject: () => ({ ...row }) } : null;
    },
  };
  svc.connection = { db: { collection: () => ({ findOne: async () => null }) } };
  return svc as ProvidersService;
}

describe('ProvidersService public reads market scope', () => {
  it('EG list shows only Egypt-stamped public providers, stamp never exposed', async () => {
    const out: any[] = await runWithMarketContext(ctx('EG'), () => makeService().listPublic());
    expect(out.map((p) => p.id)).toEqual(['eg-1']);
    expect(out.every((p) => !('market_id' in p) && !('operator_id' in p))).toBe(true);
  });

  it('SA list keeps Saudi + unstamped legacy rows and excludes Egypt-stamped', async () => {
    const out: any[] = await runWithMarketContext(ctx('SA'), () => makeService().listPublic());
    expect(out.map((p) => p.id).sort()).toEqual(['legacy-1', 'sa-1']);
    expect(out.every((p) => !('market_id' in p) && !('operator_id' in p))).toBe(true);
  });

  it('map answers inside the request market only', async () => {
    const eg: any[] = await runWithMarketContext(ctx('EG'), () => makeService().mapProviders());
    expect(eg.map((p) => p.id)).toEqual(['eg-1']);
    const sa: any[] = await runWithMarketContext(ctx('SA'), () => makeService().mapProviders());
    expect(sa.map((p) => p.id).sort()).toEqual(['legacy-1', 'sa-1']);
  });

  it('detail: cross-market answers not-found, own market and SA legacy answer', async () => {
    const svc = makeService();
    await expect(runWithMarketContext(ctx('EG'), () => svc.getPublicById('sa-1'))).rejects.toThrow();
    await expect(runWithMarketContext(ctx('EG'), () => svc.getPublicById('legacy-1'))).rejects.toThrow();
    await expect(runWithMarketContext(ctx('SA'), () => svc.getPublicById('eg-1'))).rejects.toThrow();
    const eg: any = await runWithMarketContext(ctx('EG'), () => svc.getPublicById('eg-1'));
    expect(eg.id).toBe('eg-1');
    expect('market_id' in eg).toBe(false);
    const legacy: any = await runWithMarketContext(ctx('SA'), () => svc.getPublicById('legacy-1'));
    expect(legacy.id).toBe('legacy-1');
  });

  it('no request context keeps the global read', async () => {
    const out: any[] = await makeService().listPublic();
    expect(out.map((p) => p.id).sort()).toEqual(['eg-1', 'legacy-1', 'sa-1']);
  });
});
