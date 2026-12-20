import { AdminReportsController } from './admin-reports.controller';
import { runWithMarketContext } from '../../markets/market-context';

/**
 * M-05 cross-market fixture (the fix programme's acceptance shape) for the admin reports:
 * the same report inputs exist in two markets (SA/BH), plus legacy rows with no `market_id`
 * (written before M-01 stamping; the market backfill's job, so a scoped read must NOT invent
 * a market for them). A report read inside an SA request totals only SA rows — never a BH
 * row — a BH read only BH rows, and a context-less read (the scheduled-reports runner, jobs)
 * keeps the pre-M-05 global behaviour exactly. Reports whose collections are NOT in the
 * scoped set (insurance, payouts, disputes, audit) stay global even inside a request — that
 * exclusion is pinned here too, so it is executable, not prose.
 */
const D = new Date('2026-01-15T10:00:00.000Z');
const data: Record<string, any[]> = {
  transactions: [
    { status: 'paid', amount: 100, refunded_amount: 10, gateway: 'moyasar', market_id: 'SA', createdAt: D },
    { status: 'paid', amount: 200, refunded_amount: 0, gateway: 'tap', market_id: 'BH', createdAt: D },
    { status: 'paid', amount: 50, refunded_amount: 0, gateway: 'moyasar', createdAt: D },
    { status: 'pending', amount: 999, gateway: 'moyasar', market_id: 'SA', createdAt: D },
  ],
  pharmacy_orders: [
    { totals: { total: 30 }, market_id: 'SA', createdAt: D },
    { totals: { total: 70 }, market_id: 'BH', createdAt: D },
    { totals: { total: 10 }, createdAt: D },
  ],
  orders: [
    { total_price: 5, market_id: 'SA', createdAt: D },
    { total_price: 20, market_id: 'BH', createdAt: D },
  ],
  appointments: [
    { status: 'COMPLETED', market_id: 'SA', createdAt: D },
    { status: 'COMPLETED', market_id: 'SA', createdAt: D },
    { status: 'COMPLETED', market_id: 'BH', createdAt: D },
    { status: 'COMPLETED', createdAt: D },
  ],
  doctor_appointments: [],
  labbookings: [{ state: 'REPORTED', market_id: 'BH', createdAt: D }],
  radiologybookings: [],
  homecarebookings: [],
  provider_profiles: [
    { provider_type: 'doctor', market_id: 'SA', createdAt: D },
    { provider_type: 'doctor', market_id: 'BH', createdAt: D },
    { provider_type: 'lab', createdAt: D },
  ],
  users: [
    { role: 'patient', market_id: 'SA', createdAt: D },
    { role: 'patient', market_id: 'SA', createdAt: D },
    { role: 'patient', market_id: 'BH', createdAt: D },
    { role: 'patient', createdAt: D },
    { role: 'provider', market_id: 'SA', createdAt: D },
  ],
  platformledgerentries: [
    { type: 'provider_earning', gross: 100, commission: 15, vat: 2, amount: 100, market_id: 'SA', createdAt: D },
    { type: 'provider_earning', gross: 200, commission: 30, vat: 4, amount: 200, market_id: 'BH', createdAt: D },
    { type: 'provider_earning', gross: 50, commission: 5, vat: 1, amount: 50, createdAt: D },
    { type: 'refund', amount: 40, meta: { method: 'card' }, market_id: 'SA', createdAt: D },
    { type: 'refund', amount: 60, meta: { method: 'card' }, market_id: 'BH', createdAt: D },
    { type: 'payout', state: 'cleared', amount: 500, market_id: 'SA', createdAt: D },
  ],
  loyalty_transactions: [
    { points_delta: 10, kind: 'earn', discount_sar: 0, user_id: 'u1', market_id: 'SA', createdAt: D },
    { points_delta: 20, kind: 'earn', discount_sar: 0, user_id: 'u2', market_id: 'BH', createdAt: D },
    { points_delta: -5, user_id: 'u1', market_id: 'SA', createdAt: D },
  ],
  insuranceservicerequests: [
    { state: 'approved', copay_amount: 25, market_id: 'SA', createdAt: D },
    { state: 'approved', copay_amount: 35, market_id: 'BH', createdAt: D },
  ],
  supportrequests: [{ category: 'billing', status: 'open', market_id: 'SA', createdAt: D }],
  admin_actions_log: [{ action: 'login', market_id: 'SA', createdAt: D }],
  providerwithdrawals: [{ state: 'PENDING', amount: 100, market_id: 'SA', createdAt: D }],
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
      if ('$in' in o) { if (!(o.$in as unknown[]).some((x) => eqVal(rv, x))) return false; continue; }
      if ('$ne' in o) { if (eqVal(rv, o.$ne)) return false; continue; }
      if ('$exists' in o) { if ((rv !== undefined) !== o.$exists) return false; continue; }
      if ('$gte' in o) { if (cmp(rv, o.$gte) < 0) return false; continue; }
      if ('$lte' in o) { if (cmp(rv, o.$lte) > 0) return false; continue; }
      if ('$gt' in o) { if (cmp(rv, o.$gt) <= 0) return false; continue; }
      if ('$lt' in o) { if (cmp(rv, o.$lt) >= 0) return false; continue; }
      if ('$regex' in o) { if (typeof rv !== 'string' || !(new RegExp(String(o.$regex), String(o.$options ?? ''))).test(rv)) return false; continue; }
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
        const id = rawId === undefined ? null : rawId; // Mongo groups a missing field under null
        const key = JSON.stringify(id ?? null);
        const g = groups.get(key) || { _id: id };
        for (const [field, acc] of Object.entries(spec)) {
          if (field === '_id') continue;
          const [accOp, accExpr] = Object.entries(acc as any)[0] as [string, any];
          if (accOp === '$sum') g[field] = (g[field] || 0) + (accExpr === 1 ? 1 : Number(evalExpr(r, accExpr)) || 0);
          else if (accOp === '$avg') { g[field] = g[field] || { s: 0, n: 0 }; g[field].s += Number(evalExpr(r, accExpr)) || 0; g[field].n += 1; }
          else if (accOp === '$min') g[field] = g[field] === undefined ? evalExpr(r, accExpr) : Math.min(g[field], evalExpr(r, accExpr));
          else if (accOp === '$push') { g[field] = g[field] || []; g[field].push(evalExpr(r, accExpr)); }
          else throw new Error(`unsupported accumulator ${accOp}`);
        }
        groups.set(key, g);
      }
      out = [...groups.values()].map((g) => {
        for (const [field, acc] of Object.entries(spec)) {
          if (field !== '_id' && (acc as any).$avg) g[field] = g[field].n ? g[field].s / g[field].n : null;
        }
        return g;
      });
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
    else if (op === '$addFields') out = out.map((r) => ({ ...r, ...Object.fromEntries(Object.entries(spec).map(([k, v]) => [k, evalExpr(r, v)])) }));
    else throw new Error(`unsupported stage ${op}`);
  }
  return out;
}

function make() {
  const calls: Array<{ col: string; pipeline: any[] }> = [];
  const conn: any = {
    collection: jest.fn((name: string) => ({
      aggregate: jest.fn((pipeline: any[]) => {
        calls.push({ col: name, pipeline });
        return { toArray: async () => aggregate(data[name] || [], pipeline) };
      }),
    })),
  };
  return { ctrl: new AdminReportsController(conn), calls };
}
const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const firstMatch = (calls: Array<{ col: string; pipeline: any[] }>, col: string) =>
  calls.filter((c) => c.col === col).map((c) => c.pipeline.find((s: any) => s.$match)?.$match);

describe('AdminReportsController market scope (M-05)', () => {
  it('revenue: an SA request totals only SA transactions — never BH, never the unstamped legacy row', async () => {
    const { ctrl } = make();
    const out: any = await inMarket('SA', () => ctrl.revenue({}, undefined, undefined));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ gross: 100, refunded: 10, net: 90, count: 1 });
  });

  it('revenue: a BH request totals only BH; a context-less read keeps the global pre-M-05 totals', async () => {
    const { ctrl } = make();
    const bh: any = await inMarket('BH', () => ctrl.revenue({}, undefined, undefined));
    expect(bh.rows[0]).toMatchObject({ gross: 200, count: 1 });
    const global: any = await ctrl.revenue({}, undefined, undefined);
    expect(global.rows[0]).toMatchObject({ gross: 350, count: 3 });
  });

  it('revenue group_by=market: the market dimension partitions the buckets (context-less)', async () => {
    const { ctrl } = make();
    const out: any = await ctrl.revenue({ group_by: 'market' }, undefined, undefined);
    const byBucket = new Map(out.rows.map((r: any) => [r.bucket, r.gross]));
    expect(byBucket.get('SA')).toBe(100);
    expect(byBucket.get('BH')).toBe(200);
    expect(byBucket.get(null)).toBe(50);
  });

  it('orders: SA merges only SA pharmacy_orders + SA legacy orders', async () => {
    const { ctrl } = make();
    const sa: any = await inMarket('SA', () => ctrl.orders({}, undefined, undefined));
    expect(sa.rows).toHaveLength(1);
    expect(sa.rows[0]).toMatchObject({ count: 2, total: 35 });
    const global: any = await ctrl.orders({}, undefined, undefined);
    expect(global.rows[0]).toMatchObject({ count: 5, total: 135 });
  });

  it('bookings: SA sees its own appointments and no BH lab booking', async () => {
    const { ctrl } = make();
    const sa: any = await inMarket('SA', () => ctrl.bookings({}, undefined, undefined));
    expect(sa.rows.filter((r: any) => r.kind === 'consultation')).toEqual([{ kind: 'consultation', bucket: '2026-01-15', count: 2 }]);
    expect(sa.rows.filter((r: any) => r.kind === 'lab')).toEqual([]);
    const global: any = await ctrl.bookings({}, undefined, undefined);
    expect(global.rows.filter((r: any) => r.kind === 'consultation')[0].count).toBe(4);
    expect(global.rows.filter((r: any) => r.kind === 'lab')[0].count).toBe(1);
  });

  it('providers + patients: SA counts only SA profiles and SA patients', async () => {
    const { ctrl } = make();
    const providers: any = await inMarket('SA', () => ctrl.providers({}, undefined, undefined));
    expect(providers.rows).toEqual([{ bucket: 'doctor', count: 1 }]);
    const patients: any = await inMarket('SA', () => ctrl.patients({}, undefined, undefined));
    expect(patients.rows).toEqual([{ bucket: '2026-01-15', count: 2 }]);
  });

  it('finance: the market filter partitions the ledger totals — the figures themselves are unchanged math', async () => {
    const { ctrl } = make();
    const sa: any = await inMarket('SA', () => ctrl.finance({}, undefined, undefined));
    expect(sa.rows).toEqual([{ bucket: '2026-01-15', gross: 100, commission: 15, vat: 2, count: 1 }]);
    const global: any = await ctrl.finance({}, undefined, undefined);
    expect(global.rows[0]).toMatchObject({ gross: 350, count: 3 });
  });

  it('refunds + ledger + payments: SA matches carry the SA market restriction', async () => {
    const { ctrl, calls } = make();
    const refunds: any = await inMarket('SA', () => ctrl.refunds({}, undefined, undefined));
    expect(refunds.rows).toEqual([{ bucket: '2026-01-15', method: 'card', total: 40, count: 1 }]);
    await inMarket('SA', () => ctrl.ledger({}, undefined, undefined));
    await inMarket('SA', () => ctrl.payments({}, undefined, undefined));
    for (const m of firstMatch(calls, 'platformledgerentries')) expect(m.market_id).toBe('SA');
    for (const m of firstMatch(calls, 'transactions')) expect(m.market_id).toBe('SA');
  });

  it('loyalty: SA top earners and flow come from SA rows only', async () => {
    const { ctrl } = make();
    const sa: any = await inMarket('SA', () => ctrl.loyalty({}, undefined, undefined));
    expect(sa.top_earners).toEqual([{ user_id: 'u1', earned: 10 }]);
    const global: any = await ctrl.loyalty({}, undefined, undefined);
    expect(global.top_earners[0]).toEqual({ user_id: 'u2', earned: 20 });
  });

  it('recorded exclusions stay global: insurance, disputes, audit and BOTH payouts halves carry no market restriction', async () => {
    const { ctrl, calls } = make();
    const insurance: any = await inMarket('SA', () => ctrl.insurance({}, undefined, undefined));
    // insuranceservicerequests is not in the scoped set: the SA request still totals both markets.
    expect(insurance.rows[0]).toMatchObject({ count: 2, copay: 60 });
    await inMarket('SA', () => ctrl.disputes({}, undefined, undefined));
    await inMarket('SA', () => ctrl.audit({}, undefined, undefined));
    await inMarket('SA', () => ctrl.payouts({}, undefined, undefined));
    for (const col of ['insuranceservicerequests', 'supportrequests', 'admin_actions_log', 'providerwithdrawals']) {
      for (const m of firstMatch(calls, col)) expect(m).not.toHaveProperty('market_id');
    }
    const ledgerMatches = firstMatch(calls, 'platformledgerentries');
    expect(ledgerMatches.length).toBeGreaterThan(0);
    for (const m of ledgerMatches) expect(m).not.toHaveProperty('market_id');
  });
});
