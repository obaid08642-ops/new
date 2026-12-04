import { runWithMarketContext } from '../../markets/market-context';
import { PharmacyOrderService } from './pharmacy-order.service';

/**
 * M-04 cross-market fixture for the canonical order list: pharmacy_orders rows are born stamped
 * (M-01 — the writer is the Mongoose repository, see the slice body), so a patient's order list
 * inside one market's request returns that market's orders only; the other market's orders and
 * unstamped legacy rows stay invisible, and a context-less call keeps today's global behaviour.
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

const order = (id: string, market_id?: string) => ({
  id, patient_account_id: 'pat-1', status: 'NEW_REQUEST', items: [], timeline: [], payment_method: 'cash',
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const orders = repo([order('ord-sa', 'SA'), order('ord-bh', 'BH'), order('ord-legacy')]);
  const allocs = repo([]);
  const conn: any = { collection: () => ({ find: () => ({ toArray: async () => [] }), findOne: async () => null }) };
  return new (PharmacyOrderService as any)(orders, allocs, {}, {}, {}, {}, {}, conn);
}

const patient: any = { id: 'pat-1', role: 'patient' };

describe('PharmacyOrderService.list market scope (M-04)', () => {
  it('an SA request returns only the SA orders of the patient', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().list(patient));
    expect(out.map((o: any) => o.id)).toEqual(['ord-sa']);
  });

  it('a BH request returns only the BH orders', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().list(patient));
    expect(out.map((o: any) => o.id)).toEqual(['ord-bh']);
  });

  it('without a market context the list is unchanged (all markets + legacy)', async () => {
    const out = await makeSvc().list(patient);
    expect(out.map((o: any) => o.id).sort()).toEqual(['ord-bh', 'ord-legacy', 'ord-sa']);
  });
});
