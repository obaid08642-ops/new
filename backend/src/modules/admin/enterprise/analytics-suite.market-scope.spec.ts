import { AnalyticsSuiteService } from './analytics-suite.service';
import { runWithMarketContext } from '../../markets/market-context';

/**
 * M-05 cross-market fixture for the analytics suite: the same patients/providers exist in
 * two markets (SA/BH) plus legacy rows with no `market_id`. A report inside an SA request
 * counts only SA rows — never a BH row — and a context-less read (the scheduled-reports
 * runner) keeps the pre-M-05 global behaviour. The snapshot cache is part of the surface:
 * the resolved market rides in the cachedReport params, so an SA snapshot is never served
 * to a BH request (the M-02 cache lesson). Two recorded exclusions are pinned too: NPS
 * (ratings) and search analytics (analytics_events) read collections that are NOT in the
 * scoped set, so they stay global; the provider league's rating columns likewise stay
 * global while its order rows are scoped.
 */
const D = new Date('2026-01-15T10:00:00.000Z');
const FROM = '2026-01-01';
const TO = '2026-12-31';
const data: Record<string, any[]> = {
  users: [
    { id: 'u1', role: 'patient', verified: true, acquisition_source: 'ads', market_id: 'SA', createdAt: D },
    { id: 'u2', role: 'patient', verified: false, acquisition_source: 'ads', market_id: 'SA', createdAt: D },
    { id: 'u3', role: 'patient', verified: true, acquisition_source: 'ads', market_id: 'BH', createdAt: D },
    { id: 'u4', role: 'patient', verified: true, acquisition_source: 'ads', createdAt: D },
  ],
  appointments: [
    { patient_id: 'u1', market_id: 'SA', createdAt: D },
    { patient_id: 'u1', market_id: 'SA', createdAt: D },
    { patient_id: 'u3', market_id: 'BH', createdAt: D },
    { patient_id: 'u4', createdAt: D },
  ],
  pharmacy_orders: [], orders: [], radiologybookings: [], homecarebookings: [],
  labbookings: [
    { provider_account_id: 'L1', state: 'REPORTED', total: 100, market_id: 'SA', createdAt: D },
    { provider_account_id: 'L1', state: 'CANCELLED', total: 100, market_id: 'SA', createdAt: D },
    { provider_account_id: 'L1', state: 'REPORTED', total: 500, market_id: 'BH', createdAt: D },
  ],
  provider_profiles: [{ id: 'L1', full_name: 'Lab One' }],
  ratings: [
    { provider_id: 'L1', rating: 5, createdAt: D },
    { provider_id: 'L1', rating: 3, createdAt: D },
    { provider_id: 'L9', rating: 9, createdAt: D },
    { provider_id: 'L9', rating: 2, createdAt: D },
  ],
  moyasar_payments: [
    { patient_id: 'u1', status: 'paid', amount: 100, market_id: 'SA', createdAt: D },
    { patient_id: 'u3', status: 'paid', amount: 300, market_id: 'BH', createdAt: D },
    { status: 'failed', market_id: 'SA', createdAt: D },
  ],
  analytics_events: [{ event_type: 'search', metadata: { query: 'x', results: 0 }, domain: 'lab', createdAt: D }],
  report_snapshots: [],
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
      case '$round': { const v = evalExpr(row, arg[0]); const p = 10 ** (arg[1] ?? 0); return Math.round(v * p) / p; }
      case '$cond': return evalExpr(row, arg[0]) ? evalExpr(row, arg[1]) : evalExpr(row, arg[2]);
      case '$in': return (evalExpr(row, arg[1]) as any[]).includes(evalExpr(row, arg[0]));
      case '$eq': return evalExpr(row, arg[0]) === evalExpr(row, arg[1]);
      case '$toLong': return Math.trunc(evalExpr(row, arg));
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
    else if (op === '$lookup') {
      out = out.map((r) => ({ ...r, [spec.as]: (data[spec.from] || []).filter((x: any) => eqVal(getPath(x, spec.foreignField), getPath(r, spec.localField))) }));
    } else if (op === '$unwind') {
      const field = String(spec).replace(/^\$/, '');
      out = out.flatMap((r) => ((r[field] || []) as any[]).map((v) => ({ ...r, [field]: v })));
    } else if (op === '$group') {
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
          else if (accOp === '$avg') { g[field] = g[field] || { s: 0, n: 0 }; g[field].s += Number(evalExpr(r, accExpr)) || 0; g[field].n += 1; }
          else if (accOp === '$min') { const v = evalExpr(r, accExpr); g[field] = g[field] === undefined ? v : (cmp(v, g[field]) < 0 ? v : g[field]); }
          else if (accOp === '$first') { if (g[field] === undefined) g[field] = evalExpr(r, accExpr); }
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
    else throw new Error(`unsupported stage ${op}`);
  }
  return out;
}

function make() {
  const calls: Array<{ col: string; pipeline: any[] }> = [];
  const snapshots: any[] = [];
  const findChain = (rows: any[]) => {
    const c: any = { limit: () => c, project: () => c, sort: () => c, toArray: async () => rows };
    return c;
  };
  const conn: any = {
    collection: jest.fn((name: string) => ({
      aggregate: jest.fn((pipeline: any[]) => {
        calls.push({ col: name, pipeline });
        return { toArray: async () => aggregate(data[name] || [], pipeline) };
      }),
      find: jest.fn((filter: any) => findChain((data[name] || []).filter((r) => matches(r, filter)))),
      findOne: jest.fn(async () => null),
      replaceOne: jest.fn(async (_f: any, doc: any) => { snapshots.push(doc); return {}; }),
      createIndex: jest.fn(async () => {}),
    })),
  };
  return { svc: new AnalyticsSuiteService(conn), calls, snapshots };
}
const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const matchesOf = (calls: Array<{ col: string; pipeline: any[] }>, col: string) =>
  calls.filter((c) => c.col === col).map((c) => c.pipeline.find((s: any) => s.$match)?.$match).filter(Boolean);

describe('AnalyticsSuiteService market scope (M-05)', () => {
  it('funnel: an SA request counts only SA signups and SA bookings — never BH, never legacy', async () => {
    const { svc } = make();
    const out: any = await inMarket('SA', () => svc.funnel(FROM, TO));
    expect(out.channels).toHaveLength(1);
    expect(out.channels[0]).toMatchObject({ channel: 'ads', registered: 2, verified: 1, first_booking: 1, repeat: 1 });
  });

  it('funnel: BH mirrored; context-less keeps the global pre-M-05 counts', async () => {
    const { svc } = make();
    const bh: any = await inMarket('BH', () => svc.funnel(FROM, TO));
    expect(bh.channels[0]).toMatchObject({ registered: 1, verified: 1, first_booking: 1, repeat: 0 });
    const global: any = await svc.funnel(FROM, TO);
    expect(global.channels[0]).toMatchObject({ registered: 4, verified: 3, first_booking: 3, repeat: 1 });
  });

  it('funnel snapshots are per-market: the SA and BH snapshot ids differ (no cross-market cache serving)', async () => {
    const { svc, snapshots } = make();
    await inMarket('SA', () => svc.funnel(FROM, TO));
    await inMarket('BH', () => svc.funnel(FROM, TO));
    const ids = snapshots.filter((s) => s.key === 'analytics.funnel').map((s) => s._id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('cohorts: SA cohort holds only SA signups, and its LTV comes from SA payments', async () => {
    const { svc } = make();
    const sa: any = await inMarket('SA', () => svc.cohorts(FROM, TO));
    expect(sa.cohorts).toHaveLength(1);
    expect(sa.cohorts[0]).toMatchObject({ size: 2, payers: 1, ltv_avg_payers: 100 });
    const global: any = await svc.cohorts(FROM, TO);
    expect(global.cohorts[0]).toMatchObject({ size: 4, payers: 2 });
  });

  it('providerLeague: SA league rows total SA orders only; the rating columns stay global (ratings not in the scoped set)', async () => {
    const { svc } = make();
    // providerLeague returns cachedReport's wrapper (the pre-existing R17
    // contract, unchanged by M-05): array data is spread into numeric keys
    // beside _snapshot, so the rows are read off the object, not as an array.
    const rowsOf = (v: any) => Object.keys(v).filter((k) => k !== '_snapshot').map((k) => v[k]);
    const sa: any = await inMarket('SA', () => svc.providerLeague(FROM, TO, 'lab'));
    const saRows = rowsOf(sa);
    expect(saRows).toHaveLength(1);
    expect(saRows[0]).toMatchObject({ provider_id: 'L1', total: 2, cancelled: 1, completed: 1, gmv: 200, provider_name: 'Lab One', avg_rating: 4, ratings_count: 2 });
    const bh: any = await inMarket('BH', () => svc.providerLeague(FROM, TO, 'lab'));
    expect(rowsOf(bh)[0]).toMatchObject({ total: 1, gmv: 500 });
  });

  it('anomalies: every daily aggregate is market-scoped inside a request, unscoped outside one', async () => {
    const { svc, calls } = make();
    await inMarket('SA', () => svc.anomalies(45));
    const scoped = [...matchesOf(calls, 'appointments'), ...matchesOf(calls, 'moyasar_payments')];
    expect(scoped.length).toBeGreaterThan(0);
    for (const m of scoped) expect(m.market_id).toBe('SA');
    const fresh = make();
    await fresh.svc.anomalies(45);
    for (const m of [...matchesOf(fresh.calls, 'appointments'), ...matchesOf(fresh.calls, 'moyasar_payments')]) {
      expect(m).not.toHaveProperty('market_id');
    }
  });

  it('recorded exclusions stay global: NPS totals every rating and search analytics carries no market restriction', async () => {
    const { svc, calls } = make();
    const nps: any = await inMarket('SA', () => svc.nps(FROM, TO));
    expect(nps.total).toBe(4);
    await inMarket('SA', () => svc.searchAnalytics(FROM, TO));
    for (const m of [...matchesOf(calls, 'ratings'), ...matchesOf(calls, 'analytics_events')]) {
      expect(m).not.toHaveProperty('market_id');
    }
  });
});
