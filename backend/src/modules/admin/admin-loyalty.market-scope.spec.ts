import { AdminController } from './admin.controller';
import { runWithMarketContext } from '../markets/market-context';

/**
 * M-05 cross-market fixture for the legacy admin controller's two report endpoints.
 * `loyalty/overview` aggregates loyalty_accounts + loyalty_transactions — both market-
 * stamped collections — so it totals the request's resolved market only. `referrals/report`
 * is built on referral_invites, which is NOT in the scoped set (its rows are never
 * stamped), so it stays global even inside a request: that exclusion is pinned here, and
 * joining the set is the recorded M-05 decision item, not something to force with a filter
 * that would silently empty the report.
 */
const D = new Date('2026-01-15T10:00:00.000Z');
const data: Record<string, any[]> = {
  loyalty_accounts: [
    { points: 100, lifetime_points: 300, tier: 'gold', user_id: 'u1', market_id: 'SA', createdAt: D },
    { points: 200, lifetime_points: 400, tier: 'silver', user_id: 'u2', market_id: 'BH', createdAt: D },
    { points: 50, lifetime_points: 60, tier: 'bronze', user_id: 'u3', createdAt: D },
  ],
  loyalty_transactions: [
    { user_id: 'u1', points_delta: 10, reason: 'earn', market_id: 'SA', createdAt: D },
    { user_id: 'u2', points_delta: 20, reason: 'earn', market_id: 'BH', createdAt: D },
  ],
  users: [
    { id: 'u1', full_name: 'Amina', phone: '1' },
    { id: 'u2', full_name: 'Bilal', phone: '2' },
    { id: 'u3', full_name: 'Carol', phone: '3' },
  ],
  referral_invites: [
    { status: 'rewarded', referrer_id: 'u1', referred_user_id: 'u2', reward_points: 50, market_id: 'SA', createdAt: D },
    { status: 'registered', referrer_id: 'u2', referred_user_id: 'u3', reward_points: 0, market_id: 'BH', createdAt: D },
  ],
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
      case '$ifNull': { for (const e of arg as any[]) { const v = evalExpr(row, e); if (v !== null && v !== undefined) return v; } return null; }
      case '$cond': return evalExpr(row, arg[0]) ? evalExpr(row, arg[1]) : evalExpr(row, arg[2]);
      case '$eq': return evalExpr(row, arg[0]) === evalExpr(row, arg[1]);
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
  const chain = (rows: any[]) => {
    const c: any = { sort: () => c, limit: () => c, project: () => c, toArray: async () => rows };
    return c;
  };
  const col = (name: string) => ({
    aggregate: jest.fn((pipeline: any[]) => ({ toArray: async () => aggregate(data[name] || [], pipeline) })),
    find: jest.fn((filter: any) => chain((data[name] || []).filter((r) => matches(r, filter)))),
    countDocuments: jest.fn(async (filter: any) => (data[name] || []).filter((r) => matches(r, filter)).length),
  });
  const connection: any = { db: { collection: jest.fn((name: string) => col(name)) } };
  const ctrl = new AdminController({} as any, {} as any, {} as any, connection);
  return { ctrl };
}
const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);

describe('AdminController loyalty overview market scope (M-05)', () => {
  it('SA overview: only SA accounts and movements are totalled', async () => {
    const { ctrl } = make();
    const out: any = await inMarket('SA', () => ctrl.loyaltyOverview());
    expect(out.accounts_total).toBe(1);
    expect(out.points_in_circulation).toBe(100);
    expect(out.lifetime_points_issued).toBe(300);
    expect(out.tiers).toEqual({ gold: 1 });
    expect(out.top_earners).toHaveLength(1);
    expect(out.top_earners[0]).toMatchObject({ user_id: 'u1', points: 100 });
    expect(out.recent_transactions).toHaveLength(1);
  });

  it('context-less overview keeps the global pre-M-05 totals', async () => {
    const { ctrl } = make();
    const out: any = await ctrl.loyaltyOverview();
    expect(out.accounts_total).toBe(3);
    expect(out.points_in_circulation).toBe(350);
    expect(out.tiers).toEqual({ gold: 1, silver: 1, bronze: 1 });
  });

  it('recorded exclusion: the referrals report stays global inside a request (referral_invites is not in the scoped set)', async () => {
    const { ctrl } = make();
    const out: any = await inMarket('SA', () => ctrl.referralReport());
    expect(out.funnel.total_invites).toBe(2);
    expect(out.funnel.rewarded).toBe(1);
  });
});
