import { currentMarketContext } from '../market-context';
import type { CatalogueKind } from './catalogue-registration.schema';
import type { CatalogueRegistrationService } from './catalogue-registration.service';

export interface CatalogueMarketScope {
  market_id: string;
  concept_ids: readonly string[];
}

/**
 * M-02 (D-3 part 2): the market scope of ONE catalogue list/total read.
 *
 * Catalogue concepts are GLOBAL rows (blueprint section 6): what a market offers is the registration layer
 * (`catalogue_registrations`), and `CatalogueRegistrationService.offeredConceptIds` is the read model for it —
 * its own doc comment says it is "what a market-scoped catalogue read filters by". A patient-facing catalogue
 * read therefore restricts its concept query to the ids the REQUEST's market offers; the concept rows
 * themselves are never market-filtered (they carry no market and must not gain one).
 *
 * Returns null — the read keeps exactly today's behaviour — when there is nothing to scope by:
 *  - no registration service wired (bare-constructed services in unit specs, internal tooling), or
 *  - no request market context (jobs, seeds, scripts: context-less/internal reads are unchanged), or
 *  - the LAUNCH market (SA) holds NO active rows for this kind: SA registrations arrive by backfill,
 *    so an empty SA set means "not configured", never "offers nothing" — scoping it would empty every
 *    public catalogue read (live-gate red on #2871). Every OTHER market is the opposite (Egypt launch,
 *    owner isolation order 2026-12-10): an empty registration set means the market offers NOTHING yet,
 *    and the read is scoped to empty — a new market must never inherit the global/Saudi catalogue.
 * Request reads always run inside MarketContextMiddleware (registered for every route), so in production a
 * wired catalogue list is always scoped. The scope is also part of the list caches' keys (see the callers):
 * two markets must never be served each other's cached page.
 */
export async function resolveCatalogueMarketScope(
  regs: Pick<CatalogueRegistrationService, 'offeredConceptIds'> | undefined,
  kind: CatalogueKind,
): Promise<CatalogueMarketScope | null> {
  if (!regs) return null;
  const ctx = currentMarketContext();
  if (!ctx) return null;
  const concept_ids = await regs.offeredConceptIds(kind, ctx.market_id);
  // Empty SA = not configured yet (legacy protection); empty non-SA = offers nothing (isolation).
  if (concept_ids.length === 0 && ctx.market_id === 'SA') return null;
  return { market_id: ctx.market_id, concept_ids };
}

/**
 * Merge a resolved scope into a list filter as an `id` restriction, in place (and returned for chaining).
 * An existing `id` constraint (a search match set, a ranking page) is INTERSECTED with the offered ids —
 * the scope can only narrow a read, never widen it. Any other `id` shape keeps its own clause and the
 * restriction rides alongside it in `$and`.
 */
export function applyCatalogueMarketScope<T extends Record<string, any>>(filter: T, scope: CatalogueMarketScope | null): T {
  if (!scope) return filter;
  const offered = new Set(scope.concept_ids.map(String));
  const existing: unknown = (filter as { id?: unknown }).id;
  if (existing === undefined) {
    (filter as { id?: unknown }).id = { $in: [...scope.concept_ids] };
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
  (filter as { $and?: unknown }).$and = [...and, { id: { $in: [...scope.concept_ids] } }];
  return filter;
}
