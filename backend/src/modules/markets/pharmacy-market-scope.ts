import { currentMarketContext } from './market-context';

export interface PharmacyMarketScope {
  market_id: string;
}

/**
 * M-04 (D-3 part 4): the market scope of ONE pharmacy-family list read.
 *
 * The family's rows (pharmacy_orders and the broadcast/offer/allocation/chat/inventory rows
 * around them) are market data in the blueprint's sense: they are born in one market (M-01
 * stamps `market_id` on every Mongoose write on the family's scoped collections — the canonical
 * order writer included, since `PharmacyOrderService.create()` and the refill drafts write
 * through the Mongoose repository) and a list read inside a request must only ever return the
 * REQUEST market's rows — a patient, pharmacy or admin list in one market must never surface
 * another market's orders, and any total derived from the same filter is scoped by construction.
 *
 * Returns null — the read keeps exactly today's behaviour — when there is no request market
 * context: jobs, seeds, scripts and bare-constructed services in unit specs are context-less and
 * stay global, exactly as before. Request reads always run inside `MarketContextMiddleware`
 * (registered for every route), so in production a family list read is always scoped. The scope
 * never comes from a role: an admin list is scoped by the market the admin's request resolved to,
 * and a genuinely cross-market admin read is a context-less internal call, unchanged.
 */
export function resolvePharmacyMarketScope(): PharmacyMarketScope | null {
  const ctx = currentMarketContext();
  if (!ctx) return null;
  return { market_id: ctx.market_id };
}

/**
 * Merge a resolved scope into a list filter as a `market_id` restriction, in place (and returned
 * for chaining). An existing `market_id` constraint is INTERSECTED with the scope — the scope can
 * only narrow a read, never widen it: the same market stays, a different market (or a `$in` set
 * without the scope's market) becomes an empty match, and any other shape keeps its own clause
 * while the restriction rides alongside it in `$and`.
 */
export function applyPharmacyMarketScope<T extends Record<string, any>>(filter: T, scope: PharmacyMarketScope | null): T {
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
  const and = Array.isArray((filter as { $and?: unknown }).$and) ? ((filter as { $and: unknown[] }).$and as unknown[]) : [];
  (filter as { $and?: unknown }).$and = [...and, { market_id: scope.market_id }];
  return filter;
}
