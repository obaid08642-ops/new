import type { CatalogueKind } from './catalogue-registration.schema';
import { CATALOGUE_LAUNCH_MARKET, type CatalogueDbReader } from './catalogue-market-scope';

/**
 * Market stamp for `public_catalog_projections` (EG-9 follow-up).
 *
 * Projections carried no market, so the EG-9 legacy sitemap had to exclude
 * them from every non-launch market (an SA canonical_url under the Egypt
 * origin would publish Saudi rows as Egyptian). Every projection write now
 * stamps:
 *  - `market_ids`: every market the projection belongs to;
 *  - `market_id`: the primary market (the launch market when it is among
 *    them — canonical_url is the launch origin today — else the first).
 *
 * Derivation, by source shape:
 *  - a market-STAMPED source (provider_profiles, facilities) belongs to its
 *    own stamp; an unstamped legacy source is the launch market's (the same
 *    rule every SA scoped read uses, so a correct-market row never vanishes
 *    before the backfill reaches it);
 *  - a GLOBAL catalogue concept (medicine, lab/radiology/nursing service)
 *    belongs to the markets whose ACTIVE registrations offer it. No
 *    registrations at all = not configured yet = launch-market legacy
 *    (mirrors the catalogue list scope). Registrations only in another
 *    market = that market only: configured, and the launch market does not
 *    offer it.
 *
 * Readers scope with `projectionMarketClause`: non-launch markets match
 * `market_ids` exactly (an unstamped projection is never Egypt's); the
 * launch market also keeps unstamped legacy projections until the
 * reconciliation sweep re-stamps them.
 */
export interface ProjectionMarketStamp {
  market_id: string;
  market_ids: string[];
}

/** Governed + pipeline entity types that are global catalogue concepts, and their registration kind. */
export const PROJECTION_CONCEPT_KIND: Record<string, CatalogueKind> = {
  medicine: 'medicine',
  lab_service: 'lab_test',
  lab_test: 'lab_test',
  radiology_service: 'radiology_service',
  home_care_service: 'nursing_service',
  service: 'nursing_service',
};

const normMarket = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z]{2}$/.test(s) ? s : null;
};

export function stampFromMarkets(markets: readonly string[]): ProjectionMarketStamp {
  const ids = [...new Set(markets.map(normMarket).filter((m): m is string => !!m))].sort();
  const market_ids = ids.length ? ids : [CATALOGUE_LAUNCH_MARKET];
  return {
    market_id: market_ids.includes(CATALOGUE_LAUNCH_MARKET) ? CATALOGUE_LAUNCH_MARKET : market_ids[0],
    market_ids,
  };
}

/** Pure derivation when the registration markets are already known (tests, reconciliation). */
export function deriveProjectionMarketStamp(
  entityType: string,
  source: Record<string, unknown> | null | undefined,
  registrationMarkets: readonly string[] = [],
): ProjectionMarketStamp {
  if (PROJECTION_CONCEPT_KIND[entityType]) return stampFromMarkets(registrationMarkets);
  return stampFromMarkets([normMarket(source?.market_id) ?? CATALOGUE_LAUNCH_MARKET]);
}

/** Markets whose active registrations offer one concept (empty = not configured). */
export async function registrationMarketsForConcept(
  db: CatalogueDbReader,
  kind: CatalogueKind,
  conceptId: string,
  at: Date = new Date(),
): Promise<string[]> {
  const rows = await db
    .collection('catalogue_registrations')
    .find(
      { kind, concept_id: conceptId, status: 'active', effective_from: { $lte: at } },
      { projection: { _id: 0, market_id: 1 } },
    )
    .toArray();
  return rows.map((r) => String(r.market_id)).filter(Boolean);
}

/**
 * The stamp a projection write must carry. A registration read failure for a
 * concept falls back to the launch-market legacy stamp rather than failing
 * the governed publication write; the reconciliation sweep repairs drift.
 */
export async function resolveProjectionMarketStamp(
  db: CatalogueDbReader,
  entityType: string,
  source: Record<string, unknown> | null | undefined,
  conceptId: string,
): Promise<ProjectionMarketStamp> {
  const kind = PROJECTION_CONCEPT_KIND[entityType];
  if (!kind) return deriveProjectionMarketStamp(entityType, source);
  let markets: string[] = [];
  try {
    markets = await registrationMarketsForConcept(db, kind, conceptId);
  } catch {
    markets = [];
  }
  return deriveProjectionMarketStamp(entityType, source, markets);
}

/**
 * Reader clause for one market's projections, merged into a find filter.
 * Non-launch: exact `market_ids` membership (unstamped = excluded).
 * Launch: membership OR unstamped legacy (never hide a Saudi row the
 * re-stamp sweep has not reached), other-market-only rows excluded.
 */
export function projectionMarketClause(marketId: string): Record<string, unknown> {
  if (marketId !== CATALOGUE_LAUNCH_MARKET) return { market_ids: marketId };
  return {
    $or: [
      { market_ids: CATALOGUE_LAUNCH_MARKET },
      { market_ids: { $exists: false } },
      { market_ids: null },
      { market_ids: { $size: 0 } },
    ],
  };
}

export function applyProjectionMarketScope<T extends Record<string, any>>(filter: T, marketId: string): T {
  const raw = (filter as { $and?: unknown }).$and;
  const and: unknown[] = Array.isArray(raw) ? raw : [];
  (filter as { $and?: unknown }).$and = [...and, projectionMarketClause(marketId)];
  return filter;
}

/** True when a stored projection already carries exactly this stamp (reconciliation drift test). */
export function projectionStampMatches(row: Record<string, unknown>, stamp: ProjectionMarketStamp): boolean {
  const ids = Array.isArray(row?.market_ids) ? row.market_ids.map(String).sort() : null;
  return row?.market_id === stamp.market_id && JSON.stringify(ids) === JSON.stringify([...stamp.market_ids].sort());
}
