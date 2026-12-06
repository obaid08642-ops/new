import mongoose, { type Schema } from 'mongoose';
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
  /** Explicit collection override: wins over the schema's own option and over the name-derived fallback. */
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
 * The collection name Mongoose itself derives for a model whose schema carries no explicit `collection:` option —
 * a faithful mirror of Mongoose's own rule (lib/model.js: `schema.get('collection') || utils.toCollectionName(modelName,
 * base.pluralize())`; lib/utils.js `toCollectionName` applies the configured pluralize function, with the two system
 * collections passed through). The pluralize function is Mongoose's own (`mongoose.pluralize()`), read at call time
 * exactly as Model.compile reads it, so the rule table is never reimplemented here. Exported for specs and for
 * callers that must name a collection before a model exists; the plugin's runtime fallback does NOT depend on it —
 * the deferred hooks below read the compiled model's own collection name, which Mongoose computed with this rule.
 */
export function derivedCollectionName(modelName: string): string {
  if (modelName === 'system.profile' || modelName === 'system.indexes') return modelName;
  const pluralize = mongoose.pluralize();
  return typeof pluralize === 'function' ? pluralize(modelName) : modelName;
}

interface CollectionLike {
  collection?: { name?: string };
  model?: { collection?: { name?: string } };
  $isSubdocument?: boolean;
}

/** The collection a save target belongs to, read off the document itself: a top-level document carries
 * its model's collection; a subdocument carries none (and is never a market write of its own — the parent's save
 * stamps the parent), so it resolves undefined and the deferred hooks leave it alone. */
function docCollection(doc: unknown): string | undefined {
  const d = doc as CollectionLike;
  if (d.$isSubdocument) return undefined;
  return d.collection?.name;
}

/** The collection an insertMany call targets, read off the hook context: kareem runs model middleware with the
 * MODEL as `this` (`applyStaticHooks` wraps `$__insertMany` with the model), and the documents the hook receives
 * are the caller's raw array — plain objects carry no collection of their own, so the model is the only reliable
 * source. (The documents are stamped before `$__insertMany` casts them, and the cast carries the stamped fields.) */
function modelCollection(model: unknown): string | undefined {
  return (model as CollectionLike).collection?.name;
}

/** The collection an update query targets, read off the query's model (the same source `marketScopeHook` uses). */
function queryCollection(query: unknown): string | undefined {
  return (query as CollectionLike).model?.collection?.name;
}

function stampDocIfScoped(doc: DocLike): void {
  if (isMarketScopedCollection(docCollection(doc))) stampDoc(doc);
}

/** Deferred insertMany stamping: identical to the explicit path's stamping, gated on the hook-context model's
 * collection being scoped. */
function stampInsertDocsIfScoped(this: unknown, docs: InsertDocLike[]): void {
  if (!isMarketScopedCollection(modelCollection(this))) return;
  for (const doc of docs) stampInsertDoc(doc);
}

/** Deferred upsert stamping: identical to `stampUpsert`, gated on the query's model collection being scoped. */
function stampUpsertIfScoped(this: UpdateLike, next: (err?: Error) => void): void {
  if (!isMarketScopedCollection(queryCollection(this))) return next();
  stampUpsert.call(this, next);
}

function declareMarketPaths(schema: Schema): void {
  if (!schema.path('market_id')) schema.add({ market_id: { type: String } });
  if (!schema.path('operator_id')) schema.add({ operator_id: { type: String } });
}

const UPSERT_OPS = ['updateOne', 'updateMany', 'findOneAndUpdate'] as const;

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
 *
 * Collection resolution has two tiers. A schema whose collection is explicit (its own `collection:` option, or the
 * plugin's `collection` option) resolves eagerly, exactly as M-01 shipped. A schema with a NAME-DERIVED collection
 * cannot be resolved at plugin time (a plugin never sees the model name), so its stamping hooks defer the scoped
 * check to write time and read the collection off the compiled model — see the fallback branch in the function and
 * `plugin-collection-coverage.spec.ts`, which pins resolution for every scoped schema. Before this fallback, a
 * name-derived scoped schema (the M-03b booking families; the money schemas `transactions`, `platformledgerentries`,
 * `einvoices`, `refundrequests`) was silently never stamped, and its rows vanished from scoped reads / undercounted
 * scoped reports.
 */
export function marketScopePlugin(schema: Schema, options?: MarketScopePluginOptions): void {
  const collection = schemaCollection(schema, options);
  if (collection !== undefined) {
    // Explicit resolution (an option on the plugin call or on the schema): the original M-01 behaviour, unchanged —
    // a scoped collection gets the paths and the stamping hooks; any other collection is left completely untouched.
    if (isMarketScopedCollection(collection)) {
      declareMarketPaths(schema);
      schema.pre('save', function (next: (err?: Error) => void) {
        stampDoc(this as unknown as DocLike);
        next();
      } as never);
      schema.pre('insertMany', function (next: (err?: Error) => void, docs: InsertDocLike[]) {
        for (const doc of docs) stampInsertDoc(doc);
        next();
      } as never);
      for (const op of UPSERT_OPS) schema.pre(op, stampUpsert as never);
    }
  } else {
    // Name-derived collection: Mongoose assigns the collection at model-compile time from the model name
    // (`derivedCollectionName`), but a plugin never receives the model name — connection plugins are applied to the
    // schema inside `connection.model()` with only (schema, options). Resolving eagerly here is therefore
    // impossible, and guessing is how the M-03b booking schemas shipped unstamped (the plugin silently no-oped on
    // them). Instead the paths are declared now (a stamp can only persist on a declared path) and the stamping
    // hooks DEFER the scoped check to write time, reading the collection off the compiled model itself
    // (the document's `.collection.name` on save, the hook-context model on insertMany, the query's model on
    // updates) — the name Mongoose actually computed, so the fallback can never disagree
    // with Mongoose, whatever name or registration-time collection the model was compiled with. A schema whose
    // derived collection is not in the scoped set stamps nothing: its hooks resolve the real collection, find it
    // unscoped, and no-op, so its stored documents are exactly today's.
    declareMarketPaths(schema);
    schema.pre('save', function (next: (err?: Error) => void) {
      stampDocIfScoped(this as unknown as DocLike);
      next();
    } as never);
    schema.pre('insertMany', function (this: unknown, next: (err?: Error) => void, docs: InsertDocLike[]) {
      stampInsertDocsIfScoped.call(this, docs);
      next();
    } as never);
    for (const op of UPSERT_OPS) schema.pre(op, stampUpsertIfScoped as never);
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
