import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Connection } from 'mongoose';
import { RedisService } from '../redis/redis.service';
import {
  DAILY_COLLECTION, RANK_COLLECTION, SERVICE_ID, SIGNAL_FIELD, dayKey, isBotUserAgent,
  type RankedVertical, type RankingSignal,
} from './catalogue-ranking';
import { recomputeCatalogueRanking, type Db } from './catalogue-ranking.recompute';
import { currentMarketContext } from '../markets/market-context';
import { resolveCatalogueContextScopeFromDb } from '../markets/catalogue/catalogue-market-scope';
import type { CatalogueKind } from '../markets/catalogue/catalogue-registration.schema';

const VERTICAL_KIND: Record<RankedVertical, CatalogueKind> = {
  lab: 'lab_test', radiology: 'radiology_service', nursing: 'nursing_service',
};

export interface SignalContext { ip?: string; userAgent?: string; sessionId?: string }
export interface SignalResult { counted: boolean; reason?: 'bot' | 'duplicate' | 'unknown_service' | 'invalid' }

/** Window in which one visitor counts once per service and signal. */
const DEDUPE_SECONDS = { view: 600, search: 300 } as const;

@Injectable()
export class CatalogueRankingService {
  private readonly logger = new Logger('CatalogueRankingService');
  constructor(
    @InjectConnection() private readonly conn: Connection,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private async bump(vertical: RankedVertical, serviceId: string, signal: RankingSignal, marketId?: string): Promise<void> {
    const stamp = marketId ? { market_id: marketId } : {};
    const match = marketId ? stamp : { market_id: { $exists: false } };
    await this.conn.collection(DAILY_COLLECTION).updateOne(
      { vertical, service_id: serviceId, day: dayKey(new Date()), ...match },
      { $inc: { [SIGNAL_FIELD[signal]]: 1 }, $setOnInsert: { vertical, service_id: serviceId, day: dayKey(new Date()), ...stamp } },
      { upsert: true },
    );
  }

  /**
   * The request market's offered ids for this vertical, or null when there is nothing
   * to scope by (no context, or launch market not configured yet — legacy counting).
   * An empty non-launch set offers nothing, exactly as the catalogue reads.
   */
  private async offeredScope(vertical: RankedVertical) {
    const db = this.conn.db;
    if (!db) return null;
    return resolveCatalogueContextScopeFromDb(
      { collection: (name: string) => db.collection(name) as never },
      VERTICAL_KIND[vertical],
    );
  }

  /** A signal from a browser or an app (view, search result opened). Bots, repeats and ids that are not in the catalogue are not counted. */
  async recordClientSignal(vertical: RankedVertical, serviceId: string, signal: 'view' | 'search', ctx: SignalContext): Promise<SignalResult> {
    if (!SERVICE_ID.test(serviceId)) return { counted: false, reason: 'invalid' };
    if (isBotUserAgent(ctx.userAgent)) return { counted: false, reason: 'bot' };
    const known = await this.conn.collection(RANK_COLLECTION[vertical]).findOne({ id: { $eq: serviceId }, is_deleted: { $ne: true } }, { projection: { _id: 1 } });
    if (!known) return { counted: false, reason: 'unknown_service' };
    // A signal counts only for a service the request market actually offers: an
    // Egypt-surface view of a Saudi-only service must not inflate its rank (and the
    // reverse). Answered as unknown_service, like a removed row.
    const scope = await this.offeredScope(vertical);
    if (scope && !scope.concept_ids.includes(serviceId)) return { counted: false, reason: 'unknown_service' };
    const marketId = currentMarketContext()?.market_id;
    if (this.redis) {
      // a salted hash of the visitor, kept in Redis for minutes only: nothing that identifies a person is stored
      // The visitor is the client address (as the trusted proxy chain resolves it) and the browser; the session id is the caller's own choice, so it only
      // stands in when no address is known. Rotating session ids therefore does not make one visitor count twice.
      const who = ctx.ip ? `ip:${ctx.ip}` : `session:${ctx.sessionId ?? ''}`;
      const secret = process.env.JWT_SECRET;
      if (!secret) throw new Error('JWT_SECRET is not configured');
      const visitor = createHash('sha256').update(`${secret}|${who}|${ctx.userAgent ?? ''}`).digest('hex').slice(0, 24);
      const key = `crk:${marketId ?? ''}:${vertical}:${serviceId}:${signal}:${visitor}`;
      if (await this.redis.exists(key)) return { counted: false, reason: 'duplicate' };
      await this.redis.set(key, '1', DEDUPE_SECONDS[signal]);
    }
    await this.bump(vertical, serviceId, signal, marketId);
    return { counted: true };
  }

  /** Counted by the server when a service is added to the cart: never fails the cart. */
  async recordCartAdd(vertical: RankedVertical, serviceId: string): Promise<void> {
    try {
      if (!SERVICE_ID.test(String(serviceId))) return;
      const scope = await this.offeredScope(vertical);
      if (scope && !scope.concept_ids.includes(serviceId)) return;
      await this.bump(vertical, serviceId, 'cart_add', currentMarketContext()?.market_id);
    } catch (e) {
      this.logger.warn(`cart add not counted: ${(e as Error).message}`);
    }
  }

  recompute(write = true, now: Date = new Date()) {
    return recomputeCatalogueRanking(this.conn.db as unknown as Db, write, now);
  }
}
