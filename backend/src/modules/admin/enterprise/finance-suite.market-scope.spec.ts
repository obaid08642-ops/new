import { FinanceSuiteService } from './finance-suite.service';
import { runWithMarketContext } from '../../markets/market-context';

/**
 * M-05 cross-market fixture for the finance suite's REPORT reads (revenue, commissions,
 * reconciliation). M-05 adds the market FILTER dimension only — no amount, halala or VAT
 * math changes — so these specs pin the partition: an SA request's figures are computed
 * from SA rows exactly as before, a BH request's from BH rows, and a context-less read
 * (the scheduled-reports runner) keeps the pre-M-05 global figures. The payout queue and
 * the provider statement are NOT report aggregations (an action queue and a single-provider
 * read) and stay unscoped — the queue's exclusion is pinned below.
 */
const D = new Date('2026-01-15T10:00:00.000Z');
const PAID_AT = new Date('2026-01-15T12:00:00.000Z');
const data: Record<string, any[]> = {
  moyasar_payments: [
    { status: 'paid', amount: 100, amount_halalas: 10000, booking_kind: 'lab-booking', paid_at: PAID_AT, createdAt: D, market_id: 'SA' },
    { status: 'paid', amount: 200, amount_halalas: 20000, booking_kind: 'lab-booking', paid_at: PAID_AT, createdAt: D, market_id: 'BH' },
    { status: 'paid', amount: 50, amount_halalas: 5000, booking_kind: 'lab-booking', paid_at: PAID_AT, createdAt: D },
    { status: 'paid', amount: 25, amount_halalas: 2500, booking_kind: 'lab-booking', paid_at: null, createdAt: new Date('2026-01-20T10:00:00.000Z'), market_id: 'SA' },
    { status: 'refunded', amount: 100, refunded_amount: 10, refunded_at: new Date('2026-01-15T13:00:00.000Z'), booking_kind: 'lab-booking', market_id: 'SA', createdAt: D },
    { status: 'refunded', amount: 200, refunded_amount: 20, refunded_at: new Date('2026-01-15T13:00:00.000Z'), booking_kind: 'lab-booking', market_id: 'BH', createdAt: D },
  ],
  wallet_transactions: [
    { type: 'credit', referenceType: 'refund', amount: 3, market_id: 'SA', createdAt: D },
    { type: 'credit', referenceType: 'refund', amount: 7, market_id: 'BH', createdAt: D },
  ],
  labbookings: [
    { payment_status: 'paid', paid_at: D, total: 100, id: 'b1', market_id: 'SA' },
    { payment_status: 'paid', paid_at: D, total: 200, id: 'b2', market_id: 'BH' },
    { payment_status: 'paid', paid_at: D, total: 50, id: 'b3' },
  ],
  orders: [], radiologybookings: [], homecarebookings: [], appointments: [],
  finance_config: [{ key: 'commissions', service_types: { lab: { percent: 10 } }, tax: { vat_percent: 15 } }],
  providerwithdrawals: [
    { id: 'w1', provider_id: 'L1', state: 'PENDING_ADMIN_APPROVAL', amount: 100, market_id: 'SA', createdAt: D },
  ],
  provider_accounts: [], provider_profiles: [], platformledgerentries: [],
};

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
      // A field object may carry several operators at once (a date window is
      // {$gte, $lt}); every present operator is enforced — real Mongo ANDs
      // them, and the earlier engine only honoured the first one, which let
      // the paid_at-null reconciliation row (createdAt outside the day)
      // leak into the gateway total.
      if ('$in' in o) { if (!(o.$in as unknown[]).some((x) => eqVal(rv, x))) return false; }
      if ('$ne' in o) { if (eqVal(rv, o.$ne)) return false; }
      if ('$exists' in o) { if ((rv !== undefined) !== o.$exists) return false; }
      if ('$gte' in o) { if (cmp(rv, o.$gte) < 0) return false; }
      if ('$lte' in o) { if (cmp(rv, o.$lte) > 0) return false; }
      if ('$gt' in o) { if (cmp(rv, o.$gt) <= 0) return false; }
      if ('$lt' in o) { if (cmp(rv, o.$lt) >= 0) return false; }
      continue;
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
    switch (op) {
      case '$dateToString': {
        const d = new Date(evalExpr(row, arg.date));
        return arg.format.replace('%Y', String(d.getUTCFullYear())).replace('%m', String(d.getUTCMonth() + 1).padStart(2, '0')).replace('%d', String(d.getUTCDate()).padStart(2, '0'));
      }
      case '$ifNull': { for (const e of arg as any[]) { const v = evalExpr(row, e); if (v !== null && v !== undefined) return v; } return null; }
      case '$subtract': return evalExpr(row, arg[0]) - evalExpr(row, arg[1]);
      case '$add': return (arg as any[]).reduce((a, e) => a + evalExpr(row, e), 0);
      case '$multiply': return (arg as any[]).reduce((a, e) => a * evalExpr(row, e), 1);
      case '$divide': return evalExpr(row, arg[0]) / evalExpr(row, arg[1]);
      case '$round': { const v = evalExpr(row, arg[0]); const p = 10 ** (arg[1] ?? 0); return Math.round(v * p) / p; }
      case '$cond': return evalExpr(row, arg[0]) ? evalExpr(row, arg[1]) : evalExpr(row, arg[2]);
      case '$in': return (evalExpr(row, arg[1]) as any[]).includes(evalExpr(row, arg[0]));
      case '$eq': return evalExpr(row, arg[0]) === evalExpr(row, arg[1]);
      case '$gt': return cmp(evalExpr(row, arg[0]), evalExpr(row, arg[1])) > 0;
      case '$gte': return cmp(evalExpr(row, arg[0]), evalExpr(row, arg[1])) >= 0;
      case '$toLong': return Math.trunc(evalExpr(row, arg));
      case '$toDate': return new Date(evalExpr(row, arg));
      case '$first': { const v = evalExpr(row, arg); return Array.isArray(v) ? v[0] : v; }
      case '$literal': return arg;
      default: throw new Error(`unsupported expr ${op}`);
    }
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
          else if (accOp === '$push') { g[field] = g[field] || []; g[field].push(evalExpr(r, accExpr)); }
          else throw new Error(`unsupported accumulator ${accOp}`);
        }
        groups.set(key, g);
      }
      out = [...groups.values()];
    } else if (op === '$project') {
      out = out.map((r) => {
        const p: any = {};
        for (const [k, v] of Object.entries(spec)) {
          if (v === 0) continue;
          p[k] = v === 1 || v === true ? (r as any)[k] : evalExpr(r, v);
        }
        return p;
      });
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
  const findCalls: Array<{ col: string; filter: any }> = [];
  const chain = (rows: any[]) => {
    const c: any = {
      project: () => c, sort: () => c, limit: () => c, skip: () => c,
      toArray: async () => rows,
    };
    return c;
  };
  const conn: any = {
    collection: jest.fn((name: string) => ({
      find: jest.fn((filter: any) => { findCalls.push({ col: name, filter }); return chain((data[name] || []).filter((r) => matches(r, filter))); }),
      findOne: jest.fn(async (filter: any) => (data[name] || []).find((r) => matches(r, filter)) ?? null),
      updateOne: jest.fn(async () => ({})),
      countDocuments: jest.fn(async (filter: any) => (data[name] || []).filter((r) => matches(r, filter)).length),
      aggregate: jest.fn((pipeline: any[]) => ({ toArray: async () => aggregate(data[name] || [], pipeline) })),
    })),
  };
  return { svc: new FinanceSuiteService(conn, {} as any), findCalls };
}
const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const RANGE = { from: '2026-01-01', to: '2026-01-31', granularity: 'day' as const };

describe('FinanceSuiteService report reads market scope (M-05)', () => {
  it('revenue: SA totals come from SA payments only (incl. the paid_at-null row via its createdAt)', async () => {
    const { svc } = make();
    const out: any = await inMarket('SA', () => svc.revenue(RANGE));
    expect(out.totals).toEqual({ lab: 125 });
    expect(out.refunds).toEqual({ gateway_refunded: 10, wallet_credits_issued: 3 });
  });

  it('revenue: BH mirrored; context-less keeps the global pre-M-05 figures', async () => {
    const { svc } = make();
    const bh: any = await inMarket('BH', () => svc.revenue(RANGE));
    expect(bh.totals).toEqual({ lab: 200 });
    expect(bh.refunds).toEqual({ gateway_refunded: 20, wallet_credits_issued: 7 });
    const global: any = await svc.revenue(RANGE);
    expect(global.totals).toEqual({ lab: 375 });
    expect(global.refunds).toEqual({ gateway_refunded: 30, wallet_credits_issued: 10 });
  });

  it('commissions: the same partition — SA gross/count from SA rows, figures computed as before', async () => {
    const { svc } = make();
    const sa: any = await inMarket('SA', () => svc.commissions({ from: RANGE.from, to: RANGE.to }));
    expect(sa.by_vertical.lab).toMatchObject({ gross: 125, count: 2 });
    expect(sa.totals.count).toBe(2);
    const global: any = await svc.commissions({ from: RANGE.from, to: RANGE.to });
    expect(global.totals).toMatchObject({ gross: 375, count: 4 });
  });

  it('reconciliation: SA gateway and platform sides both total SA only, variance stays 0', async () => {
    const { svc } = make();
    const sa: any = await inMarket('SA', () => svc.reconciliation('2026-01-15'));
    expect(sa.gateway_total_sar).toBe(100);
    expect(sa.platform_total_sar).toBe(100);
    expect(sa.variance_sar).toBe(0);
    const global: any = await svc.reconciliation('2026-01-15');
    expect(global.gateway_total_sar).toBe(350);
    expect(global.platform_total_sar).toBe(350);
    expect(global.variance_sar).toBe(0);
  });

  it('recorded exclusion: the payout queue is an action queue over an unstamped collection — no market restriction is applied', async () => {
    const { svc, findCalls } = make();
    const out: any = await inMarket('SA', () => svc.payoutQueue());
    expect(out.total).toBe(1);
    const w = findCalls.filter((c) => c.col === 'providerwithdrawals');
    expect(w.length).toBeGreaterThan(0);
    for (const c of w) expect(c.filter).not.toHaveProperty('market_id');
  });
});
