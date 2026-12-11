import { SA_MARKET_ID } from '../markets/sa-market.seed';
import type { CatalogueKind } from '../markets/catalogue/catalogue-registration.schema';

/**
 * S4 (visibility scale gates): market isolation for the search-engine
 * surfaces.
 *
 * Catalogue concepts are GLOBAL rows; what a market offers is the
 * registration layer (`catalogue_registrations`), and patient catalogue
 * reads already scope by the offered ids of the request's market
 * (markets/catalogue/catalogue-market-scope.ts). The SEO surfaces did not:
 * sitemap feeds, product-by-slug, llms product search, the merchant feed
 * and IndexNow URL building read the whole collection, so a second
 * market's catalogue (EG, ~30k items, ar/en) loaded into the same
 * collection would be published as Saudi pages in six locales with SAR
 * defaults, and SA items would leak into any future EG surface.
 *
 * The served SEO surface today is the launch market's (one host, six
 * locales, SA currency), so these reads scope to the launch market's
 * offered ids — FAIL-CLOSED: a concept with no active, effective
 * registration in the surface's market is not in that surface. Unlike the
 * patient reads, there is no "empty set means not configured" escape here:
 * that escape is exactly the cross-market leak. The operational
 * precondition is the existing registration backfill
 * (scripts/catalogue-registration-backfill.ts), which registers every
 * existing concept in the launch market; approval also registers the
 * approved medicine in the approving market (medicines.service.ts), so the
 * offered set stays complete going forward.
 *
 * EG-5 settled the origin decision (eg.nabd.plus, ar/en) and EG-9 made the
 * surface market a parameter of the feed routes (seo-feed-market.ts): the
 * default below is only the no-selector case, which stays the launch
 * market exactly as shipped.
 */

/** The market whose pages the current SEO surface serves. */
export const SEO_SURFACE_MARKET_ID = SA_MARKET_ID;

/** The minimum of a database handle this needs (a mongoose connection or a native Db). */
export interface RegistrationCollectionReader {
  collection(name: string): {
    find(filter: Record<string, unknown>, options?: Record<string, unknown>): {
      toArray(): Promise<Array<Record<string, unknown>>>;
    };
    findOne(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  };
}

/**
 * Concept ids one market offers for one kind: active, already-effective
 * registration rows only. Read raw from `catalogue_registrations`, the same
 * pattern as catalogue-rx.ts, for callers that hold a connection and no
 * registration service. No row = not offered (never a launch-market
 * default).
 */
export async function offeredConceptIdsForSeo(
  db: RegistrationCollectionReader,
  kind: CatalogueKind,
  marketId: string = SEO_SURFACE_MARKET_ID,
  at: Date = new Date(),
): Promise<string[]> {
  const rows = await db.collection('catalogue_registrations')
    .find(
      { kind, market_id: marketId, status: 'active', effective_from: { $lte: at } },
      { projection: { _id: 0, concept_id: 1 } },
    )
    .toArray();
  return rows.map((r) => String(r.concept_id));
}

/** Is this one concept offered in the surface's market? (Per-entity IndexNow checks.) */
export async function isOfferedForSeo(
  db: RegistrationCollectionReader,
  kind: CatalogueKind,
  conceptId: string,
  marketId: string = SEO_SURFACE_MARKET_ID,
  at: Date = new Date(),
): Promise<boolean> {
  if (!conceptId) return false;
  const row = await db.collection('catalogue_registrations').findOne(
    { kind, concept_id: conceptId, market_id: marketId, status: 'active', effective_from: { $lte: at } },
    { projection: { _id: 1 } },
  );
  return row !== null;
}

/**
 * Merge an offered-id set into a concept filter as an `id` restriction, in
 * place (and returned). An existing `id` constraint is INTERSECTED — the
 * scope can only narrow a read, never widen it. An empty offered set
 * matches nothing: fail-closed, by design (see the header).
 */
export function applySeoMarketScope<T extends Record<string, unknown>>(
  filter: T,
  offeredIds: readonly string[],
): T {
  const offered = new Set(offeredIds.map(String));
  const existing: unknown = (filter as { id?: unknown }).id;
  if (existing === undefined) {
    (filter as { id?: unknown }).id = { $in: [...offeredIds] };
    return filter;
  }
  if (typeof existing === 'string') {
    (filter as { id?: unknown }).id = { $in: offered.has(existing) ? [existing] : [] };
    return filter;
  }
  if (existing !== null && typeof existing === 'object') {
    const inList = (existing as { $in?: unknown }).$in;
    if (Array.isArray(inList)) {
      (filter as { id?: unknown }).id = { $in: inList.filter((x) => offered.has(String(x))) };
      return filter;
    }
    const eq = (existing as { $eq?: unknown }).$eq;
    if (typeof eq === 'string') {
      (filter as { id?: unknown }).id = { $in: offered.has(eq) ? [eq] : [] };
      return filter;
    }
  }
  const rawAnd = (filter as { $and?: unknown }).$and;
  const and: unknown[] = Array.isArray(rawAnd) ? rawAnd : [];
  (filter as { $and?: unknown }).$and = [...and, { id: { $in: [...offeredIds] } }];
  return filter;
}

/** One offered concept with its per-market price home, when the registration carries one. */
export interface OfferedRegistration {
  concept_id: string;
  /** The market's own reference price (EG-2 registration fields); null when the row carries none. */
  reference_price: number | null;
  reference_currency: string | null;
}

/**
 * Offered registrations of one market with their reference price/currency.
 * The merchant feed needs the market's OWN price: a concept row's price is
 * the launch market's, and relabelling it EGP would publish a Saudi price
 * as an Egyptian one. A registration without a reference price therefore
 * yields null here and the feed excludes the row — absent data, absent
 * claim. Rows written before the EG-2 fields existed simply read null.
 */
export async function offeredRegistrationsForSeo(
  db: RegistrationCollectionReader,
  kind: CatalogueKind,
  marketId: string = SEO_SURFACE_MARKET_ID,
  at: Date = new Date(),
): Promise<OfferedRegistration[]> {
  const rows = await db.collection('catalogue_registrations')
    .find(
      { kind, market_id: marketId, status: 'active', effective_from: { $lte: at } },
      { projection: { _id: 0, concept_id: 1, reference_price: 1, reference_currency: 1 } },
    )
    .toArray();
  return rows.map((r) => ({
    concept_id: String(r.concept_id),
    reference_price: typeof r.reference_price === 'number' && Number.isFinite(r.reference_price) ? r.reference_price : null,
    reference_currency: typeof r.reference_currency === 'string' && r.reference_currency ? r.reference_currency : null,
  }));
}
