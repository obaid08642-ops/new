import { currentMarketContext } from './market-context';

export interface ReportsMarketScope {
  market_id: string;
}

/**
 * M-05 (D-3 part 5): the market scope of ONE admin/report read.
 *
 * The report surfaces (admin reports, the analytics suite, the finance suite's report reads,
 * the legacy loyalty overview, the pharmacy shortage dashboard) aggregate over collections
 * whose rows are born in one market (M-01 stamps `market_id` on every Mongoose write in the
 * scoped set — MARKET_BACKFILL_COLLECTIONS — and the set is exactly the collections these
 * reports may filter on). A report read inside a request must only ever total the REQUEST
 * market's rows: an admin report in one market must never fold another market's revenue,
 * bookings or ledger rows into its totals, and any figure derived from the same match is
 * scoped by construction. This slice adds the market DIMENSION only — no amount, halala or
 * VAT math changes anywhere (the E-3 ledger-read question stays in R11-3 / B-02).
 *
 * Returns null — the read keeps exactly today's behaviour — when there is no request market
 * context: cron jobs (the scheduled-reports runner), seeds, scripts and bare-constructed
 * services in unit specs are context-less and stay global, exactly as before. Request reads
 * always run inside `MarketContextMiddleware` (registered for every route), so in production
 * a report read is always scoped. The scope never comes from a role: an admin report is
 * scoped by the market the admin's request resolved to (the launch market by default, or a
 * validated X-Market hint — the M-06 switcher is what will drive that hint), and a genuinely
 * cross-market report is a context-less internal call, unchanged.
 */
export function resolveReportsMarketScope(): ReportsMarketScope | null {
  const ctx = currentMarketContext();
  if (!ctx) return null;
  return { market_id: ctx.market_id };
}

/**
 * Merge a resolved scope into a report match/filter as a `market_id` restriction, in place
 * (and returned for chaining). An existing `market_id` constraint is INTERSECTED with the
 * scope — the scope can only narrow a read, never widen it: the same market stays, a
 * different market (or a `$in` set without the scope's market) becomes an empty match, and
 * any other shape keeps its own clause while the restriction rides alongside it in `$and`.
 */
export function applyReportsMarketScope<T extends Record<string, any>>(filter: T, scope: ReportsMarketScope | null): T {
  if (!scope) return filter;
  const existing: unknown = (filter as { market_id?: unknown }).market_id;
  if (existing === undefined) {
    (filter as { market_id?: unknown }).market_id = scope.market_id;
    return filter;
  }
  if (typeof existing === 'string') {
    if (existing !== scope.market_id) (filter as { market_id?: unknown }).market_id = { $in: [] };
    return filter;
  }
  if (existing !== null && typeof existing === 'object') {
    const inList = (existing as { $in?: unknown }).$in;
    if (Array.isArray(inList)) {
      (filter as { market_id?: unknown }).market_id = { $in: inList.filter((x) => String(x) === scope.market_id) };
      return filter;
    }
    const eq = (existing as { $eq?: unknown }).$eq;
    if (typeof eq === 'string') {
      (filter as { market_id?: unknown }).market_id = { $in: eq === scope.market_id ? [eq] : [] };
      return filter;
    }
  }
  const rawAnd = (filter as { $and?: unknown }).$and;
  const and: unknown[] = Array.isArray(rawAnd) ? rawAnd : [];
  (filter as { $and?: unknown }).$and = [...and, { market_id: scope.market_id }];
  return filter;
}
