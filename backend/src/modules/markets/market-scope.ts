import type { Schema } from 'mongoose';
import { currentMarketContext, MarketContext } from './market-context';
import { MARKET_BACKFILL_COLLECTIONS } from './market-backfill';

export class MarketScopeError extends Error {
  constructor(public readonly collection: string) {
    super(`market_scope_missing:${collection}`);
    this.name = 'MarketScopeError';
  }
}

/** Query options flag for the few legitimate cross-market reads (global admin, jobs, migrations). Audited by the caller. */
export const ALL_MARKETS_OPTION = 'allMarkets';

/**
 * The collections that carry market data: the backfill inventory (`market-backfill.ts`) is the scope of the runtime
 * stamping path too — a collection joins or leaves market scoping in exactly one place.
 */
export const MARKET_SCOPED_COLLECTIONS: ReadonlySet<string> = new Set(MARKET_BACKFILL_COLLECTIONS);

export function isMarketScopedCollection(collection: string | undefined): boolean {
  return collection !== undefined && MARKET_SCOPED_COLLECTIONS.has(collection);
}

/**
 * The `market_id` / `operator_id` a write must carry: the request's MarketContext values, for every key the write
 * does not already set (an explicit market on the write always wins). No context -> no stamp: context-less writers
 * (the backfill, seeds, jobs) stamp explicitly by argument, exactly as `applyMarketBackfill` does. For use in raw
 * `collection()` writes, which bypass Mongoose hooks (the `shadowFields` role for market fields).
 */
export function stampMarketFields(values: Record<string, unknown>, ctx: MarketContext | undefined = currentMarketContext()): Record<string, string> {
  if (!ctx) return {};
  const out: Record<string, string> = {};
  if (values.market_id === undefined) out.market_id = ctx.market_id;
  if (values.operator_id === undefined) out.operator_id = ctx.operator_id;
  return out;
}

interface QueryLike {
  getFilter(): Record<string, unknown>;
  getOptions(): Record<string, unknown>;
  where(cond: Record<string, unknown>): unknown;
  model?: { collection?: { name?: string } };
}

/**
 * Guard for market-scoped collections (blueprint section 2): a query must carry `market_id`. If the filter does not,
 * the request's MarketContext is applied; with neither, the query is refused. Opt in per schema with `schema.plugin(marketScopePlugin)`
 * AFTER the collection has been backfilled (`market-backfill.ts`): documents without `market_id` would otherwise vanish from scoped reads.
 */
export function marketScopeHook(this: QueryLike): void {
  if (this.getOptions()[ALL_MARKETS_OPTION] === true) return;
  if (this.getFilter().market_id !== undefined) return;
  const ctx = currentMarketContext();
  if (!ctx) throw new MarketScopeError(this.model?.collection?.name ?? 'unknown');
  this.where({ market_id: ctx.market_id });
}

const QUERY_OPS = ['find', 'findOne', 'countDocuments', 'findOneAndUpdate', 'findOneAndDelete', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany'] as const;

interface DocLike {
  get(path: string): unknown;
  set(path: string, value: unknown): unknown;
}

interface InsertDocLike {
  get?: (path: string) => unknown;
  set?: (path: string, value: unknown) => unknown;
  [key: string]: unknown;
}

interface UpdateLike {
  getUpdate(): Record<string, unknown> | unknown[] | null;
  setUpdate(update: Record<string, unknown>): void;
  getOptions(): Record<string, unknown>;
}

function stampDoc(doc: DocLike): void {
  const stamp = stampMarketFields({ market_id: doc.get('market_id'), operator_id: doc.get('operator_id') });
  for (const key of Object.keys(stamp)) doc.set(key, stamp[key]);
}

function stampInsertDoc(doc: InsertDocLike): void {
  const read = (path: string): unknown => (typeof doc.get === 'function' ? doc.get(path) : doc[path]);
  const stamp = stampMarketFields({ market_id: read('market_id'), operator_id: read('operator_id') });
  for (const key of Object.keys(stamp)) {
    if (typeof doc.set === 'function') doc.set(key, stamp[key]);
    else doc[key] = stamp[key];
  }
}

/** Upserts create a document: it must be born stamped, so the context market lands in `$setOnInsert` (never in `$set` — an existing row keeps its own market). */
function stampUpsert(this: UpdateLike, next: (err?: Error) => void): void {
  const update = this.getUpdate();
  if (!update || Array.isArray(update)) return next();
  if (this.getOptions().upsert !== true) return next();
  const set: Record<string, unknown> = { ...(update.$set as Record<string, unknown> | undefined ?? {}) };
  for (const key of Object.keys(update)) if (!key.startsWith('$')) set[key] = update[key];
  const onInsert: Record<string, unknown> = { ...(update.$setOnInsert as Record<string, unknown> | undefined ?? {}) };
  const stamp = stampMarketFields({ market_id: set.market_id ?? onInsert.market_id, operator_id: set.operator_id ?? onInsert.operator_id });
  if (Object.keys(stamp).length) this.setUpdate({ ...update, $setOnInsert: { ...onInsert, ...stamp } });
  next();
}

export interface MarketScopePluginOptions {
  /**
   * Connection-wide registration (app.module connectionFactory) passes this: install ONLY the write stamping,
   * never the read guard — turning the guard on for a family is that family's own slice (M-02..M-05), because a
   * scoped read without a context is refused and existing unscoped readers must migrate family by family.
   */
  stampOnly?: boolean;
  /** The schema's collection name when it is not readable from the schema options (name-derived collections). */
  collection?: string;
}

function schemaCollection(schema: Schema, options?: MarketScopePluginOptions): string | undefined {
  if (options?.collection) return options.collection;
  const anySchema = schema as unknown as { options?: Record<string, unknown>; get?: (key: string) => unknown };
  const fromOptions = anySchema.options?.collection;
  if (typeof fromOptions === 'string') return fromOptions;
  const fromGet = typeof anySchema.get === 'function' ? anySchema.get('collection') : undefined;
  return typeof fromGet === 'string' ? fromGet : undefined;
}

/**
 * Two halves, wired differently on purpose:
 *  - WRITE STAMPING (this is what makes the backfill-only stamping the runtime path): for a market-scoped collection
 *    the plugin declares `market_id`/`operator_id` (when the schema does not) and stamps them from the request's
 *    MarketContext on `save`, `insertMany` and upsert updates. Registered on the app connection in
 *    `app.module.ts` (with `stampOnly`), so every Mongoose write on a scoped collection is covered — repository
 *    `create()` included, since it saves through the model. Raw `collection()` writes bypass Mongoose entirely;
 *    their writers use `stampMarketFields` (exported above).
 *  - READ GUARD (the query hooks above): installed only on a direct per-schema opt-in (no `stampOnly`), exactly as
 *    before — a family turns it on in its own market-chain slice, after its rows are stamped/backfilled.
 * Stamping only ever fills an ABSENT market: an explicit `market_id` on a write always wins, and a context-less
 * write is left unstamped (jobs/backfill stamp explicitly). Both halves are idempotent, so a schema that is also
 * opted in directly after the connection registration is stamped once and guarded once.
 */
export function marketScopePlugin(schema: Schema, options?: MarketScopePluginOptions): void {
  const scoped = isMarketScopedCollection(schemaCollection(schema, options));
  if (scoped) {
    if (!schema.path('market_id')) schema.add({ market_id: { type: String } });
    if (!schema.path('operator_id')) schema.add({ operator_id: { type: String } });
    schema.pre('save', function (next: (err?: Error) => void) {
      stampDoc(this as unknown as DocLike);
      next();
    } as never);
    schema.pre('insertMany', function (next: (err?: Error) => void, docs: InsertDocLike[]) {
      for (const doc of docs) stampInsertDoc(doc);
      next();
    } as never);
    for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate'] as const) schema.pre(op, stampUpsert as never);
  }
  if (options?.stampOnly === true) return;
  for (const op of QUERY_OPS) schema.pre(op, marketScopeHook as never);
  (schema as unknown as { pre(op: string, fn: unknown): void }).pre('aggregate', function (this: { pipeline(): Array<Record<string, unknown>>; options?: Record<string, unknown>; model?: () => { collection?: { name?: string } } }) {
    if (this.options?.[ALL_MARKETS_OPTION] === true) return;
    const first = this.pipeline()[0] as { $match?: Record<string, unknown> } | undefined;
    if (first?.$match?.market_id !== undefined) return;
    const ctx = currentMarketContext();
    if (!ctx) throw new MarketScopeError(this.model?.()?.collection?.name ?? 'unknown');
    this.pipeline().unshift({ $match: { market_id: ctx.market_id } });
  });
}
