import { currentMarketContext } from '../markets/market-context';
import { SA_MARKET_ID } from '../markets/sa-market.seed';
import { isSeoMarketServed, seoMarketSurface, type SeoMarketSurface } from './seo-market-surface';

/**
 * EG-9 (backend sitemap/llms family feeds per market): which market a feed
 * answers for, and whether it may answer at all.
 *
 * EG-5 described each market's surface (SA: nabd.plus, six locales, SAR;
 * EG: eg.nabd.plus, ar/en, EGP) and gated the patient-web discovery
 * documents behind BOTH legs — market served AND feeds ready — because the
 * backend feeds behind them were pinned to the launch market
 * (`indexableProductFilterScoped` and the family feeds in
 * seo-search.module.ts). This module is the parameterisation those feeds
 * now share, so the feeds-ready leg can be set at the governed Egypt flip
 * without publishing Saudi rows under the Egypt origin (or vice versa).
 *
 * Market selection, in order:
 *  1. an explicit `?market=` on the feed request (the patient-web renderer
 *     asks for the host's market this way; the query string is part of the
 *     public-cache key, so an EG page can never be served from the SA cache
 *     entry or the other way round);
 *  2. the request's market context (`X-Market`, already validated as a
 *     served market by MarketContextMiddleware);
 *  3. the launch market — every existing caller and crawler, unchanged.
 *
 * Fail-closed, always: a market with no described surface, or whose market
 * row is not served (draft/suspended/missing — Egypt is seeded `draft`),
 * gets EMPTY feeds, never the launch market's. The served check reads the
 * `markets` collection, so a `?market=EG` request cannot run ahead of the
 * same governed status flip that turns Egypt traffic on; the middleware's
 * header check alone would not cover the query form. The launch market is
 * served by definition (SA_MARKET is `live`, and MarketsService answers it
 * even unseeded), so the SA path reads no extra collection and its feeds
 * stay byte-identical.
 */

export interface FeedMarket {
  marketId: string;
  surface: SeoMarketSurface;
}

/** The minimum of a database handle the served check needs. */
export interface MarketStatusReader {
  collection(name: string): {
    findOne(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  };
}

/**
 * Normalise a feed market selector: absent/blank = the request context's
 * market, else the launch market. A present selector is upper-cased and
 * must still pass the gate below — an unknown code is NOT quietly the
 * launch market.
 */
export function resolveFeedMarketId(explicit?: string | null): string {
  const raw = typeof explicit === 'string' ? explicit.trim().toUpperCase() : '';
  if (raw) return raw;
  return currentMarketContext()?.market_id ?? SA_MARKET_ID;
}

/**
 * May this market's feeds emit rows? Known surface AND served status.
 * Returns the surface to render with (origin/locales/currency), or null —
 * the fail-closed answer every feed turns into an empty result.
 */
export async function feedMarketGate(
  db: MarketStatusReader,
  explicit?: string | null,
): Promise<FeedMarket | null> {
  const marketId = resolveFeedMarketId(explicit);
  const surface = seoMarketSurface(marketId);
  if (!surface) return null;
  if (marketId === SA_MARKET_ID) return { marketId, surface };
  let row: Record<string, unknown> | null = null;
  try {
    row = await db.collection('markets').findOne({ id: marketId }, { projection: { _id: 0, status: 1 } });
  } catch {
    row = null; // unreadable market table: a non-launch feed stays closed
  }
  if (!isSeoMarketServed(typeof row?.status === 'string' ? row.status : null)) return null;
  return { marketId, surface };
}

/** Is `locale` one this market's surface publishes? (EG: ar/en only.) */
export function feedLocaleAllowed(feed: FeedMarket, locale: string): boolean {
  return feed.surface.locales.includes(locale);
}

/**
 * Merge a market restriction for a market-STAMPED collection
 * (provider_profiles, facilities, locations — the M-01 scoped set) into a
 * feed filter, in place. The scope can only narrow:
 *  - a non-launch market matches its own stamp exactly; an unstamped row is
 *    never Egypt's (empty EG registrations/stamps = empty feed, never
 *    global);
 *  - the launch market matches its stamp OR an unstamped legacy row, so
 *    the Saudi feed keeps exactly the rows it lists today (the backfill
 *    stamps SA, but a row it has not reached yet must not vanish from the
 *    SA sitemap) while an EG-stamped row is excluded.
 */
export function applyStampedMarketScope<T extends Record<string, unknown>>(filter: T, marketId: string): T {
  if (marketId !== SA_MARKET_ID) return intersectMarketId(filter, marketId);
  return andClause(filter, {
    $or: [{ market_id: SA_MARKET_ID }, { market_id: { $exists: false } }, { market_id: null }],
  });
}

/**
 * Merge a market restriction for GLOBAL content (articles, conditions —
 * no market stamp in the classification): unstamped rows are the shared
 * content both surfaces may list, a row stamped for another market is
 * excluded, and a row stamped for this market is included. If these
 * collections ever gain per-market rows, the feeds are already isolated.
 */
export function applyGlobalContentMarketScope<T extends Record<string, unknown>>(filter: T, marketId: string): T {
  return andClause(filter, {
    $or: [{ market_id: marketId }, { market_id: { $exists: false } }, { market_id: null }],
  });
}

function andClause<T extends Record<string, unknown>>(filter: T, clause: Record<string, unknown>): T {
  const raw = (filter as { $and?: unknown }).$and;
  const and: unknown[] = Array.isArray(raw) ? raw : [];
  (filter as { $and?: unknown }).$and = [...and, clause];
  return filter;
}

/** Intersect an existing `market_id` constraint with `marketId` (never widen). */
function intersectMarketId<T extends Record<string, unknown>>(filter: T, marketId: string): T {
  const existing: unknown = (filter as { market_id?: unknown }).market_id;
  if (existing === undefined) {
    (filter as { market_id?: unknown }).market_id = marketId;
    return filter;
  }
  if (typeof existing === 'string') {
    if (existing !== marketId) (filter as { market_id?: unknown }).market_id = { $in: [] };
    return filter;
  }
  if (existing !== null && typeof existing === 'object') {
    const inList = (existing as { $in?: unknown }).$in;
    if (Array.isArray(inList)) {
      (filter as { market_id?: unknown }).market_id = { $in: inList.filter((x) => String(x) === marketId) };
      return filter;
    }
    const eq = (existing as { $eq?: unknown }).$eq;
    if (typeof eq === 'string') {
      (filter as { market_id?: unknown }).market_id = { $in: eq === marketId ? [eq] : [] };
      return filter;
    }
  }
  return andClause(filter, { market_id: marketId });
}
