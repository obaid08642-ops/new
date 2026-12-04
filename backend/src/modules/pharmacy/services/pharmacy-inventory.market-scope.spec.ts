import { runWithMarketContext } from '../../markets/market-context';
import { PharmacyInventoryExtService } from './pharmacy-inventory-ext.service';

/**
 * M-04 cross-market fixture for the pharmacy inventory reads: pharmacy_inventory and
 * pharmacy_low_stock_alerts rows are born stamped (M-01), so the pharmacy's own inventory search
 * and low-stock alert list inside one market's request return that market's rows only; a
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
      if ('$gt' in v) { if (!(rv > v.$gt)) return false; continue; }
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
    findOne: async (filter: any) => rows.find((r) => matches(r, filter)) ?? null,
    create: async (doc: any) => doc,
  };
}

const item = (id: string, market_id?: string) => ({
  id, provider_account_id: 'ph-1', name_ar: id, name_en: id, sku: `SKU-${id}`, stock: 50, min_stock_alert: 0, is_active: true,
  ...(market_id ? { market_id } : {}),
});
const alert = (id: string, market_id?: string) => ({
  id, pharmacy_account_id: 'ph-1', status: 'open', inventory_item_id: `it-${id}`,
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const inv = repo([item('it-sa', 'SA'), item('it-bh', 'BH'), item('it-legacy')]);
  const alerts = repo([alert('al-sa', 'SA'), alert('al-bh', 'BH'), alert('al-legacy')]);
  return new (PharmacyInventoryExtService as any)(inv, alerts, undefined);
}

const pharmacy: any = { id: 'ph-1', role: 'pharmacy' };

describe('PharmacyInventoryExtService market scope (M-04)', () => {
  it('inventory search inside an SA request returns only SA stock rows', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().search(pharmacy));
    expect(out.map((r: any) => r.id)).toEqual(['it-sa']);
  });

  it('inventory search inside a BH request returns only BH stock rows', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().search(pharmacy));
    expect(out.map((r: any) => r.id)).toEqual(['it-bh']);
  });

  it('inventory search without a market context is unchanged', async () => {
    const out = await makeSvc().search(pharmacy);
    expect(out.map((r: any) => r.id).sort()).toEqual(['it-bh', 'it-legacy', 'it-sa']);
  });

  it('the low-stock alert list is scoped to the request market', async () => {
    const sa = await runWithMarketContext(SA, () => makeSvc().listLowStockAlerts(pharmacy));
    expect(sa.map((a: any) => a.id)).toEqual(['al-sa']);
    const all = await makeSvc().listLowStockAlerts(pharmacy);
    expect(all.map((a: any) => a.id).sort()).toEqual(['al-bh', 'al-legacy', 'al-sa']);
  });
});
