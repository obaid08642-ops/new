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

/**
 * Explicit `?market=` selector for the public catalogue LIST endpoints
 * (labs/nursing/services/radiology sitemap families, EG-9 follow-up).
 *
 * The request context already scopes these lists, but a server-side renderer
 * (the patient-web sitemap builder) fetches them without a patient request:
 * it asks for the host's market explicitly, exactly as the EG-9 seo feeds do
 * with `?market=`. The query string is part of the public-cache key
 * (redis-cache.interceptor keys on originalUrl), so one market's page can
 * never be served from another market's cache entry.
 *
 * Selection, in order: explicit `?market=` > request market context >
 * launch market. Fail-closed, always: a present selector that is malformed,
 * unknown, or whose market row is not served (draft/suspended/missing —
 * Egypt is seeded `draft`) CLOSES the list (empty answer in the endpoint's
 * own shape), never the launch market's rows. The launch market is served
 * by definition, so the SA path reads no extra collection and stays
 * byte-identical for existing callers. An absent selector changes nothing:
 * the context scope above governs, as today.
 */
export const CATALOGUE_LAUNCH_MARKET = 'SA';
const SERVED_MARKET_STATUSES: ReadonlySet<string> = new Set(['pilot', 'live', 'internal_test']);

/** The minimum of a database handle the selector gate + db registration read need. */
export interface CatalogueDbReader {
  collection(name: string): {
    findOne(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
    find(filter: Record<string, unknown>, options?: Record<string, unknown>): { toArray(): Promise<Array<Record<string, unknown>>> };
  };
}

export type CatalogueListGate =
  | { state: 'context' }
  | { state: 'market'; market_id: string }
  | { state: 'closed' };

export async function catalogueListGate(
  db: CatalogueDbReader | undefined,
  explicit?: string | null,
): Promise<CatalogueListGate> {
  const raw = typeof explicit === 'string' ? explicit.trim().toUpperCase() : '';
  if (!raw) return { state: 'context' };
  if (!/^[A-Z]{2}$/.test(raw)) return { state: 'closed' };
  if (raw === CATALOGUE_LAUNCH_MARKET) return { state: 'market', market_id: raw };
  if (!db) return { state: 'closed' }; // cannot prove served: a non-launch list stays closed
  let row: Record<string, unknown> | null = null;
  try {
    row = await db.collection('markets').findOne({ id: raw }, { projection: { _id: 0, status: 1 } });
  } catch {
    row = null; // unreadable market table: closed, never the launch catalogue
  }
  if (typeof row?.status !== 'string' || !SERVED_MARKET_STATUSES.has(row.status)) return { state: 'closed' };
  return { state: 'market', market_id: raw };
}

/**
 * Scope for an explicit selector market (gate already passed). Same empty
 * rules as the context scope: empty SA registrations = not configured
 * (legacy unscoped, correct-market rows never hidden); empty non-SA =
 * offers nothing. No registration service wired + explicit non-SA still
 * scopes to empty — an explicit Egypt ask must never inherit the global
 * catalogue just because a caller was bare-constructed.
 */
export async function resolveCatalogueSelectorScope(
  regs: Pick<CatalogueRegistrationService, 'offeredConceptIds'> | undefined,
  kind: CatalogueKind,
  marketId: string,
): Promise<CatalogueMarketScope | null> {
  if (!regs) return marketId === CATALOGUE_LAUNCH_MARKET ? null : { market_id: marketId, concept_ids: [] };
  const concept_ids = await regs.offeredConceptIds(kind, marketId);
  if (concept_ids.length === 0 && marketId === CATALOGUE_LAUNCH_MARKET) return null;
  return { market_id: marketId, concept_ids };
}

/** offeredConceptIds for callers that hold only a db handle (compat/ai-catalog controllers). */
export async function offeredConceptIdsFromDb(
  db: CatalogueDbReader,
  kind: CatalogueKind,
  marketId: string,
  at: Date = new Date(),
): Promise<string[]> {
  const rows = await db
    .collection('catalogue_registrations')
    .find(
      { kind, market_id: marketId, status: 'active', effective_from: { $lte: at } },
      { projection: { _id: 0, concept_id: 1 } },
    )
    .toArray();
  return rows.map((r) => String(r.concept_id)).filter(Boolean);
}

export async function resolveCatalogueSelectorScopeFromDb(
  db: CatalogueDbReader | undefined,
  kind: CatalogueKind,
  marketId: string,
): Promise<CatalogueMarketScope | null> {
  if (!db) return marketId === CATALOGUE_LAUNCH_MARKET ? null : { market_id: marketId, concept_ids: [] };
  const concept_ids = await offeredConceptIdsFromDb(db, kind, marketId);
  if (concept_ids.length === 0 && marketId === CATALOGUE_LAUNCH_MARKET) return null;
  return { market_id: marketId, concept_ids };
}

/**
 * Market restriction for a market-STAMPED collection (provider_profiles,
 * facilities): a non-launch market matches its stamp exactly (an unstamped
 * row is never Egypt's); the launch market matches its stamp OR an
 * unstamped legacy row, so Saudi rows the backfill has not reached yet
 * never vanish, while another market's stamped row is excluded. Merged
 * into the filter in place via $and — the scope can only narrow.
 */
export function applyStampedMarketFilter<T extends Record<string, any>>(filter: T, marketId: string): T {
  const clause =
    marketId === CATALOGUE_LAUNCH_MARKET
      ? { $or: [{ market_id: CATALOGUE_LAUNCH_MARKET }, { market_id: { $exists: false } }, { market_id: null }] }
      : { market_id: marketId };
  const raw = (filter as { $and?: unknown }).$and;
  const and: unknown[] = Array.isArray(raw) ? raw : [];
  (filter as { $and?: unknown }).$and = [...and, clause];
  return filter;
}

/** The market a list answer belongs to: explicit selector, else request context, else launch. */
export function catalogueListMarketId(gate: CatalogueListGate): string {
  if (gate.state === 'market') return gate.market_id;
  return currentMarketContext()?.market_id ?? CATALOGUE_LAUNCH_MARKET;
}

/** Context scope for db-only callers (no registration service wired): same rules as resolveCatalogueMarketScope. */
export async function resolveCatalogueContextScopeFromDb(
  db: CatalogueDbReader | undefined,
  kind: CatalogueKind,
): Promise<CatalogueMarketScope | null> {
  const ctx = currentMarketContext();
  if (!ctx) return null;
  return resolveCatalogueSelectorScopeFromDb(db, kind, ctx.market_id);
}
