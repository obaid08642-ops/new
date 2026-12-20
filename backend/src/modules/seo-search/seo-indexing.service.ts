import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Connection } from 'mongoose';
import { IndexNowService } from './indexnow.service';
import {
  PUBLIC_ENTITY_COLLECTIONS, PublicEntityType, publicCitySlugs, publicUrlsFor,
} from './seo-public-urls';
import { isOfferedForSeo, offeredConceptIdsForSeo } from './seo-market-scope';
import type { CatalogueKind } from '../markets/catalogue/catalogue-registration.schema';

/** Types whose pages depend on the list of public cities. */
const CITY_TYPES: PublicEntityType[] = ['lab_service'];
const SWEEP_TYPES: PublicEntityType[] = ['medicine', 'doctor', 'pharmacy', 'facility', 'article', 'lab_service', 'radiology_service', 'home_care_service', 'condition'];
/** One cursor page of the sweep. Paging continues until the type is drained — this is a page size, not a cap. */
const SWEEP_PAGE_SIZE = 2000;
/**
 * Bound on rows one sweep run processes, so a bulk import cannot hold the
 * lease (or the process) indefinitely. Rows past the bound are NOT dropped:
 * the per-type cursor is persisted and `last_run` does not advance, so the
 * next sweep resumes exactly where this one stopped.
 */
const SWEEP_MAX_ROWS_PER_RUN = 100_000;
const INDEXNOW_BATCH = 10_000;
/** Coalescing window for governed events: flush after this long, or at a full IndexNow batch. */
const COALESCE_WINDOW_MS = 2_000;

/**
 * Entity types that are catalogue concepts with a registration kind. Their
 * IndexNow URLs are built only when the concept is offered in the SEO
 * surface's market (seo-market-scope.ts): a concept offered only in another
 * market must never be pinged as a launch-market page. Doctors, facilities,
 * pharmacies, articles and conditions have no registration kind yet and are
 * unchanged. Removal ordering: to ping a removal, retire the registration
 * AFTER the removal event has been pinged, or the fail-closed check will
 * (correctly, for a never-offered item) skip it.
 */
const KIND_BY_TYPE: Partial<Record<PublicEntityType, CatalogueKind>> = {
  medicine: 'medicine',
  lab_service: 'lab_test',
  radiology_service: 'radiology_service',
  home_care_service: 'nursing_service',
};

interface SweepCursor { updated_at: Date; id: string }

/**
 * Tells IndexNow (Bing, Yandex, Seznam, Naver; Google reads the sitemaps) about every public URL
 * of an entity, in all six locales, the moment it is added, changed or removed. A removed entity
 * is pinged too: the crawler then sees its pages answer 404 and drops them.
 *
 * Events cover the governed decisions (catalog.publication.projected, provider approval /
 * suspension, catalog service approval, article changes). Event URLs are coalesced for a short
 * window and submitted in 10,000-URL batches, so a bulk approval is a handful of requests, not
 * one POST per entity. A sweep every 10 minutes also pings anything whose updatedAt moved since
 * the last sweep, for writers that emit no event; it pages by (updatedAt, id) cursor until
 * drained and never advances `last_run` past unprocessed rows.
 */
@Injectable()
export class SeoIndexingService {
  private readonly logger = new Logger(SeoIndexingService.name);
  private citiesCache: { at: number; cities: string[] } | null = null;
  private pendingUrls = new Set<string>();
  private flushTimer: NodeJS.Timeout | null = null;
  private lastSubmitAt = 0;

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly indexNow: IndexNowService,
  ) {}

  private async cities(): Promise<string[]> {
    if (this.citiesCache && Date.now() - this.citiesCache.at < 3600_000) return this.citiesCache.cities;
    const cities = await publicCitySlugs(this.conn);
    this.citiesCache = { at: Date.now(), cities };
    return cities;
  }

  private async load(type: PublicEntityType, id: string): Promise<Record<string, any> | null> {
    const col = this.conn.collection(PUBLIC_ENTITY_COLLECTIONS[type]);
    if (type === 'condition') return col.findOne({ $or: [{ id: { $eq: id } }, { code: { $eq: id } }] });
    return col.findOne({ id: { $eq: id } });
  }

  /** A provider event names a profile id, a user id or an account id; resolve the profile. */
  async resolveProvider(providerId: string): Promise<{ type: PublicEntityType; entity: Record<string, any> } | null> {
    const p: any = await this.conn.collection('provider_profiles').findOne({
      $or: [{ id: { $eq: providerId } }, { account_id: { $eq: providerId } }, { user_id: { $eq: providerId } }],
    });
    if (p?.type === 'doctor') return { type: 'doctor', entity: p };
    if (p?.type === 'pharmacy') return { type: 'pharmacy', entity: p };
    const f: any = await this.conn.collection('facilities').findOne({ id: { $eq: providerId } });
    return f ? { type: 'facility', entity: f } : null;
  }

  async urlsFor(type: PublicEntityType, entity: Record<string, any>): Promise<string[]> {
    return publicUrlsFor(type, entity, CITY_TYPES.includes(type) ? await this.cities() : []);
  }

  /**
   * Queue URLs for the next coalesced submission. Flushes immediately at a
   * full IndexNow batch; otherwise after COALESCE_WINDOW_MS. The queue is
   * in-memory and best-effort like the rest of IndexNow: a process restart
   * inside the window loses the ping, and the 10-minute sweep re-pings
   * anything whose updatedAt moved, so nothing is silently lost for good.
   */
  private async enqueue(urls: string[]): Promise<void> {
    // Leading edge: a lone governed event submits at once, exactly as
    // before; events arriving inside the coalescing window after a
    // submission (a bulk approval) queue and flush together in batches.
    if (!this.pendingUrls.size && Date.now() - this.lastSubmitAt >= COALESCE_WINDOW_MS) {
      for (const u of urls) this.pendingUrls.add(u);
      await this.flushQueue();
      return;
    }
    for (const u of urls) this.pendingUrls.add(u);
    if (this.pendingUrls.size >= INDEXNOW_BATCH) {
      void this.flushQueue();
      return;
    }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => { void this.flushQueue(); }, COALESCE_WINDOW_MS);
      this.flushTimer.unref?.();
    }
  }

  /** Submit everything queued. Never throws: indexing is best effort. */
  async flushQueue(): Promise<{ submitted: number }> {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (!this.pendingUrls.size) return { submitted: 0 };
    const urls = [...this.pendingUrls];
    this.pendingUrls.clear();
    this.lastSubmitAt = Date.now();
    let submitted = 0;
    for (let i = 0; i < urls.length; i += INDEXNOW_BATCH) {
      const batch = urls.slice(i, i + INDEXNOW_BATCH);
      // A degraded IndexNow client (sync throw or non-promise return) must
      // never crash the caller — normalize before awaiting (P13-R15).
      await Promise.resolve()
        .then(() => this.indexNow.submitUrls(batch))
        .catch(() => null);
      submitted += batch.length;
    }
    return { submitted };
  }

  /**
   * Ping the six-locale URLs of one entity (coalesced with other governed
   * events in the same window). Never throws: indexing is best effort.
   * `submitted` counts URLs queued for submission.
   */
  async notifyEntity(type: PublicEntityType, idOrEntity: string | Record<string, any>, reason: string) {
    try {
      const entity = typeof idOrEntity === 'string' ? await this.load(type, idOrEntity) : idOrEntity;
      if (!entity) return { submitted: 0 };
      const kind = KIND_BY_TYPE[type];
      if (kind && !(await isOfferedForSeo(this.conn as never, kind, String(entity.id ?? '')))) {
        this.logger.log(`indexnow ${reason} ${type}:${entity.id ?? entity.code} skipped: not offered in the SEO surface market`);
        return { submitted: 0, skipped: 'not_offered_in_surface_market' };
      }
      const urls = await this.urlsFor(type, entity);
      if (!urls.length) return { submitted: 0 };
      await this.enqueue(urls);
      this.logger.log(`indexnow ${reason} ${type}:${entity.id ?? entity.code} urls=${urls.length} queued`);
      return { submitted: urls.length, queued: true };
    } catch (e: any) {
      this.logger.warn(`indexnow ${reason} ${type} failed: ${e?.message}`);
      return { submitted: 0 };
    }
  }

  async notifyProvider(providerId: string, reason: string) {
    try {
      const hit = await this.resolveProvider(providerId);
      return hit ? this.notifyEntity(hit.type, hit.entity, reason) : { submitted: 0 };
    } catch {
      return { submitted: 0 };
    }
  }

  /**
   * Safety net: every 10 minutes, ping the URLs of anything whose updatedAt moved since the last
   * sweep. One worker at a time (a lease in indexnow_state). Each type is paged by an
   * (updatedAt, id) cursor until drained — there is no per-type cap that silently drops rows,
   * and `last_run` advances only when every type drained; otherwise the cursors persist and the
   * next sweep resumes where this one stopped.
   */
  @Cron('*/10 * * * *', { timeZone: 'UTC' })
  async sweep(now = new Date()) {
    const state = this.conn.collection('indexnow_state');
    const lease = await state.findOneAndUpdate(
      { _id: 'sweep' as any, $or: [{ lease_until: { $lt: now } }, { lease_until: { $exists: false } }] },
      { $set: { lease_until: new Date(now.getTime() + 9 * 60_000) } },
      { upsert: false, returnDocument: 'before' },
    ).catch(() => null);
    let since: Date;
    let cursors: Partial<Record<PublicEntityType, SweepCursor>> = {};
    if (lease) {
      since = lease.last_run ? new Date(lease.last_run) : new Date(now.getTime() - 10 * 60_000);
      const saved = (lease as Record<string, any>).sweep_cursors ?? {};
      for (const type of SWEEP_TYPES) {
        const c = saved[type];
        if (c?.updated_at) cursors[type] = { updated_at: new Date(c.updated_at), id: String(c.id ?? '') };
      }
    } else {
      // first run ever: create the state; a concurrent worker hits the unique _id and stops
      const created = await state.insertOne({ _id: 'sweep' as any, lease_until: new Date(now.getTime() + 9 * 60_000), last_run: null }).catch(() => null);
      if (!created) return { submitted: 0 };
      since = new Date(now.getTime() - 10 * 60_000);
    }

    let submitted = 0;
    let processed = 0;
    let drained = true;
    let buffer = new Set<string>();
    const flushBuffer = async () => {
      if (!buffer.size) return;
      const urls = [...buffer];
      buffer = new Set<string>();
      for (let i = 0; i < urls.length; i += INDEXNOW_BATCH) {
        const batch = urls.slice(i, i + INDEXNOW_BATCH);
        // P13-R15: a degraded IndexNow client must never crash the sweep.
        await Promise.resolve()
          .then(() => this.indexNow.submitUrls(batch))
          .catch(() => null);
        submitted += batch.length;
      }
    };

    for (const type of SWEEP_TYPES) {
      const kind = KIND_BY_TYPE[type];
      // Market scope for catalogue concepts, loaded once per type per sweep.
      let offered: Set<string> | null = null;
      if (kind) {
        try {
          offered = new Set(await offeredConceptIdsForSeo(this.conn as never, kind));
        } catch {
          // A failed registrations read must not advance the cursor past
          // rows it could not scope: stop here, resume next sweep.
          drained = false;
          break;
        }
      }
      let cursor = cursors[type];
      for (;;) {
        if (processed >= SWEEP_MAX_ROWS_PER_RUN) { drained = false; break; }
        const filter: Record<string, unknown> = { updatedAt: { $gt: since, $lte: now } };
        if (type === 'doctor') filter.type = 'doctor';
        if (type === 'pharmacy') filter.type = 'pharmacy';
        if (cursor) {
          filter.$or = [
            { updatedAt: { $gt: cursor.updated_at, $lte: now } },
            { updatedAt: cursor.updated_at, id: { $gt: cursor.id } },
          ];
        }
        const rows: Array<Record<string, any>> = await this.conn
          .collection(PUBLIC_ENTITY_COLLECTIONS[type])
          .find(filter)
          .sort({ updatedAt: 1, id: 1 })
          .limit(SWEEP_PAGE_SIZE)
          .toArray()
          .catch(() => []);
        if (!rows.length) { delete cursors[type]; break; }
        for (const r of rows) {
          processed++;
          if (offered && !offered.has(String(r.id ?? ''))) continue;
          for (const u of await this.urlsFor(type, r)) buffer.add(u);
          if (buffer.size >= INDEXNOW_BATCH) await flushBuffer();
        }
        const last = rows[rows.length - 1];
        cursor = { updated_at: new Date(last.updatedAt), id: String(last.id ?? last.code ?? '') };
        cursors[type] = cursor;
        // Persist progress per page: a crash mid-sweep resumes from here.
        await state.updateOne(
          { _id: 'sweep' as any },
          { $set: { sweep_cursors: cursors } },
        ).catch(() => null);
        if (rows.length < SWEEP_PAGE_SIZE) { delete cursors[type]; break; }
      }
      if (!drained) break;
    }
    await flushBuffer();

    await state.updateOne(
      { _id: 'sweep' as any },
      {
        $set: drained
          ? { last_run: now, lease_until: new Date(0), last_count: submitted, sweep_cursors: {} }
          : { lease_until: new Date(0), last_count: submitted, sweep_cursors: cursors },
      },
    ).catch(() => null);
    return { submitted, drained };
  }
}
