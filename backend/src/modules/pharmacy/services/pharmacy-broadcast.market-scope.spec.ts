import { runWithMarketContext } from '../../markets/market-context';
import { PharmacyBroadcastService } from './pharmacy-broadcast.service';

/**
 * M-04 cross-market fixture for the broadcast lists: pharmacy_broadcasts rows are born stamped
 * (M-01), so the admin broadcast list and the pharmacy's own radar/refill lists inside one
 * market's request return that market's broadcasts only; a context-less call is unchanged.
 */
const SA: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} };
const BH: any = { market_id: 'BH', country: 'BH', operator_id: 'op-bh', currency: 'BHD', timezone: 'Asia/Bahrain', config_version: 1, source: 'header', config: {} };

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries<any>(filter)) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v) {
        const list = Array.isArray(rv) ? rv.map(String) : [String(rv)];
        if (!(v.$in as any[]).some((x) => list.includes(String(x)))) return false;
        continue;
      }
      if ('$eq' in v) { if (String(rv) !== String(v.$eq)) return false; continue; }
      if ('$ne' in v) { if (String(rv) === String(v.$ne)) return false; continue; }
      if ('$type' in v) { if (typeof rv !== v.$type) return false; continue; }
      if ('$exists' in v) { if ((rv !== undefined) !== v.$exists) return false; continue; }
      return false;
    }
    if (Array.isArray(rv)) { if (!rv.map(String).includes(String(v))) return false; continue; }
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

const bc = (id: string, order_id: string, market_id?: string) => ({
  id, order_id, notified_pharmacies: ['ph-1'], lock_state: 'open', current_round: 1, current_radius_km: 5,
  ...(market_id ? { market_id } : {}),
});
const ord = (id: string, extra: any = {}) => ({ id, payment_method: 'cash', status: 'BROADCASTING', ...extra });

function makeSvc() {
  const broadcasts = repo([bc('bc-sa', 'ord-sa', 'SA'), bc('bc-bh', 'ord-bh', 'BH'), bc('bc-legacy', 'ord-legacy')]);
  const orders = repo([ord('ord-sa'), ord('ord-bh'), ord('ord-legacy', { refill_of: 'ord-0' })]);
  const profiles: any = {
    findOne: () => chain([]),
    find: () => chain([]),
    db: {
      collection: (name: string) => name === 'provider_accounts'
        ? { findOne: async () => ({ id: 'ph-1', provider_type: 'pharmacy', status: 'approved' }) }
        : { find: () => ({ toArray: async () => [] }), findOne: async () => null },
    },
  };
  const geo: any = { distanceKm: () => 1 };
  return new (PharmacyBroadcastService as any)(
    orders, repo([]), broadcasts, repo([]), profiles, repo([]), repo([]), repo([]), repo([]),
    geo, {}, {}, {}, {}, {}, {},
  );
}

const pharmacy: any = { id: 'ph-1', role: 'pharmacy' };

describe('PharmacyBroadcastService market scope (M-04)', () => {
  it('adminList inside an SA request returns only SA broadcasts', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().adminList());
    expect(out.map((b: any) => b.id)).toEqual(['bc-sa']);
  });

  it('adminList inside a BH request returns only BH broadcasts', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().adminList());
    expect(out.map((b: any) => b.id)).toEqual(['bc-bh']);
  });

  it('adminList without a market context is unchanged', async () => {
    const out = await makeSvc().adminList();
    expect(out.map((b: any) => b.id).sort()).toEqual(['bc-bh', 'bc-legacy', 'bc-sa']);
  });

  it('the pharmacy radar list is scoped to the request market', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listForPharmacy(pharmacy));
    expect(out.map((b: any) => b.id)).toEqual(['bc-sa']);
  });

  it('the pharmacy refill list is scoped to the request market', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listRefillsForPharmacy(pharmacy));
    expect(out.map((b: any) => b.id)).toEqual([]);
    const all = await makeSvc().listRefillsForPharmacy(pharmacy);
    // listRefills keys its rows by the ORDER id (the refill source order is the row identity).
    expect(all.map((b: any) => b.id)).toEqual(['ord-legacy']);
  });
});
