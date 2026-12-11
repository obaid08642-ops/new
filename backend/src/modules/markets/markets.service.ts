import { Injectable, Logger, NotFoundException, OnModuleInit, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Market, MarketConfigRow, MarketConfigRowDocument, MarketDocument, Operator, OperatorDocument } from './markets.schema';
import { MarketConfig, MarketInfo, OperatorInfo } from './market-config.types';
import { validateMarketConfig } from './market-config.validate';
import { SA_CONFIG_V1, SA_MARKET, SA_MARKET_ID, SA_OPERATOR } from './sa-market.seed';
import { BH_CONFIG_V1, BH_MARKET, BH_MARKET_ID, BH_OPERATOR, registerBhInternalTest } from './test-markets/bh-internal-test';
import { EG_CONFIG_V1, EG_MARKET, EG_OPERATOR } from './eg-market.seed';
import { registerEgyptMarketData } from './eg-market.data';
import { applyRegistrationBackfill } from './catalogue/catalogue-backfill';

/** Run id of the BH catalogue-registration seed: its rows carry `created_by: backfill:<this id>`, so the ops rollback removes exactly them. */
const BH_REGISTRATION_SEED_RUN = 'bh-seed-v1';

export interface ConfigVersion { version: number; effective_from: Date; config: MarketConfig }
export interface ResolvedMarketConfig { market_id: string; version: number; config: MarketConfig }

/** The row in force at `at`: highest version that is active and already effective. Pure. */
export function pickActiveVersion(rows: ConfigVersion[], at: Date): ConfigVersion | null {
  const live = rows.filter((r) => r.effective_from.getTime() <= at.getTime());
  if (live.length === 0) return null;
  return live.reduce((a, b) => (b.version > a.version ? b : a));
}

const TTL_MS = 60_000;

/** The ONE reader for market-varying values. Step 1: nothing calls it yet; step 2 moves the constants behind it. */
@Injectable()
export class MarketsService implements OnModuleInit {
  private readonly log = new Logger(MarketsService.name);
  private cache = new Map<string, { at: number; value: ResolvedMarketConfig }>();

  constructor(
    @InjectModel(Market.name) private readonly markets: Model<MarketDocument>,
    @InjectModel(Operator.name) private readonly operators: Model<OperatorDocument>,
    @InjectModel(MarketConfigRow.name) private readonly configs: Model<MarketConfigRowDocument>,
  ) {}

  /** Idempotent: inserts the SA operator, market and config v1 only when missing. Never overwrites. */
  async onModuleInit(): Promise<void> {
    try { await this.seedSaudi(); } catch (err) { this.log.warn(`SA market seed skipped: ${(err as Error).message}`); }
    try { await this.seedEgyptDraft(); } catch (err) { this.log.warn(`EG draft market seed skipped: ${(err as Error).message}`); }
    if (process.env.MARKETS_INTERNAL_TEST === 'yes') {
      try { await this.seedInternalTestMarkets(); } catch (err) { this.log.warn(`internal test market seed skipped: ${(err as Error).message}`); }
    }
  }

  /** Internal test market BH (test and staging only; env MARKETS_INTERNAL_TEST=yes). Idempotent, never overwrites; registers its plugins/data. */
  async seedInternalTestMarkets(): Promise<void> {
    registerBhInternalTest();
    await this.operators.updateOne({ id: BH_OPERATOR.id }, { $setOnInsert: BH_OPERATOR }, { upsert: true });
    await this.markets.updateOne({ id: BH_MARKET.id }, { $setOnInsert: BH_MARKET }, { upsert: true });
    await this.configs.updateOne(
      { market_id: BH_MARKET.id, version: 1 },
      { $setOnInsert: { market_id: BH_MARKET.id, version: 1, effective_from: new Date(0), status: 'active', config: BH_CONFIG_V1, created_by: 'seed' } },
      { upsert: true },
    );
    await this.seedBhCatalogueRegistrations();
  }

  /**
   * BH catalogue registrations (M-09, F-15): every existing global concept is registered for BH through the same
   * parameterised backfill that seeds the launch market, so BH catalogue reads are market-scoped from birth
   * (M-01/M-02) instead of silently empty. Idempotent — the backfill only ever inserts — and a later retire is
   * never undone. The local code each row carries is the concept's own code field: no Bahraini regulator code
   * exists in this pack, and none is invented (real regulator data is programme item E-09).
   */
  private async seedBhCatalogueRegistrations(): Promise<void> {
    const db = this.markets.db?.db;
    if (!db) { this.log.warn('BH catalogue registration seed skipped: database handle not available'); return; }
    await applyRegistrationBackfill(db, BH_MARKET_ID, { runId: BH_REGISTRATION_SEED_RUN });
  }

  /** Egypt as a DRAFT market (owner 2026-12-10): row/config/plugins seeded idempotently; middleware refuses draft, so no Egypt traffic until the governed pilot flip. Never overwrites an existing row/config (activation edits are ops acts). */
  async seedEgyptDraft(): Promise<void> {
    registerEgyptMarketData();
    await this.operators.updateOne({ id: EG_OPERATOR.id }, { $setOnInsert: EG_OPERATOR }, { upsert: true });
    await this.markets.updateOne({ id: EG_MARKET.id }, { $setOnInsert: EG_MARKET }, { upsert: true });
    await this.configs.updateOne(
      { market_id: EG_MARKET.id, version: 1 },
      { $setOnInsert: { market_id: EG_MARKET.id, version: 1, effective_from: new Date(0), status: 'active', config: EG_CONFIG_V1, created_by: 'seed' } },
      { upsert: true },
    );
  }

  async seedSaudi(): Promise<void> {
    await this.operators.updateOne({ id: SA_OPERATOR.id }, { $setOnInsert: SA_OPERATOR }, { upsert: true });
    await this.markets.updateOne({ id: SA_MARKET.id }, { $setOnInsert: SA_MARKET }, { upsert: true });
    await this.configs.updateOne(
      { market_id: SA_MARKET_ID, version: 1 },
      { $setOnInsert: { market_id: SA_MARKET_ID, version: 1, effective_from: new Date(0), status: 'active', config: SA_CONFIG_V1, created_by: 'seed' } },
      { upsert: true },
    );
  }

  /** The operator row behind a market (legal identity for launch readiness); null when unseeded. SA falls back to its seed, like getMarket. */
  async getOperator(id: string): Promise<OperatorInfo | null> {
    const row = await this.operators.findOne({ id }).lean<OperatorInfo | null>();
    if (row) return { id: row.id, legal_name: row.legal_name ?? null, tax_registration: row.tax_registration ?? null };
    return id === SA_OPERATOR.id ? { ...SA_OPERATOR } : null;
  }

  private marketCache = new Map<string, { at: number; value: MarketInfo | null }>();

  /**
   * Every market in the store (the M-06 admin console read). Unlike the request path, this lists
   * DRAFT and suspended markets too — the console exists to see them before they are served.
   * SA is always present, as in getMarket: an unseeded store still knows the launch market.
   * Read straight from the store (no cache): the console is low-frequency and must not serve a
   * stale list after a seed or publish. Order: the launch market first, then by id.
   */
  async listMarkets(): Promise<MarketInfo[]> {
    const rows = await this.markets.find({}).lean<MarketInfo[]>();
    const out = rows.map((m) => ({ id: m.id, country: m.country, operator_id: m.operator_id, status: m.status }));
    if (!out.some((m) => m.id === SA_MARKET_ID)) out.push({ ...SA_MARKET });
    return out.sort((a, b) => (a.id === SA_MARKET_ID ? -1 : b.id === SA_MARKET_ID ? 1 : a.id.localeCompare(b.id)));
  }

  private servedCache: { at: number; value: ReadonlySet<string> } | null = null;

  /** Ids of markets currently served (pilot/live/internal_test), cached 60 s for the request path. SA is always served. */
  async servedMarketIds(): Promise<ReadonlySet<string>> {
    if (this.servedCache && Date.now() - this.servedCache.at < TTL_MS) return this.servedCache.value;
    const rows = await this.listMarkets();
    const value: ReadonlySet<string> = new Set(rows.filter((m) => m.status === 'pilot' || m.status === 'live' || m.status === 'internal_test').map((m) => m.id));
    this.servedCache = { at: Date.now(), value };
    return value;
  }

  /** Hot path (the middleware calls it per request): positive and not-found answers are both cached for 60 s, so N requests = 1 read. */
  async getMarket(id: string): Promise<MarketInfo> {
    const hit = this.marketCache.get(id);
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.value) return hit.value;
      throw new NotFoundException('market_not_found');
    }
    const m = await this.markets.findOne({ id }).lean<MarketInfo | null>();
    let value: MarketInfo | null;
    if (m) value = { id: m.id, country: m.country, operator_id: m.operator_id, status: m.status };
    else if (id === SA_MARKET_ID) value = SA_MARKET; // DB not seeded yet (fresh test DB): SA is always known
    else value = null;
    this.marketCache.set(id, { at: Date.now(), value });
    if (!value) throw new NotFoundException('market_not_found');
    return value;
  }

  /** `at` omitted = "now" (cached for 60 s). An explicit `at` (past or future) always reads the database and never touches the cache. */
  async getConfig(marketId: string = SA_MARKET_ID, at?: Date): Promise<ResolvedMarketConfig> {
    const hit = at ? undefined : this.cache.get(marketId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const rows = await this.configs.find({ market_id: marketId, status: 'active' }).lean<ConfigVersion[]>();
    const picked = pickActiveVersion(rows, at ?? new Date());
    let value: ResolvedMarketConfig;
    if (picked) value = { market_id: marketId, version: picked.version, config: picked.config };
    else if (marketId === SA_MARKET_ID) value = { market_id: SA_MARKET_ID, version: 1, config: SA_CONFIG_V1 };
    else throw new NotFoundException('market_config_not_found');
    if (!at) this.cache.set(marketId, { at: Date.now(), value });
    return value;
  }

  /** Publishes the next version after validation. Rows are never edited. */
  async publishConfig(marketId: string, config: MarketConfig, effectiveFrom: Date, by: string): Promise<number> {
    const problems = validateMarketConfig(config);
    if (problems.length) throw new BadRequestException({ code: 'market_config_invalid', problems });
    await this.getMarket(marketId);
    const last = await this.configs.findOne({ market_id: marketId }).sort({ version: -1 }).lean<{ version: number } | null>();
    const version = (last?.version ?? 0) + 1;
    await this.configs.create({ market_id: marketId, version, effective_from: effectiveFrom, status: 'active', config, created_by: by });
    this.cache.delete(marketId);
    return version;
  }
}
