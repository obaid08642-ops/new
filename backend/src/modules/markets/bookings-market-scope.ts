import { currentMarketContext } from './market-context';

export interface BookingsMarketScope {
  market_id: string;
}

/**
 * M-03b (D-3 part 3b): the market scope of ONE booking-family list read — the follow-up M-03
 * recorded for the booking lists that live outside modules/{orders,ordering,care}: labs,
 * radiology and home-care booking lists, and the unified patient timeline that reads all six
 * booking/order stores directly.
 *
 * The rows are market data in the blueprint's sense: labbookings, radiologybookings and
 * homecarebookings are in M-01's scoped set, so every Mongoose write is born stamped with
 * `market_id`, and a list read inside a request must only ever return the REQUEST market's
 * rows — a patient's booking history, a provider's booking queue or an admin's booking list
 * in one market must never surface another market's bookings.
 *
 * Returns null — the read keeps exactly today's behaviour — when there is no request market
 * context: jobs, seeds, scripts and bare-constructed services in unit specs are context-less and
 * stay global, exactly as before. Request reads always run inside `MarketContextMiddleware`
 * (registered for every route), so in production a booking list read is always scoped. The scope
 * never comes from a role: an admin list is scoped by the market the admin's request resolved
 * to, and a genuinely cross-market admin read is a context-less internal call, unchanged.
 */
export function resolveBookingsMarketScope(): BookingsMarketScope | null {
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
export function applyBookingsMarketScope<T extends Record<string, any>>(filter: T, scope: BookingsMarketScope | null): T {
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
