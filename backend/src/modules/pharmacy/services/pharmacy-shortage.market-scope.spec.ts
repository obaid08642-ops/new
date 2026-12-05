import { PharmacyShortageService } from './pharmacy-shortage.service';
import { runWithMarketContext } from '../../markets/market-context';

/**
 * M-05 cross-market fixture for the pharmacy shortage dashboard (the surface M-04 deferred
 * here): its market-data sources — the rejection logs (pharmacy_drug_rejection_logs) and
 * pharmacy_orders — are both market-stamped collections, so the dashboard totals the
 * request's resolved market only. The medicines it names are the global catalogue, resolved
 * by id as before. The flags LIST stays unscoped (pharmacy_drug_shortage_flags is not in
 * the scoped set) and is not exercised here.
 */
const NOW = Date.now();
const recent = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000);
const rejectionRows = [
  { medicine_id: 'm1', type: 'reject', market_id: 'SA', timestamp: recent(1) },
  { medicine_id: 'm1', type: 'reject', market_id: 'SA', timestamp: recent(2) },
  { medicine_id: 'm1', type: 'reject', market_id: 'SA', timestamp: recent(3) },
  { medicine_id: 'm1', type: 'reject', market_id: 'BH', timestamp: recent(1) },
  { medicine_id: 'm1', type: 'reject', market_id: 'BH', timestamp: recent(2) },
  { medicine_id: 'm1', type: 'reject', timestamp: recent(1) },
  { medicine_id: 'm1', type: 'accept', market_id: 'SA', timestamp: recent(1) },
];
const orderRows = [
  { status: 'cancelled', market_id: 'SA', items: [{ matched_sku: 'b1', raw_name: 'x' }] },
  { status: 'cancelled', market_id: 'BH', items: [{ matched_sku: 'b1', raw_name: 'x' }] },
  { status: 'cancelled', items: [{ matched_sku: 'b1', raw_name: 'x' }] },
  { status: 'delivered', market_id: 'SA', items: [{ matched_sku: 'b1', raw_name: 'x' }] },
];
const meds = [{ id: 'm1', name_ar: 'دواء', name_en: 'Med', barcode: 'b1', availability_status: 'none' }];

// ── tiny filter/expr engine (the subset these pipelines use) ─────────────
function getPath(row: any, key: string): unknown {
  let cur: any = row;
  for (const part of key.split('.')) {
    if (Array.isArray(cur)) cur = cur.map((x) => x?.[part]);
    else cur = cur?.[part];
  }
  return cur;
}
const eqVal = (rv: unknown, v: unknown): boolean => {
  if (v === null) return rv === null || rv === undefined;
  return Array.isArray(rv) ? rv.some((x) => x === v) : rv === v;
};
const cmp = (rv: any, v: any): number => {
  const a = rv instanceof Date ? +rv : rv; const b = v instanceof Date ? +v : v;
  return a < b ? -1 : a > b ? 1 : 0;
};
function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries(filter ?? {})) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = getPath(row, k);
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as Record<string, unknown>;
      if ('$in' in o) { if (!(o.$in as unknown[]).some((x) => eqVal(rv, x))) return false; continue; }
      if ('$ne' in o) { if (eqVal(rv, o.$ne)) return false; continue; }
      if ('$gte' in o) { if (cmp(rv, o.$gte) < 0) return false; continue; }
      if ('$lte' in o) { if (cmp(rv, o.$lte) > 0) return false; continue; }
    }
    if (!eqVal(rv, v)) return false;
  }
  return true;
}
function evalExpr(row: any, expr: any): any {
  if (typeof expr === 'string') return expr.startsWith('$') ? getPath(row, expr.slice(1)) : expr;
  if (expr === null || typeof expr !== 'object') return expr;
  if (Array.isArray(expr)) return expr.map((e) => evalExpr(row, e));
  if (expr instanceof Date) return expr;
  const keys = Object.keys(expr);
  if (keys.length === 1 && keys[0].startsWith('$')) {
    const op = keys[0]; const arg = (expr as any)[op];
    if (op === '$dateToString') {
      const d = new Date(evalExpr(row, arg.date));
      return arg.format.replace('%Y', String(d.getUTCFullYear())).replace('%m', String(d.getUTCMonth() + 1).padStart(2, '0')).replace('%d', String(d.getUTCDate()).padStart(2, '0'));
    }
    throw new Error(`unsupported expr ${op}`);
  }
  const out: any = {};
  for (const [k, v] of Object.entries(expr)) out[k] = evalExpr(row, v);
  return out;
}
function aggregate(rows: any[], pipeline: any[]): any[] {
  let out = rows;
  for (const stage of pipeline) {
    const [op, spec] = Object.entries(stage)[0] as [string, any];
    if (op === '$match') out = out.filter((r) => matches(r, spec));
    else if (op === '$group') {
      const groups = new Map<string, any>();
      for (const r of out) {
        const rawId = evalExpr(r, spec._id);
        const id = rawId === undefined ? null : rawId;
        const key = JSON.stringify(id ?? null);
        const g = groups.get(key) || { _id: id };
        for (const [field, acc] of Object.entries(spec)) {
          if (field === '_id') continue;
          const [accOp, accExpr] = Object.entries(acc as any)[0] as [string, any];
          if (accOp === '$sum') g[field] = (g[field] || 0) + (accExpr === 1 ? 1 : Number(evalExpr(r, accExpr)) || 0);
          else throw new Error(`unsupported accumulator ${accOp}`);
        }
        groups.set(key, g);
      }
      out = [...groups.values()];
    } else if (op === '$sort') {
      const keys = Object.entries(spec);
      out = [...out].sort((a, b) => {
        for (const [k, dir] of keys) {
          const c = cmp(getPath(a, k), getPath(b, k));
          if (c) return c * (dir as number);
        }
        return 0;
      });
    } else if (op === '$limit') out = out.slice(0, spec);
    else throw new Error(`unsupported stage ${op}`);
  }
  return out;
}

function make() {
  const rejections: any = {
    aggregate: jest.fn(async (pipeline: any[]) => aggregate(rejectionRows, pipeline)),
    countDocuments: jest.fn(async () => 0),
    create: jest.fn(async (d: any) => d),
  };
  const medicines: any = {
    findOne: jest.fn((q: any) => {
      const p: any = Promise.resolve(meds.find((m) => matches(m, q)) ?? null);
      p.lean = () => p;
      return p;
    }),
  };
  const orders: any = {
    find: jest.fn((filter: any) => ({ lean: async () => orderRows.filter((r) => matches(r, filter)) })),
  };
  const flags: any = { find: jest.fn(() => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) })) };
  const svc = new PharmacyShortageService(flags, rejections, medicines, orders);
  return { svc };
}
const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const ADMIN = { role: 'admin' };
const trendTotal = (dash: any) => dash.shortage_trends.reduce((a: number, t: any) => a + t.count, 0);

describe('PharmacyShortageService dashboard market scope (M-05)', () => {
  it('SA dashboard: SA rejections, SA cancellations, SA trend only — never BH, never legacy', async () => {
    const { svc } = make();
    const dash: any = await inMarket('SA', () => svc.getShortageDashboard(ADMIN));
    expect(dash.most_rejected).toEqual([
      { medicine_id: 'm1', name_ar: 'دواء', name_en: 'Med', barcode: 'b1', rejection_count: 3, availability_status: 'none' },
    ]);
    expect(dash.cancellation_counts).toEqual([{ medicine_id: 'm1', cancelled_orders_count: 1 }]);
    expect(trendTotal(dash)).toBe(3);
  });

  it('BH mirrored; context-less keeps the global pre-M-05 dashboard', async () => {
    const { svc } = make();
    const bh: any = await inMarket('BH', () => svc.getShortageDashboard(ADMIN));
    expect(bh.most_rejected[0].rejection_count).toBe(2);
    expect(bh.cancellation_counts).toEqual([{ medicine_id: 'm1', cancelled_orders_count: 1 }]);
    expect(trendTotal(bh)).toBe(2);
    const global: any = await svc.getShortageDashboard(ADMIN);
    expect(global.most_rejected[0].rejection_count).toBe(6);
    expect(global.cancellation_counts).toEqual([{ medicine_id: 'm1', cancelled_orders_count: 3 }]);
    expect(trendTotal(global)).toBe(6);
  });
});
