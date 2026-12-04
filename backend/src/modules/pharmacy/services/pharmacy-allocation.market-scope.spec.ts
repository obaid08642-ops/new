import { runWithMarketContext } from '../../markets/market-context';
import { PharmacyAllocationService } from './pharmacy-allocation.service';

/**
 * M-04 cross-market fixture for the pharmacy's allocation list: pharmacy_allocations rows are
 * born stamped (M-01), so the list inside one market's request returns that market's allocations
 * only; a context-less call is unchanged.
 */
const SA: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} };
const BH: any = { market_id: 'BH', country: 'BH', operator_id: 'op-bh', currency: 'BHD', timezone: 'Asia/Bahrain', config_version: 1, source: 'header', config: {} };

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries<any>(filter)) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v) { if (!(v.$in as any[]).map(String).includes(String(rv))) return false; continue; }
      if ('$eq' in v) { if (String(rv) !== String(v.$eq)) return false; continue; }
      if ('$ne' in v) { if (String(rv) === String(v.$ne)) return false; continue; }
      if ('$exists' in v) { if ((rv !== undefined) !== v.$exists) return false; continue; }
      return false;
    }
    if (String(rv) !== String(v)) return false;
  }
  return true;
}

function chain(rows: any[]) {
  const q: any = {
    sort: () => q, limit: () => q, select: () => q,
    lean: async () => rows,
    then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
  };
  return q;
}

function repo(rows: any[]) {
  return { find: (filter: any) => chain(rows.filter((r) => matches(r, filter))) };
}

const alloc = (id: string, order_id: string, market_id?: string) => ({
  id, order_id, pharmacy_account_id: 'ph-1', status: 'PENDING_REVIEW', offer_id: null, items: [],
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const allocs = repo([alloc('al-sa', 'ord-sa', 'SA'), alloc('al-bh', 'ord-bh', 'BH'), alloc('al-legacy', 'ord-legacy')]);
  return new (PharmacyAllocationService as any)(allocs, repo([]), repo([]), {}, {}, {}, {});
}

const pharmacy: any = { id: 'ph-1', role: 'pharmacy' };

describe('PharmacyAllocationService.listForProvider market scope (M-04)', () => {
  it('an SA request returns only the SA allocations', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listForProvider(pharmacy));
    expect(out.map((a: any) => a.id)).toEqual(['al-sa']);
  });

  it('a BH request returns only the BH allocations', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().listForProvider(pharmacy));
    expect(out.map((a: any) => a.id)).toEqual(['al-bh']);
  });

  it('without a market context the list is unchanged', async () => {
    const out = await makeSvc().listForProvider(pharmacy);
    expect(out.map((a: any) => a.id).sort()).toEqual(['al-bh', 'al-legacy', 'al-sa']);
  });
});
