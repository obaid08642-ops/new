import { runWithMarketContext } from '../../markets/market-context';
import { PharmacyOfferService } from './pharmacy-offer.service';

/**
 * M-04 cross-market fixture for the pharmacy's offer list: pharmacy_offers rows are born stamped
 * (M-01), so "my offers" inside one market's request returns that market's offers only; a
 * context-less call is unchanged.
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
  return {
    find: (filter: any) => chain(rows.filter((r) => matches(r, filter))),
    findOne: (filter: any) => {
      const doc = rows.find((r) => matches(r, filter)) ?? null;
      const q: any = { select: () => q, lean: async () => doc };
      return q;
    },
  };
}

const offer = (id: string, order_id: string, market_id?: string) => ({
  id, order_id, pharmacy_account_id: 'ph-1', status: 'submitted', items: [], totals: null, version: 1,
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const offers = repo([offer('of-sa', 'ord-sa', 'SA'), offer('of-bh', 'ord-bh', 'BH'), offer('of-legacy', 'ord-legacy')]);
  const orders = repo([{ id: 'ord-sa' }, { id: 'ord-bh' }, { id: 'ord-legacy' }]);
  const accounts = repo([{ id: 'ph-1', provider_type: 'pharmacy', status: 'approved' }]);
  const conn: any = { collection: () => ({ find: () => ({ toArray: async () => [] }), findOne: async () => null }) };
  return new (PharmacyOfferService as any)(conn, offers, orders, repo([]), repo([]), repo([]), accounts, {});
}

const pharmacy: any = { id: 'ph-1', role: 'pharmacy' };

describe('PharmacyOfferService.listForPharmacy market scope (M-04)', () => {
  it('an SA request returns only the SA offers', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listForPharmacy(pharmacy));
    expect(out.map((o: any) => o.id)).toEqual(['of-sa']);
  });

  it('a BH request returns only the BH offers', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().listForPharmacy(pharmacy));
    expect(out.map((o: any) => o.id)).toEqual(['of-bh']);
  });

  it('without a market context the list is unchanged', async () => {
    const out = await makeSvc().listForPharmacy(pharmacy);
    expect(out.map((o: any) => o.id).sort()).toEqual(['of-bh', 'of-legacy', 'of-sa']);
  });
});
