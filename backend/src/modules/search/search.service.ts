/**
 * D-29 (owner decision 29): search.
 * - MongoDB is the source of truth. `search_index` holds one document per searchable item, rebuilt from
 *   the source collections and kept in sync by a change stream on them (a write by any code path, or
 *   directly in the database, reaches the search). Without a replica set it falls back to polling.
 * - Meilisearch (MEILI_URL) mirrors `search_index` and answers queries; when it is unset or fails, the
 *   same rules are answered from `search_index` in MongoDB.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { expandMultilingualSearchTerms, normalizeSearchText } from '../seo-search/seo-search.module';
import {
  CATALOGUE_SEARCH_KINDS, CatalogueSearchScopes,
  SEARCH_SOURCES, SEARCH_TYPES, SECTION_TYPES, SearchDocument, SearchLocale, SearchSection, SearchSource, SearchType,
  SEARCH_CACHE_TAG, displayName, escapeRegex, searchCatalogueMongoClause, searchDocCatalogueVisible, searchDocPrice, searchDocVisibleInMarket, searchMarketMongoClause, sourceFilter, textScore, toSearchDocument, tolerantPattern,
} from './search-documents';
import { currentMarketContext } from '../markets/market-context';
import { resolveCatalogueContextScopeFromDb } from '../markets/catalogue/catalogue-market-scope';
import { MeiliClient } from './meili.client';
import { runsBackgroundWork } from '../../common/process-role';
import { connectionFlagSource, shouldDegrade } from '../../common/killswitches/killswitches.helper';
import { PurgeBus } from '../../common/purge-bus';
import { SearchRefine, hasRefine, refineItems } from './search-refine';
import { JudgedSuggestion, SuggestRow, TextRange, compareSuggestions, judgeSuggestion } from './suggest-rank';

export const SEARCH_INDEX = 'search_index';
const META = 'search_index_meta';
/** Bump when the document shape changes: the index is rebuilt at the next boot. */
// 2: approved medicines no longer need the search-engine flag (439), so existing indexes rebuild once.
// 3: medicine documents carry online_exclusive (rx-rules-web#4), so existing indexes rebuild once more.
// 4: doctor documents carry the provider profile's market_id, so existing indexes rebuild once more
//    (until they do, an unstamped doctor document is launch-market-only, never another market's).
// 5: article documents carry the article's market_id (articles are market-stamped since the writer
//    stamp + backfill join), so existing indexes rebuild once more; until they do, an unstamped
//    article document is launch-market-only, never another market's.
const INDEX_VERSION = 5;
const BATCH = 500;
/** Suggestions shown, and the candidates ranked to pick them (a short prefix matches many names). */
const SUGGEST_LIMIT = 8;
const SUGGEST_POOL = 200;
/** The bounded second query for the inside-a-word tier, asked only when the first tiers are short of SUGGEST_LIMIT. */
const SUGGEST_INFIX_POOL = 50;
const SUGGEST_PROJECTION = { _id: 0, key: 1, id: 1, type: 1, section: 1, names: 1, text: 1, boost: 1, slug: 1, code: 1, market_id: 1 };

/** Arabic-script text (Arabic, Urdu) is suggested from its first letter; other scripts from two letters. */
export function suggestMinLength(query: string): number {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(query) ? 1 : 2;
}

/** A service screen's own suggestions: one section (its types), and optionally only some of its types (labs without scans). Nothing = home (everything). */
export interface SuggestScope { section?: SearchSection; types?: SearchType[] }

/** The types a scoped suggestion may return (null = every type, the home search). `types` narrows `section`; with no section it stands alone. */
export function suggestTypes(scope: SuggestScope): SearchType[] | null {
  const inSection = scope.section ? SECTION_TYPES[scope.section] : null;
  const wanted = scope.types && scope.types.length ? scope.types.filter((t) => SEARCH_TYPES.includes(t)) : null;
  if (inSection && wanted) return wanted.filter((t) => inSection.includes(t));
  return inSection ?? wanted;
}

export interface SuggestItem {
  id: string;
  type: SearchType;
  section: SearchSection | null;
  name: string;
  name_locale: SearchLocale;
  /** A medicine's or an article's page slug. */
  slug: string | null;
  /** A specialty's code (its doctor list filter). */
  code: string | null;
  /** The matched characters of `name` (UTF-16 offsets), computed the same way on the Meilisearch and MongoDB paths. */
  highlights: TextRange[];
}

export interface SearchItem {
  id: string;
  type: SearchType;
  section: SearchSection | null;
  name: string;
  name_locale: SearchLocale;
  highlight?: string;
  slug?: string | null;
  price?: number | null;
  old_price?: number | null;
  discount_percent?: number;
  specialty?: string | null;
  code?: string | null;
  requires_prescription: boolean;
  online_exclusive: boolean;
}

@Injectable()
export class SearchService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Search');
  private readonly meili = MeiliClient.fromEnv();
  private meiliReady = false;
  private stream: any = null;
  private poller: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private stopped = false;
  private lastPoll = new Date();
  private purgeTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectConnection() private readonly conn: Connection,
    @Optional() private readonly purgeBus?: PurgeBus,
  ) {}

  private get index() {
    return this.conn.collection(SEARCH_INDEX);
  }

  async onApplicationBootstrap() {
    if (process.env.SEARCH_SYNC === 'off') return;
    // P14.26: the index is kept by the worker role; API processes only query it
    if (!runsBackgroundWork()) return;
    await this.index.createIndex({ key: 1 }, { unique: true }).catch(() => null);
    await this.index.createIndex({ src: 1 }).catch(() => null);
    await this.index.createIndex({ type: 1 }).catch(() => null);
    // The suggestions sort by popularity before their limit: with this index MongoDB walks the popular rows first and stops
    // at the limit for a common prefix, instead of sorting every row that matches.
    await this.index.createIndex({ boost: -1 }).catch(() => null);
    this.watch();
    // The rebuild runs in the background: the API starts at once and answers from what is indexed.
    void this.bootRebuild();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.poller) clearInterval(this.poller);
    if (this.retry) clearTimeout(this.retry);
    if (this.purgeTimer) clearTimeout(this.purgeTimer);
    await this.stream?.close().catch(() => null);
  }

  private async bootRebuild() {
    try {
      const meta: any = await this.conn.collection(META).findOne({ _id: 'search' as any });
      const count = await this.index.estimatedDocumentCount();
      if (meta?.version !== INDEX_VERSION || count === 0) {
        // A rebuild streams every searchable document (the medicines are ~20 KB each). If one was started a moment ago and never finished (mongod was killed in the middle, the worker restarted),
        // starting another at once is the loop of 2026-11-16. It waits SEARCH_REBUILD_RETRY_MIN (default 30) minutes; the admin rebuild is not delayed.
        const waitMin = Math.max(0, Number(process.env.SEARCH_REBUILD_RETRY_MIN ?? 30));
        const startedAt = meta?.rebuild_started_at ? new Date(meta.rebuild_started_at).getTime() : 0;
        if (startedAt && Date.now() - startedAt < waitMin * 60_000) {
          this.log.warn(`search rebuild skipped at boot: one started ${Math.round((Date.now() - startedAt) / 60_000)} min ago did not finish; the next try is ${waitMin} min after it started`);
          return;
        }
        await this.rebuild();
      } else if (this.meili) await this.syncMeiliFromIndex();
    } catch (e) {
      this.log.warn(`boot rebuild failed: ${(e as Error).message}`);
    }
  }

  /** Re-creates the whole index from the source collections. */
  async rebuild(): Promise<{ indexed: number }> {
    const started = new Date();
    let indexed = 0;
    // Marks the start: if the process or mongod dies before the end, the boot of the next process sees it (bootRebuild) and does not start another one at once.
    await this.conn.collection(META).updateOne({ _id: 'search' as any }, { $set: { rebuild_started_at: started } }, { upsert: true }).catch(() => null);
    for (const source of SEARCH_SOURCES) {
      const cursor = this.conn.collection(source).find(sourceFilter(source) as any);
      let batch: SearchDocument[] = [];
      for await (const raw of cursor) {
        const doc = toSearchDocument(source, raw);
        if (doc) batch.push(doc);
        if (batch.length >= BATCH) { indexed += await this.write(batch, true); batch = []; }
      }
      if (batch.length) indexed += await this.write(batch, true);
    }
    // Anything not rewritten by this run is no longer searchable.
    const stale = await this.index.find({ indexed_at: { $lt: started } }, { projection: { key: 1 } }).toArray();
    if (stale.length) {
      await this.index.deleteMany({ indexed_at: { $lt: started } });
      await this.meiliCall((m) => m.remove(stale.map((s: any) => s.key)));
    }
    await this.conn.collection(META).updateOne({ _id: 'search' as any }, { $set: { version: INDEX_VERSION, rebuilt_at: new Date(), indexed }, $unset: { rebuild_started_at: '' } }, { upsert: true });
    this.schedulePurge();
    this.log.log(`search index rebuilt: ${indexed} documents`);
    return { indexed };
  }

  /**
   * 14.8: a catalogue write changes what the suggestions (and the search) answer, so the edge copies tagged `search` are
   * purged. Every write reaches here through the change stream (or the rebuild), whichever process made it; writes in one
   * burst share one purge 500 ms later. A purge failure is logged and never fails the sync.
   */
  private schedulePurge(): void {
    if (!this.purgeBus || this.purgeTimer) return;
    this.purgeTimer = setTimeout(() => {
      this.purgeTimer = null;
      this.purgeBus!.purge([SEARCH_CACHE_TAG]).catch((e: any) => this.log.warn(`purge search failed: ${e?.message || e}`));
    }, 500);
    this.purgeTimer.unref?.();
  }

  /** `paced`: a bulk write (the rebuild) waits for the engine to apply each batch; a single change is sent and forgotten. */
  private async write(docs: SearchDocument[], paced = false): Promise<number> {
    const now = new Date();
    await this.index.bulkWrite(docs.map((d) => ({ replaceOne: { filter: { key: d.key }, replacement: { ...d, indexed_at: now }, upsert: true } })), { ordered: false });
    await this.meiliCall((m) => (paced ? m.upsertAndWait(docs) : m.upsert(docs)));
    return docs.length;
  }

  private syncingMeili = false;

  /**
   * Boot sync of the engine from the MongoDB index. It used to push the WHOLE index on every worker start, whatever the engine held and however
   * busy it was; a worker that restarts often (or an engine that is killed while it works) then piled one full re-index on top of another in the
   * engine's persisted task queue. Now: nothing is sent while the engine still has work queued, nothing when it already holds every document, and
   * otherwise the batches go one at a time, each waited for.
   */
  private async syncMeiliFromIndex() {
    if (!this.meili || this.syncingMeili) return;
    this.syncingMeili = true;
    try {
      const wanted = await this.index.countDocuments({});
      let state: { documents: number | null; backlog: number };
      try {
        state = await this.meili.state();
      } catch (e) {
        this.log.warn(`meilisearch boot sync skipped, state unreadable: ${(e as Error).message}`);
        return;
      }
      if (state.backlog > 0) { this.log.warn(`meilisearch has ${state.backlog} task(s) waiting or running: no full sync added on top`); return; }
      if (state.documents === wanted) { this.log.log(`meilisearch already holds all ${wanted} documents: boot sync skipped`); return; }
      this.log.log(`meilisearch holds ${state.documents ?? 'no index'} of ${wanted} documents: syncing, one batch at a time`);
      const cursor = this.index.find({}, { projection: { _id: 0, indexed_at: 0 } });
      let batch: SearchDocument[] = [];
      let sent = 0;
      for await (const d of cursor) {
        batch.push(d as unknown as SearchDocument);
        if (batch.length >= BATCH) {
          if (!(await this.meiliCall((m) => m.upsertAndWait(batch)))) { this.log.warn(`meilisearch sync stopped after ${sent} documents (the engine did not take a batch)`); return; }
          sent += batch.length; batch = [];
        }
      }
      if (batch.length && (await this.meiliCall((m) => m.upsertAndWait(batch)))) sent += batch.length;
      this.log.log(`meilisearch sync done: ${sent} documents sent`);
    } finally {
      this.syncingMeili = false;
    }
  }

  /** Meilisearch is a mirror: a failure is logged and the MongoDB index stays correct. */
  private async meiliCall(fn: (m: MeiliClient) => Promise<unknown>): Promise<boolean> {
    if (!this.meili) return false;
    try {
      if (!this.meiliReady) { await this.meili.ensureIndex(); this.meiliReady = true; }
      await fn(this.meili);
      return true;
    } catch (e) {
      this.meiliReady = false;
      this.log.warn(`meilisearch: ${(e as Error).message}`);
      return false;
    }
  }

  /** Applies one source record (after a change): upsert when searchable, remove otherwise. */
  async applyChange(source: SearchSource, _id: unknown, raw: any | null) {
    const src = `${source}:${String(_id)}`;
    const doc = raw ? toSearchDocument(source, raw) : null;
    const old = await this.index.find({ src }, { projection: { key: 1 } }).toArray();
    const gone = old.map((o: any) => o.key).filter((k: string) => k !== doc?.key);
    if (gone.length) {
      await this.index.deleteMany({ key: { $in: gone } });
      await this.meiliCall((m) => m.remove(gone));
    }
    if (doc) await this.write([doc]);
    if (doc || gone.length) this.schedulePurge();
  }

  private watch() {
    if (this.stopped) return;
    try {
      const pipeline = [{ $match: { 'ns.coll': { $in: [...SEARCH_SOURCES] } } }];
      const stream = this.conn.watch(pipeline, { fullDocument: 'updateLookup' });
      this.stream = stream;
      stream.on('change', (ev: any) => {
        const source = ev?.ns?.coll as SearchSource;
        const _id = ev?.documentKey?._id;
        if (!source || _id === undefined) return;
        this.applyChange(source, _id, ev.operationType === 'delete' ? null : ev.fullDocument ?? null)
          .catch((e) => this.log.warn(`search sync ${source}: ${(e as Error).message}`));
      });
      // a stream that is closed by the server (a mongod restart) without an error event is not reopened by the error handler below
      stream.on('close', () => {
        if (this.stopped || this.stream !== stream || this.retry) return;
        this.stream = null;
        this.retry = setTimeout(() => { this.retry = null; this.watch(); }, 5000);
        this.retry.unref?.();
      });
      stream.on('error', (e: Error) => {
        void stream.close().catch(() => null);
        this.stream = null;
        if (/replica set|change stream|not supported|\$changeStream/i.test(e.message)) {
          this.log.warn('change streams unavailable: search sync polls every 30 s');
          this.startPolling();
        } else if (!this.stopped) {
          this.retry = setTimeout(() => this.watch(), 5000);
          this.retry.unref?.();
        }
      });
    } catch {
      this.startPolling();
    }
  }

  /** Fallback without a replica set: re-applies the records changed since the last poll. */
  private startPolling() {
    if (this.poller || this.stopped) return;
    this.poller = setInterval(() => { void this.pollOnce(); }, 30_000);
    this.poller.unref?.();
  }

  private async pollOnce() {
    const since = this.lastPoll;
    this.lastPoll = new Date();
    for (const source of SEARCH_SOURCES) {
      const rows = await this.conn.collection(source).find({ $or: [{ updatedAt: { $gte: since } }, { updated_at: { $gte: since } }] } as any).limit(5000).toArray().catch(() => []);
      for (const raw of rows) await this.applyChange(source, raw._id, raw).catch(() => null);
    }
  }

  /**
   * The request market's catalogue registration scopes for the types being answered, resolved at
   * query time from `catalogue_registrations` (the same db-only resolver the entity graph and
   * ai-commerce reads use — no DI change, and a registration change answers on the next search
   * with no reindex). Same empty rules as every catalogue read: no request context or an empty
   * launch-market set leaves the type unscoped (correct-market rows never vanish); an empty
   * non-launch set offers nothing. A registration read failure never leaks across markets: a
   * non-launch market fails closed to offering nothing, the launch market keeps its legacy read.
   */
  private async catalogueScopes(types: SearchType[]): Promise<CatalogueSearchScopes> {
    const marketId = currentMarketContext()?.market_id;
    if (!marketId) return {};
    const kinds = [...new Set(types.map((t) => CATALOGUE_SEARCH_KINDS[t]).filter(Boolean))] as string[];
    const byKind = new Map<string, ReadonlySet<string> | null>();
    await Promise.all(kinds.map(async (kind) => {
      try {
        const scope = await resolveCatalogueContextScopeFromDb(this.conn as never, kind as never);
        byKind.set(kind, scope ? new Set(scope.concept_ids.map(String)) : null);
      } catch (e) {
        this.log.warn(`catalogue registration scope (${kind}) unreadable: ${(e as Error).message}`);
        byKind.set(kind, marketId === 'SA' ? null : new Set<string>());
      }
    }));
    const scopes: CatalogueSearchScopes = {};
    for (const t of types) {
      const kind = CATALOGUE_SEARCH_KINDS[t];
      if (kind) scopes[t] = byKind.get(kind) ?? null;
    }
    return scopes;
  }

  /** True when any catalogue type is really scoped, so engine windows widen before the belt filter. */
  private static anyScoped(scopes: CatalogueSearchScopes): boolean {
    return Object.values(scopes).some((offered) => offered);
  }

  // ── Queries ─────────────────────────────────────────────────────────────────────────────────

  async search(q: string, opts: { section?: SearchSection; locale?: SearchLocale; limit?: number; refine?: SearchRefine }) {
    const locale = opts.locale || 'ar';
    const query = normalizeSearchText(q || '').slice(0, 120);
    const types = opts.section ? SECTION_TYPES[opts.section] : SEARCH_TYPES;
    const limit = Math.min(Math.max(opts.limit || (opts.section ? 20 : 5), 1), 50);
    // A sort or a price/sale filter works on a window larger than the page, so the page is the best of the whole window.
    const fetchLimit = hasRefine(opts.refine) ? 50 : limit;
    if (!query) return opts.section ? { query, section: opts.section, engine: 'none', items: [] } : { query, engine: 'none', groups: [] };

    // Doctor and article documents are market-bound (their collections are market-stamped);
    // catalogue documents are registration-scoped to the request market's offered concepts.
    // No request context keeps today's global read, as the other market-scope families do.
    const marketId = currentMarketContext()?.market_id;
    const scopes = await this.catalogueScopes(types);
    let engine: 'meilisearch' | 'mongo' = 'mongo';
    let byType: Record<string, SearchItem[]> | null = null;
    if (this.meili) {
      try {
        // The engine cannot filter by a registration set, so a scoped read fetches the widest
        // page window and the belt below drops cross-market hits before the page is cut.
        const hits = await this.meili.search(query, types, SearchService.anyScoped(scopes) ? 50 : fetchLimit, [`names.${locale}`], marketId);
        byType = Object.fromEntries(Object.entries(hits).map(([t, list]) => [t, list
          // Belt over the engine filter: a hit indexed before market_id existed (or by an older
          // writer) must still never cross the market boundary, and a catalogue hit the request
          // market does not offer is dropped the same way.
          .filter((h) => searchDocVisibleInMarket(h, marketId) && searchDocCatalogueVisible(h, scopes))
          .map((h) => this.toItem(h, locale, (h._formatted as any)?.names?.[locale], marketId))]));
        engine = 'meilisearch';
      } catch (e) {
        this.log.warn(`meilisearch query failed, answering from MongoDB: ${(e as Error).message}`);
      }
    }
    if (!byType) byType = await this.mongoSearch(query, types, fetchLimit, locale, marketId, scopes);
    byType = Object.fromEntries(Object.entries(byType).map(([t, list]) => [t, opts.section ? list : refineItems(list, opts.refine).slice(0, limit)]));

    if (opts.section) {
      // One section: its types merged, in relevance order within each type and type order across them.
      const items = refineItems(types.flatMap((t) => byType![t] || []), opts.refine).slice(0, limit);
      return { query, section: opts.section, engine, items };
    }
    const groups = types
      .map((t) => ({ type: t, section: (byType![t]?.[0]?.section) ?? null, items: byType![t] || [] }))
      .filter((g) => g.items.length > 0);
    return { query, engine, groups };
  }

  /**
   * The ids a catalogue list's search box matches (labs, scans, nursing services), best match first, from the SAME engine as the home search: Meilisearch with typo tolerance and the
   * Arabic / English synonyms (سكر تراكمي = HbA1c, صورة دم = CBC, سونار = ultrasound, رنين = MRI), or the search index in MongoDB when Meilisearch is off or fails.
   * `null` = the engine could not answer or found nothing: the caller keeps its own text match, so a list never gets worse than it was.
   */
  async matchIds(q: string, types: SearchType[], limit = 60): Promise<string[] | null> {
    const query = normalizeSearchText(q || '').slice(0, 120);
    if (!query || !types.length) return null;
    const marketId = currentMarketContext()?.market_id;
    const scopes = await this.catalogueScopes(types);
    try {
      let byType: Record<string, SearchItem[]> | null = null;
      if (this.meili) {
        try {
          const hits = await this.meili.search(query, types, SearchService.anyScoped(scopes) ? 200 : limit, [], marketId);
          byType = Object.fromEntries(Object.entries(hits).map(([t, list]) => [t, list
            .filter((h) => searchDocVisibleInMarket(h, marketId) && searchDocCatalogueVisible(h, scopes))
            .map((h) => this.toItem(h, 'ar', undefined, marketId))]));
        } catch (e) {
          this.log.warn(`meilisearch query failed, answering from MongoDB: ${(e as Error).message}`);
        }
      }
      if (!byType) byType = await this.mongoSearch(query, types, limit, 'ar', marketId, scopes);
      const ids = types.flatMap((t) => (byType![t] || []).slice(0, limit).map((i) => i.id));
      return ids.length ? [...new Set(ids)] : null;
    } catch (e) {
      this.log.warn(`catalogue search failed, the list keeps its own match: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * Instant suggestions while typing (plan 17.3, issue 1544). Ranking, best first: a name that starts with the typed
   * text; a name where a later word starts with it; a name that holds it inside a word (the bounded second query, only
   * when the first tiers are short of the limit); then popularity, then the shorter name. Each suggestion carries the
   * ranges of the matched text in the name shown (`highlights`). The name is matched in every locale the index stores,
   * and in the other searchable text (ingredient, alternative names, synonyms).
   * Meilisearch (prefix search, typo tolerance) answers when it is configured; MongoDB answers when it is not or fails.
   * Only the governed, approved items are indexed (sourceFilter), so nothing in medical review is suggested.
   * Arabic script starts from the first letter, other scripts from two.
   * The "search suggestions" kill switch answers `{ suggestions: [], disabled: true }`: the clients draw no dropdown.
   */
  async suggest(q: string, locale: SearchLocale = 'ar', scope: SuggestScope = {}): Promise<{ suggestions: SuggestItem[]; disabled?: true }> {
    if (await shouldDegrade('searchSuggestions', connectionFlagSource(this.conn))) return { suggestions: [], disabled: true };
    const query = normalizeSearchText(q || '').slice(0, 60);
    if (query.length < suggestMinLength(query)) return { suggestions: [] };

    const allowed = suggestTypes(scope);
    if (allowed && !allowed.length) return { suggestions: [] };   // a scope no type fits (a type outside the section): nothing, not everything
    const marketId = currentMarketContext()?.market_id;
    const scopes = await this.catalogueScopes(allowed ?? SEARCH_TYPES);
    const { rows: pool, fromMeili } = await this.suggestPool(query, allowed, marketId, scopes);
    const seen = new Set<string>();
    const candidates: Array<{ row: SuggestRow; judged: JudgedSuggestion }> = [];
    const collect = (rows: SuggestRow[], meili: boolean) => {
      for (const row of rows) {
        if (!row || seen.has(row.key)) continue;
      if (!searchDocVisibleInMarket(row, marketId) || !searchDocCatalogueVisible(row, scopes)) continue;   // a cross-market doctor/article or unoffered catalogue row is never suggested
        const judged = judgeSuggestion(row, query, locale, meili);
        if (!judged) continue;
        seen.add(row.key);
        candidates.push({ row, judged });
      }
    };
    collect(pool, fromMeili);
    // The inside-a-word tier: a second, bounded query, only when the first tiers cannot fill the list.
    if (candidates.filter((c) => c.judged.tier <= 4).length < SUGGEST_LIMIT) {
      collect(await this.suggestInfix(query, [...seen], allowed, marketId, scopes), false);
    }

    const ranked = candidates
      .map((c) => ({ ...c, boost: Number(c.row.boost) || 0, nameLength: c.judged.name.length }))
      .sort((a, b) => compareSuggestions({ tier: a.judged.tier, boost: a.boost, nameLength: a.nameLength, id: String(a.row.id) },
        { tier: b.judged.tier, boost: b.boost, nameLength: b.nameLength, id: String(b.row.id) }))
      .slice(0, SUGGEST_LIMIT);
    return {
      suggestions: ranked.map(({ row, judged }) => ({
        id: row.id,
        type: row.type,
        section: row.section ?? null,
        name: judged.name,
        name_locale: judged.name_locale,
        highlights: judged.highlights,
        slug: row.slug ?? null,
        code: row.code ?? null,
      })),
    };
  }

  /** The candidates of the first tiers: Meilisearch's prefix and typo-tolerant pool, or the MongoDB word-start pool. */
  private async suggestPool(query: string, allowed: SearchType[] | null, marketId: string | undefined, scopes: CatalogueSearchScopes): Promise<{ rows: SuggestRow[]; fromMeili: boolean }> {
    if (this.meili) {
      try {
        return { rows: await this.meili.suggest(query, SUGGEST_POOL, allowed, marketId), fromMeili: true };
      } catch (e) {
        this.log.warn(`meilisearch suggest failed, answering from MongoDB: ${(e as Error).message}`);
      }
    }
    // The projection (SUGGEST_PROJECTION) is the SuggestRow shape; the driver types the rows loosely.
    const catalogue = searchCatalogueMongoClause(scopes);
    const rows = (await this.index
      .find({ text: new RegExp(`(^| )${escapeRegex(query)}`), ...(allowed ? { type: { $in: allowed } } : {}), ...(marketId ? searchMarketMongoClause(marketId) : {}), ...(catalogue ? { $and: [catalogue] } : {}) }, { projection: SUGGEST_PROJECTION })
      .sort({ boost: -1 }).limit(SUGGEST_POOL).maxTimeMS(3000).toArray()) as unknown as SuggestRow[];
    return { rows, fromMeili: false };
  }

  /** The inside-a-word tier: names holding the text anywhere, popular first, bounded and time-limited. */
  private async suggestInfix(query: string, exclude: string[], allowed: SearchType[] | null, marketId: string | undefined, scopes: CatalogueSearchScopes): Promise<SuggestRow[]> {
    const catalogue = searchCatalogueMongoClause(scopes);
    return (await this.index
      .find({ key: { $nin: exclude }, text: new RegExp(escapeRegex(query)), ...(allowed ? { type: { $in: allowed } } : {}), ...(marketId ? searchMarketMongoClause(marketId) : {}), ...(catalogue ? { $and: [catalogue] } : {}) }, { projection: SUGGEST_PROJECTION })
      .sort({ boost: -1 }).limit(SUGGEST_INFIX_POOL).maxTimeMS(1500).toArray()) as unknown as SuggestRow[];
  }

  private async mongoSearch(query: string, types: SearchType[], limit: number, locale: SearchLocale, marketId: string | undefined, scopes: CatalogueSearchScopes): Promise<Record<string, SearchItem[]>> {
    const terms = [...new Set([query, ...expandMultilingualSearchTerms(query)])].filter(Boolean);
    const contains = { $or: terms.map((t) => ({ text: { $regex: escapeRegex(t) } })) };
    const out: Record<string, SearchItem[]> = {};
    await Promise.all(types.map(async (type) => {
      const offered = scopes[type];
      if (offered && offered.size === 0) { out[type] = []; return; }   // the market offers nothing of this type yet
      // $and, not a spread: `contains` already owns the top-level $or and must not be overwritten.
      const clauses = [
        ...(marketId ? [searchMarketMongoClause(marketId)] : []),
        ...(offered ? [{ id: { $in: [...offered] } }] : []),
      ];
      const market = clauses.length ? { $and: clauses } : {};
      let rows: any[] = await this.index.find({ type, ...contains, ...market }, { projection: { _id: 0 } }).limit(200).maxTimeMS(5000).toArray();
      if (!rows.length && query.replace(/\s+/g, '').length >= 4) {
        rows = await this.index.find({ type, text: { $regex: tolerantPattern(query) }, ...market }, { projection: { _id: 0 } }).limit(100).maxTimeMS(5000).toArray();
      }
      // the score of a row is worked out once (it splits and scans the row's text), not on every comparison of the sort
      const scored = rows.map((r) => ({ r, score: textScore(r, terms) + r.boost }));
      scored.sort((a, b) => b.score - a.score
        || Number(a.r.requires_prescription) - Number(b.r.requires_prescription)
        || String(a.r.id).localeCompare(String(b.r.id)));
      out[type] = scored.slice(0, limit).map(({ r }) => this.toItem(r, locale, undefined, marketId));
    }));
    return out;
  }

  private toItem(doc: SearchDocument, locale: SearchLocale, highlight?: unknown, marketId?: string | null): SearchItem {
    // A catalogue document's price is the launch market's concept price: a non-launch answer
    // carries no price claim rather than a relabelled one (searchDocPrice).
    const { price, old_price } = searchDocPrice(doc, marketId);
    return {
      id: doc.id,
      type: doc.type,
      section: doc.section,
      ...displayName(doc, locale),
      ...(typeof highlight === 'string' && highlight.includes('<mark>') ? { highlight } : {}),
      slug: doc.slug ?? null,
      price,
      old_price,
      discount_percent: old_price && price && old_price > price ? Math.round((1 - price / old_price) * 100) : 0,
      specialty: doc.specialty ?? null,
      code: doc.code ?? null,
      requires_prescription: doc.requires_prescription === true,
      online_exclusive: doc.online_exclusive === true,
    };
  }
}
