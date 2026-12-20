import { assertScanned } from '../storage/pending-scan';
import { CATALOG_COLLECTIONS } from '../catalogs/catalog-collections';
import { Injectable, NotFoundException, Inject, BadRequestException, ForbiddenException, Logger, Optional, HttpException, HttpStatus } from '@nestjs/common';
import { Permission } from '../../common/permissions';
import { hasEffectivePermission } from '../../common/effective-permissions';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Medicine, MedicineDocument } from '../../schemas/medicine.schema';
import { EVENTS } from '../../common/events';
import { clampPageInt } from '../../common/safe-query';
import { PurgeBus } from '../../common/purge-bus';
import { connectionFlagSource, shouldDegrade } from '../../common/killswitches/killswitches.helper';
import { MedicineRepository } from "./repositories/medicine.repository";
import { RedisService } from '../redis/redis.service';
import { HotCache } from '../redis/hot-cache.service';
import { CatalogPublicationService } from '../events/catalog-publication.service';
import { AutoEntitySeoPipelineService } from '../events/auto-entity-seo-pipeline.service';
import { NOT_PROMOTABLE_FILTER } from './promotion-rules';
import { checkReviewedIngredients } from './ingredients';
import { InteractionHit, pairInteractions } from '../ai/interaction-rules';
import { publicMedicineFilter } from './public-medicine-filter';
import { localizeMedicineStructured, DbLang, PUBLIC_CATALOG_LOCALES } from './med-i18n';
import { normalizeRankingSort, popularPage, ProductRankingService } from '../product-ranking/product-ranking.service';
import { ManualBoostsService } from '../product-ranking/manual-boosts.service';
import { escapeRegex } from '../../common/slug.util';
import { ConcurrencyGate } from '../../common/concurrency-gate';
import { createHash } from 'crypto';
import { CatalogueRegistrationService } from '../markets/catalogue/catalogue-registration.service';
import { applyCatalogueMarketScope, applyStampedMarketFilter, resolveCatalogueMarketScope, type CatalogueMarketScope } from '../markets/catalogue/catalogue-market-scope';
import { indexingEligibilityOnReview, medicineIndexingGaps } from './medicine-indexing-eligibility';
import { currentMarketContext } from '../markets/market-context';
import { SA_MARKET_ID } from '../markets/sa-market.seed';
import { ScheduledOnce } from '../../common/scheduled-once';

/** A trending term needs at least this many searches in the week before it is shown to everyone. */
export const TRENDING_MIN_SEARCHES = Number(process.env.TRENDING_MIN_SEARCHES) || 5;

/** A term that may be published as trending: 2 to 40 characters, no e-mail address and no run of 5+ digits (a phone or id). */
export function isPublishableTrendingTerm(term: unknown): boolean {
  if (typeof term !== 'string') return false;
  const t = term.trim();
  if (t.length < 2 || t.length > 40) return false;
  if (t.includes('@')) return false;
  return !/[0-9٠-٩۰-۹]{5,}/.test(t);
}

@Injectable()
export class MedicinesService {
  /** Search/list cache TTL — medicine catalog changes are rare, reads are hot. */
  private static readonly LIST_CACHE_TTL = 300; // 5 minutes
  private static readonly LIST_SWR_SECONDS = 900; // a stale page may be served this long while it is rebuilt
  private static readonly AUTOCOMPLETE_CACHE_TTL = 60; // 1 minute
  private readonly logger = new Logger('MedicinesService');

  constructor(
    @Inject('MedicineRepository') private model: MedicineRepository,
    private events: EventEmitter2,
    private redis: RedisService,
    @InjectConnection() private readonly conn: Connection,
    private readonly publication: CatalogPublicationService,
    @Optional() private readonly seoPipeline?: AutoEntitySeoPipelineService,
    @Optional() private readonly rankingService?: ProductRankingService,
    @Optional() private readonly manualBoosts?: ManualBoostsService,
    @Optional() private readonly purgeBus?: PurgeBus,
    @Optional() private readonly hotCache?: HotCache,
    @Optional() private readonly catalogueRegs?: CatalogueRegistrationService,
  ) {}

  /** R77: labeled sponsored flags from the governed manual layer (order untouched). */
  private async applySponsored<T extends { id?: string }>(items: T[]): Promise<(T & { sponsored?: boolean })[]> {
    if (!this.manualBoosts || items.length === 0) return items;
    try {
      const ids = await this.manualBoosts.activeIds();
      if (ids.size === 0) return items;
      // A prescription-only item is never promoted (owner decisions 10 and 29).
      return items.map((m: any) => (m && ids.has(String(m.id)) && m.requires_prescription !== true ? { ...m, sponsored: true } : m));
    } catch { return items; }
  }

  private get shortageReports() { return this.conn.collection('pharmacy_shortage_reports'); }
  private get notifications() { return this.conn.collection('notifications'); }
  private get priceHistory() { return this.conn.collection('medicine_price_history'); }

  private async refreshPublicProjection(medicine: any, actorId: string, reason: string) {
    const reviewedAt = medicine?.last_reviewed || medicine?.approved_at || medicine?.updatedAt || new Date();
    if (this.seoPipeline) {
      await this.seoPipeline.processEntity({
        entityType: 'medicine',
        entityId: medicine.id,
        actorId,
        reason,
        action: medicine.is_deleted ? 'delete' : (medicine.active === false ? 'deactivate' : 'update'),
      }).catch(() => {});
    }

    return this.publication.refresh({
      entityType: 'medicine',
      entityId: medicine.id,
      actorId,
      actorRole: 'admin',
      reason,
      idempotencyKey: `catalog-publication:medicine:${medicine.id}:${reason}:${new Date(reviewedAt).toISOString()}`,
    });
  }

  // ── Arabic/English search normalization (typo-tolerance foundation) ───────
  // Unifies hamza forms (أ إ آ → ا), taa marbuta (ة → ه), alef maqsura (ى → ي),
  // strips diacritics, lowercases English — so بنادول/بانادول/بنادل all match.
  private normalizeSearchText(s: string): string {
    return (s || '')
      .toLowerCase()
      .replace(/[ً-ْٰ]/g, '') // tashkeel
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ئ/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/[^\p{L}\p{N} ]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Common Arabic↔English pharma synonyms — query expansion. */
  private static readonly SYNONYMS: Record<string, string[]> = {
    'باراسيتامول': ['paracetamol', 'acetaminophen'],
    'بنادول': ['panadol'],
    'بانادول': ['panadol'],
    'بروفين': ['ibuprofen', 'brufen'],
    'ايبوبروفين': ['ibuprofen'],
    'اوجمنتين': ['augmentin'],
    'اموكسيسيلين': ['amoxicillin'],
    'ازيثروميسين': ['azithromycin'],
    'فيتامين': ['vitamin'],
    'فوار': ['effervescent'],
    'تحاميل': ['suppository'],
    'شراب': ['syrup'],
    'اقراص': ['tablets'],
    'كريم': ['cream'],
  };

  private expandSynonyms(term: string): string[] {
    const out = new Set<string>([term]);
    const norm = term.toLowerCase();
    for (const [k, vals] of Object.entries(MedicinesService.SYNONYMS)) {
      if (norm.includes(k)) { vals.forEach(v => out.add(v)); out.add(k); }
      if (vals.some(v => norm.includes(v))) { out.add(k); vals.forEach(v => out.add(v)); }
    }
    return [...out];
  }

  /** Typo-tolerant regex: letters joined by ≤2 arbitrary chars (catches dropped/added letters). */
  private tolerantRegex(term: string): string {
    const clean = term.replace(/[.*+?^${}()|[\]\\\u0000-\u001F\u007F-\u009F]/g, '').trim();
    if (clean.length < 3) return clean;
    return clean.split('').join('.{0,2}'); // MongoDB-PCRE safe (no \p classes)
  }

  /**
   * P13-R7: deterministic Arabic↔Latin query transliteration (recall booster,
   * ranking still decides order). Latin brands typed on any layout also match
   * their Arabic spelling and vice versa — beyond the static synonym list.
   * Arabic omits short vowels, so the Arabic→Latin variant is a consonant
   * skeleton joined by `[aeiou]*` (matches marham, mirham, …). Both variants
   * are built from fixed alphabets only, so they carry no user metacharacters
   * and are ReDoS-safe (linear: literals separated by a vowel class).
   * Devanagari/Bengali-script transliteration is follow-up (see PR body).
   */
  private static readonly LATIN_TO_ARABIC: Array<[string, string]> = [
    ['sh', 'ش'], ['th', 'ث'], ['kh', 'خ'], ['dh', 'ذ'], ['gh', 'غ'], ['ch', 'تش'],
    ['a', 'ا'], ['b', 'ب'], ['c', 'س'], ['d', 'د'], ['e', 'ي'], ['f', 'ف'],
    ['g', 'ج'], ['h', 'ه'], ['i', 'ي'], ['j', 'ج'], ['k', 'ك'], ['l', 'ل'],
    ['m', 'م'], ['n', 'ن'], ['o', 'و'], ['p', 'ب'], ['q', 'ك'], ['r', 'ر'],
    ['s', 'س'], ['t', 'ت'], ['u', 'و'], ['v', 'ف'], ['w', 'و'], ['x', 'كس'],
    ['y', 'ي'], ['z', 'ز'],
  ];

  private static readonly ARABIC_TO_LATIN: Array<[string, string]> = [
    ['ش', 'sh'], ['ث', 'th'], ['خ', 'kh'], ['ذ', 'dh'], ['غ', 'gh'],
    ['ا', 'a'], ['ب', 'b'], ['ت', 't'], ['ج', 'j'], ['ح', 'h'],
    ['د', 'd'], ['ر', 'r'], ['ز', 'z'], ['س', 's'], ['ص', 's'],
    ['ض', 'd'], ['ط', 't'], ['ظ', 'z'], ['ع', 'a'], ['ف', 'f'],
    ['ق', 'q'], ['ك', 'k'], ['ل', 'l'], ['م', 'm'], ['ن', 'n'],
    ['ه', 'h'], ['و', 'o'], ['ي', 'i'], ['ى', 'a'], ['ة', 'a'],
    ['ء', 'a'], ['ؤ', 'o'], ['ئ', 'e'], ['أ', 'a'], ['إ', 'a'], ['آ', 'a'],
  ];

  private applyTranslitMap(s: string, map: Array<[string, string]>): string {
    let out = s;
    for (const [from, to] of map) out = out.split(from).join(to);
    return out;
  }

  /** Query variants from script transliteration (at most one per direction). */
  transliterateQuery(term: string): Array<{ text: string; pattern?: string }> {
    const out: Array<{ text: string; pattern?: string }> = [];
    const lower = (term || '').toLowerCase().trim();
    if (lower.length < 3) return out;
    const hasArabic = /[؀-ۿ]/.test(lower);
    const hasLatin = /[a-z]/.test(lower);
    if (hasLatin && !hasArabic) {
      const ar = this.applyTranslitMap(lower, MedicinesService.LATIN_TO_ARABIC);
      if (ar && ar !== lower && /[؀-ۿ]/.test(ar)) out.push({ text: ar });
    }
    if (hasArabic) {
      const skeleton = this.applyTranslitMap(lower, MedicinesService.ARABIC_TO_LATIN).replace(/[^a-z]/g, '');
      if (skeleton && skeleton.length >= 3 && skeleton !== lower) {
        // Vowel-tolerant: short vowels are unwritten in Arabic.
        out.push({ text: skeleton, pattern: skeleton.split('').join('[aeiou]*') });
      }
    }
    return out.slice(0, 2);
  }

  /**
   * Public catalog gate. Missing governance metadata is intentionally hidden. Same rule as the public product pages
   * (seo.service publicQuery): approved and public. indexing_eligibility only decides crawling (sitemaps, IndexNow);
   * requiring it here hid every medicine the admin approves (approve() sets it false) from the app and search.
   */
  private publicCatalogFilter() {
    return publicMedicineFilter();
  }

  /**
   * The base filter of every catalogue read: the public gate for patient/public reads, only "not deleted" for the
   * admin/internal reads (includeUnverified). Every query of a read path starts from this, fallbacks included, so a
   * medicine still in medical review never reaches a public response.
   */
  private catalogScope(includeUnverified: boolean): Record<string, unknown> {
    return includeUnverified ? { is_deleted: { $ne: true } } : this.publicCatalogFilter();
  }

  /** Filter of the public catalogue stream (GET /medicines/stream): the same public gate as the search. */
  publicStreamFilter(search?: string, category?: string): Record<string, unknown> {
    return this.buildQuery(search, category, false);
  }

  /** The stream endpoint's filter, market-scoped (M-02): the sync publicStreamFilter cannot await the registrations read. */
  async publicStreamFilterScoped(search?: string, category?: string): Promise<Record<string, unknown>> {
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    return applyCatalogueMarketScope(this.publicStreamFilter(search, category), marketScope);
  }

  /**
   * M-02 discovery family: the cached/public discovery reads (autocomplete, barcode, compare, hot,
   * categories, filters, catalog fragment, did-you-mean pool, scan candidates, recently-viewed) scope
   * to what the request's market offers, exactly like the list/detail reads. The scope's market is
   * part of every cache key below: two markets must never be served each other's cached answer, and
   * the pre-scope market-less keys are only ever read/written on the unscoped path (no context, or
   * the launch market with no registrations configured — resolveCatalogueMarketScope's own rules),
   * so a correct-market row is never hidden and Egypt (empty registrations) answers empty, never
   * the launch catalogue.
   */
  private async discoveryMarketScope(): Promise<CatalogueMarketScope | null> {
    return resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
  }

  private static discoveryKeySuffix(scope: CatalogueMarketScope | null): string {
    return scope ? `:${scope.market_id}` : '';
  }

  /** Static-catalog payload for a locale/category shard. This is deliberately
   * sourced from governed medicine records rather than a seed or client input. */
  async publicCatalogFragment(locale: string, category: string) {
    if (!(PUBLIC_CATALOG_LOCALES as readonly string[]).includes(locale)) throw new BadRequestException('unsupported_catalog_locale');
    const normalizedCategory = String(category || '').trim();
    if (!/^[a-z0-9_-]{1,80}$/i.test(normalizedCategory)) throw new BadRequestException('invalid_catalog_category');
    const dbLocale: DbLang = locale === 'fil' ? 'tl' : locale as DbLang;
    const marketScope = await this.discoveryMarketScope();
    const rows: any[] = await this.model.find(
      // The static shards are crawlable pages: they also need indexing_eligibility.
      applyCatalogueMarketScope({ ...this.publicCatalogFilter(), indexing_eligibility: true, category: normalizedCategory }, marketScope),
      MedicinesService.CARD_PROJECTION,
    ).sort({ name_ar: 1, id: 1 }).maxTimeMS(5000).limit(500); // 14.15: bound worst-case latency
    return rows.map((row: any) => {
      const raw = row?.toObject ? row.toObject() : row;
      const localized = localizeMedicineStructured(raw, dbLocale);
      const translatedName = dbLocale === 'ar'
        ? localized.name_ar
        : dbLocale === 'en'
          ? (localized.name_en || localized.name_ar)
          : (raw?.translations?.[dbLocale]?.name || localized.name_en || localized.name_ar);
      return {
        id: localized.id,
        slug: localized.slug || null,
        name: translatedName || null,
        category: localized.category || null,
        form: localized.form || null,
        strength: localized.strength || null,
        // The concept price is the launch market's figure: a non-launch
        // shard row still answers, but carries no price claim rather than
        // relabelling a Saudi price (same rule as search/SEO price slices).
        price: marketScope && marketScope.market_id !== SA_MARKET_ID ? null : Number(localized.price || 0),
        image: localized.image || null,
        requires_prescription: localized.requires_prescription === true,
        availability_status: localized.availability_status || 'none',
      };
    });
  }

  private buildQuery(search?: string, category?: string, includeUnverified = true) {
    const q: any = this.catalogScope(includeUnverified);
    // User text is matched literally: control characters dropped (MongoDB rejects a NUL in a
    // regex), regex metacharacters escaped (an input like "+" made the pattern invalid: 500,
    // and raw patterns are a ReDoS vector), length capped.
    if (typeof search === 'string') search = search.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').trim().slice(0, 100);
    // Fuzz gate (15.6): same NUL-byte hardening for the category filter — an
    // exact-match on a NUL-containing string makes MongoDB throw (500).
    // Garbage sanitizes to empty/undefined and matches nothing (200 []).
    if (typeof category === 'string') category = category.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 100) || undefined;
    if (search) {
      const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const lit = esc(search);
      const norm = this.normalizeSearchText(search);
      const ors: any[] = [
        { name_ar: { $regex: lit, $options: 'i' } },
        { name_en: { $regex: lit, $options: 'i' } },
        // Owner decision E (issue 1556): an ur/hi/bn page shows the localized name with the English one under it, and a
        // search matches both, in any of the three scripts.
        { 'translations.ur.name': { $regex: lit, $options: 'i' } },
        { 'translations.hi.name': { $regex: lit, $options: 'i' } },
        { 'translations.bn.name': { $regex: lit, $options: 'i' } },
        { active_ingredient: { $regex: lit, $options: 'i' } },
        { generic_name: { $regex: lit, $options: 'i' } },
        { barcode: { $regex: `^${lit}$`, $options: 'i' } }, // barcode exact match
        { manufacturer: { $regex: lit, $options: 'i' } },
      ];
      // Normalized search_text (hamza/taa/alef-insensitive) + synonym expansion.
      // search_text is stored lowercase-normalized, so a CASE-SENSITIVE prefix
      // regex (^norm) uses the btree index — the fast path for most queries.
      if (norm) {
        ors.unshift({ search_text: { $regex: `^${norm.replace(/[.*+?^${}()|[\]\\]/g, '')}` } });
        ors.push({ search_text: { $regex: esc(norm), $options: 'i' } });
      }
      for (const syn of this.expandSynonyms(search).slice(0, 4)) {
        if (syn !== search) ors.push({ name_en: { $regex: esc(syn), $options: 'i' } }, { name_ar: { $regex: esc(syn), $options: 'i' } }, { search_text: { $regex: esc(this.normalizeSearchText(syn)), $options: 'i' } });
      }
      // P13-R7: script transliteration recall. `text` variants are escaped
      // like synonyms; `pattern` variants are built from fixed alphabets only
      // (letters + [aeiou]*), so they are used raw and stay ReDoS-safe.
      const seen = new Set(ors.map((o: any) => JSON.stringify(o)));
      for (const tr of this.transliterateQuery(search)) {
        if (!tr.text || tr.text === search || tr.text === norm) continue;
        if (tr.pattern) {
          const conds = [
            { name_en: { $regex: tr.pattern, $options: 'i' } },
            { name_ar: { $regex: tr.pattern, $options: 'i' } },
          ];
          for (const c of conds) { const k = JSON.stringify(c); if (!seen.has(k)) { seen.add(k); ors.push(c); } }
        } else {
          const conds = [
            { name_en: { $regex: esc(tr.text), $options: 'i' } },
            { name_ar: { $regex: esc(tr.text), $options: 'i' } },
            { search_text: { $regex: esc(this.normalizeSearchText(tr.text)), $options: 'i' } },
          ];
          for (const c of conds) { const k = JSON.stringify(c); if (!seen.has(k)) { seen.add(k); ors.push(c); } }
        }
      }
      q.$or = ors;
    }
    if (category && category !== 'all' && category !== 'الكل') {
      const CANONICAL_MAP: Record<string, string> = {
        'medications': 'الأدوية والعلاج',
        'medicines': 'الأدوية والعلاج',
        'أدوية': 'الأدوية والعلاج',
        'ادوية': 'الأدوية والعلاج',
        'أدوية وعلاجات': 'الأدوية والعلاج',
        'ادوية وعلاجات': 'الأدوية والعلاج',
        'الأدوية والعلاج': 'الأدوية والعلاج',
        'hair-care': 'العناية بالشعر',
        'عناية بالشعر': 'العناية بالشعر',
        'العناية بالشعر': 'العناية بالشعر',
        'cosmetics': 'المكياج والإكسسوارات',
        'makeup': 'المكياج والإكسسوارات',
        'مكياج وإكسسوارات': 'المكياج والإكسسوارات',
        'مكياج واكسسوارات': 'المكياج والإكسسوارات',
        'المكياج والإكسسوارات': 'المكياج والإكسسوارات',
        'skincare': 'العناية بالبشرة',
        'skin-care': 'العناية بالبشرة',
        'عناية بالبشرة': 'العناية بالبشرة',
        'العناية بالبشرة': 'العناية بالبشرة',
        'baby': 'الأم والطفل',
        'baby-care': 'الأم والطفل',
        'الأم والطفل': 'الأم والطفل',
        'الام والطفل': 'الأم والطفل',
        'vitamins': 'الفيتامينات والتغذية الصحية',
        'فيتامينات': 'الفيتامينات والتغذية الصحية',
        'فيتامينات ومكملات': 'الفيتامينات والتغذية الصحية',
        'الفيتامينات والتغذية الصحية': 'الفيتامينات والتغذية الصحية',
        'personal-care': 'العناية الشخصية',
        'عناية شخصية': 'العناية الشخصية',
        'العناية الشخصية': 'العناية الشخصية',
        'home-health': 'الرعاية الصحية المنزلية والأجهزة الطبية',
        'رعاية منزلية': 'الرعاية الصحية المنزلية والأجهزة الطبية',
        'الرعاية الصحية المنزلية والأجهزة الطبية': 'الرعاية الصحية المنزلية والأجهزة الطبية',
      };
      // Own keys only: a query value like "__proto__" must not resolve to Object.prototype (500).
      const own = (k: string) => (Object.prototype.hasOwnProperty.call(CANONICAL_MAP, k) ? CANONICAL_MAP[k] : undefined);
      const resolved = own(category.toLowerCase()) || own(category) || category;
      const cleanTerm = resolved.replace(/^ال/, '').trim();
      const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (q.$or) {
        q.$and = [{ $or: q.$or }, { $or: [{ category: resolved }, { category: { $regex: escaped, $options: 'i' } }] }];
        delete q.$or;
      } else {
        q.$or = [{ category: resolved }, { category: { $regex: escaped, $options: 'i' } }];
      }
    }
    if (!includeUnverified) q.verified = true;
    return q;
  }

  /** Track every search for analytics (top-searched terms/medicines) — fire & forget. */
  private trackSearch(term: string | undefined, resultsCount: number, userId?: string) {
    const t = (term || '').trim();
    if (!t || t.length < 2) return;
    // Stamp the request market at write time (captured now: the async consent
    // path below may outlive the request context) so trending can scope by it.
    const marketId = currentMarketContext()?.market_id;
    // Kill switch (analytics ingestion): accept-and-drop. Search results are
    // unaffected; only the search_queries write is skipped. The flag read stays
    // async/off-path so search latency never depends on it.
    this.analyticsIngestAllowed().then(async (ok) => {
      if (!ok) return;
      // P17-17.6: without the user's consent, no analytics is stored. Legacy
      // rows (no explicit choice) keep flowing until the user decides.
      if (userId) {
        try {
          const u: any = await this.conn.collection('users').findOne({ id: userId }, { projection: { consent_choices: 1 } });
          if (u && u.consent_choices && u.consent_choices.analytics === false) return;
        } catch { /* consent unreadable: keep legacy behavior */ }
      }
      this.conn.collection('search_queries').insertOne({
        ...(marketId ? { market_id: marketId } : {}),
        term: t,
        term_lc: t.toLowerCase(),
        user_id: userId || null,
        results_count: resultsCount,
        createdAt: new Date(),
      }).catch(() => { /* analytics must never slow search */ });
    }).catch(() => { /* analytics must never break search */ });
  }

  /** False only when analytics ingestion is explicitly killed (fail-open). */
  private async analyticsIngestAllowed(): Promise<boolean> {
    try {
      return !(await shouldDegrade('analyticsIngestion', connectionFlagSource(this.conn)));
    } catch {
      return true;
    }
  }

  /**
   * "Did you mean?" — when a search yields zero results, suggest the closest
   * known term (Levenshtein ≤ 2 over recent search terms + sample product names).
   */
  async didYouMean(term: string) {
    const t = (term || '').trim().toLowerCase();
    if (t.length < 3) return { suggestion: null };
    // Kill switch (search suggestions): direct matches only, no suggestion
    // expansion and no suggester (pool) reads.
    if (await shouldDegrade('searchSuggestions', connectionFlagSource(this.conn))) {
      return { suggestion: null, alternatives: [], query: term };
    }

    const lev = (a: string, b: string): number => {
      const m = a.length, n = b.length;
      if (!m) return n; if (!n) return m;
      const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
      for (let i = 1; i <= m; i++) {
        let prev = dp[0]; dp[0] = i;
        for (let j = 1; j <= n; j++) {
          const tmp = dp[j];
          dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
          prev = tmp;
        }
      }
      return dp[n];
    };

    // Candidate pool: frequent past search terms + top product names. Q14: the pool does not depend on the
    // typed term, but it was rebuilt on every request by grouping the WHOLE search history (full collection scan,
    // no index). It is now built from the last 90 days (indexed on createdAt) and cached for 10 minutes.
    const pool = await this.didYouMeanPool();
    const terms = pool.terms;
    const names = pool.names;

    let best: { term: string; d: number } | null = null;
    const consider = (cand: string) => {
      if (!cand) return;
      const c = cand.toLowerCase();
      const d = lev(t, c);
      if (d <= 2 && d > 0 && (!best || d < best.d)) best = { term: cand, d };
    };
    for (const x of terms) consider(x._id);
    for (const x of names as any[]) {
      consider(x.name_en); consider(x.name_ar);
      const first = (x.name_en || '').split(' ')[0];
      if (first) consider(first);
    }

    return {
      suggestion: best ? best.term : null,
      alternatives: best ? [best.term] : [],
      query: term,
    };
  }

  private async didYouMeanPool(): Promise<{ terms: { _id: string }[]; names: { name_en?: string; name_ar?: string }[] }> {
    const marketScope = await this.discoveryMarketScope();
    const cacheKey = `med:dym:pool:governed-v1${MedicinesService.discoveryKeySuffix(marketScope)}`;
    const cached = await this.redis.getJson<{ terms: { _id: string }[]; names: { name_en?: string; name_ar?: string }[] }>(cacheKey);
    if (cached) return cached;
    const queries = this.conn.collection('search_queries');
    await queries.createIndex({ createdAt: -1 }, { name: 'createdAt_desc' }).catch(() => null);
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);
    const [terms, names] = await Promise.all([
      // Past search terms carry no market stamp: on a scoped surface they could suggest another
      // market's medicines, so a scoped pool suggests only from the names this market offers.
      marketScope ? Promise.resolve([] as any[]) : queries.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: '$term_lc', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 300 },
      ]).toArray(),
      // Suggested names come from the public catalogue only: a medicine in medical review is never suggested.
      this.model.find(applyCatalogueMarketScope({ ...this.publicCatalogFilter(), usage_count: { $gt: 0 } }, marketScope), { _id: 0, name_en: 1, name_ar: 1 } as any)
        .sort({ usage_count: -1 }).limit(300).lean(),
    ]);
    const pool = { terms: terms.map((x: any) => ({ _id: x._id })), names: (names as any[]).map((x) => ({ name_en: x.name_en, name_ar: x.name_ar })) };
    await this.redis.setJson(cacheKey, pool, 600);
    return pool;
  }

  /**
   * Trending searches (last 7 days) — powers the "trending now" row in apps and on the web (public).
   * The list is everyone's searches, so a term is only shown once enough searches made it common: a term typed by one or two
   * people (a name, a rare condition) is never published, nor anything that looks like contact data. The cache key carries
   * the size, so one caller's size is not served to the others.
   */
  async trendingSearches(limit = 10) {
    const size = Math.min(Math.max(Math.trunc(limit) || 10, 1), 20);
    // Market scope (stamped-family rule): unstamped search_queries are
    // launch-market (SA) legacy — SA keeps them, a non-launch market matches
    // only its own stamped terms; the cache keys by market so one market's
    // trending row is never served to another. No context = legacy global.
    const ctx = currentMarketContext();
    const cacheKey = `med:trending:v3:${ctx?.market_id ?? 'global'}:${size}`;
    const cached = await this.redis.getJson<any[]>(cacheKey);
    if (cached) return cached;
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const match: Record<string, any> = { createdAt: { $gte: since }, term_lc: { $type: 'string' } };
    if (ctx) applyStampedMarketFilter(match, ctx.market_id);
    const rows = await this.conn.collection('search_queries').aggregate([
      { $match: match },
      { $group: { _id: '$term_lc', searches: { $sum: 1 } } },
      { $match: { searches: { $gte: TRENDING_MIN_SEARCHES } } },
      { $sort: { searches: -1 } },
      { $limit: size * 3 },
      { $project: { _id: 0, term: '$_id', searches: 1 } },
    ]).toArray();
    const shown = rows.filter((r: any) => isPublishableTrendingTerm(r.term)).slice(0, size);
    await this.redis.setJson(cacheKey, shown, 900); // 15min
    return shown;
  }

  /** Recently viewed products for the user ("أكمل من حيث توقفت"). */
  async recentlyViewed(userId: string, limit = 20): Promise<any[]> {
    if (!userId) return [];
    const views = await this.conn.collection('product_views').aggregate([
      { $match: { user_id: userId } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$medicine_id', last_viewed: { $first: '$createdAt' }, views: { $sum: 1 } } },
      { $sort: { last_viewed: -1 } },
      { $limit: limit },
    ]).toArray();
    if (!views.length) return [];
    const ids = views.map((v: any) => v._id);
    // A medicine unpublished after the view (rejected, deleted) drops out of the row; so does one
    // this market does not offer (viewed on another market's surface).
    const marketScope = await this.discoveryMarketScope();
    const meds = await this.model.find(applyCatalogueMarketScope({ id: { $in: ids }, ...this.publicCatalogFilter() }, marketScope), MedicinesService.CARD_PROJECTION);
    const byId = new Map((meds as any[]).map((m: any) => [m.id, this.withBadges(m?.toObject ? m.toObject() : m)]));
    return views
      .map((v: any) => ({ ...(byId.get(v._id) || null), last_viewed: v.last_viewed, view_count: v.views }))
      .filter((x: any) => x && x.id);
  }

  /** Recent searches of a specific user (for the "recent" row). */
  async recentSearches(userId: string, limit = 10): Promise<any[]> {
    if (!userId) return [];
    return this.conn.collection('search_queries')
      .find({ user_id: userId }, { projection: { _id: 0, term: 1, createdAt: 1 } })
      .sort({ createdAt: -1 }).limit(limit).toArray();
  }

  /**
   * Legacy list (array) — Redis-cached, capped at 500 items by default.
   * For large catalogs use paginate() via ?page=&limit= instead.
   */
  /**
   * Long translated text blocks never sent on cards, for every language (ar and en included: they were 26 KB of a 27 KB card).
   * Names, slugs and official names stay for localized lists.
   */
  private static cardTranslationExclusions(): Record<string, 0> {
    const heavy = ['more_information', 'indications_uses', 'dosage_instructions', 'side_effects', 'warnings_precautions', 'storage_conditions', 'how_to_use', 'package_content_details', 'description', 'search_aliases'];
    const out: Record<string, 0> = {};
    for (const lang of ['ar', 'en', 'ur', 'hi', 'bn', 'tl']) for (const k of heavy) out[`translations.${lang}.${k}`] = 0;
    return out;
  }

  /**
   * Card-level projection for LIST responses — the full document (with the
   * 6-language translations map) weighs ~24KB; cards need ~2KB. Details()
   * still returns everything. This is what keeps the catalog fast at 21k docs.
   */
  /** A list or count query that cannot finish in this time is cancelled (the caller answers an error / its cached copy) instead of piling up in mongod (run 133: 108 slow queries in a minute). */
  static readonly LIST_QUERY_OPTIONS = { maxTimeMS: 8000 } as const;
  /** At most CATALOGUE_MAX_CONCURRENCY (default 3) uncached catalogue list builds run at once in this process; the others wait up to 4 s, then answer 503 `catalogue_busy` (a stale cached copy is served instead when there is one). */
  static readonly LIST_GATE = new ConcurrencyGate(Math.max(1, Number(process.env.CATALOGUE_MAX_CONCURRENCY) || 3), 4000, 'catalogue_busy');

  private static readonly CARD_PROJECTION = {
    _id: 0, __v: 0,
    // Keep ONLY the translated display names per language on cards (needed so
    // ur/hi/bn/tl users see localized names in lists); exclude the heavy
    // translated long-text blocks. details() still returns everything.
    ...MedicinesService.cardTranslationExclusions(),
    more_info_ar: 0, more_info_en: 0, description_ar: 0, description_en: 0,
    indications_ar: 0, indications_en: 0, warnings_ar: 0, warnings_en: 0,
    precautions_ar: 0, precautions_en: 0, side_effects_ar: 0, side_effects_en: 0,
    contraindications_ar: 0, contraindications_en: 0, interactions: 0,
    dosage_ar: 0, dosage_en: 0, usage_instructions_ar: 0, usage_instructions_en: 0,
    storage_conditions_ar: 0, storage_conditions_en: 0, pregnancy_info_ar: 0, pregnancy_info_en: 0,
    breastfeeding_info_ar: 0, breastfeeding_info_en: 0, package_content_details: 0,
    brand_benefits: 0, skin_hair_type: 0, color_shade: 0, drugs_com_link: 0, sfda_link: 0,
    seo_description_ar: 0, seo_description_en: 0,
  };

  /**
   * Decision 36 (AI scanner): the public catalogue rows whose name or active ingredient contains the name a photo was read
   * as. Only the public catalogue (publicCatalogFilter) and the card projection; the scanner ranks them.
   */
  async publicScanCandidates(name: string, limit = 25): Promise<any[]> {
    const term = String(name || '').replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').trim().slice(0, 100);
    if (term.length < 2) return [];
    const re = { $regex: escapeRegex(term), $options: 'i' };
    const marketScope = await this.discoveryMarketScope();
    const rows: any[] = await this.model.find(
      applyCatalogueMarketScope({ ...this.publicCatalogFilter(), $or: [{ name_en: re }, { name_ar: re }, { active_ingredient: re }, { search_text: re }] }, marketScope),
      MedicinesService.CARD_PROJECTION,
    ).sort({ usage_count: -1, name_ar: 1 }).maxTimeMS(5000).limit(Math.min(Math.max(limit, 1), 50));
    return rows.map((row: any) => this.withBadges(row?.toObject ? row.toObject() : row));
  }

  /** Compute list badges so catalog rows can render RX/discount/shortage chips. */
  private withBadges(m: any) {
    const price = m.price || 0;
    // D-10: no discount or offer is shown on prescription-only items.
    const old = m.requires_prescription === true ? 0 : (m.old_price || 0);
    const discount_percent = old > price && price > 0 ? Math.round((1 - price / old) * 100) : 0;
    const { old_price: _hiddenOldPrice, ...rest } = m;
    return {
      ...(m.requires_prescription === true ? rest : m),
      discount_percent,
      has_discount: discount_percent > 0,
      potentially_unavailable: m.availability_status === 'availability_may_be_limited' || m.availability_status === 'admin_flagged_shortage',
      discontinued: m.availability_status === 'discontinued',
      available: m.availability_status === 'none' || !m.availability_status,
    };
  }

  async list(
    search?: string,
    category?: string,
    includeUnverified = true,
    maxItems = 500,
    userId?: string,
    sort = 'smart_ranking',
    pharmacyId?: string,
  ) {
    const cap = clampPageInt(maxItems || 500, 1, 500);
    if (typeof category === 'string') category = category.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 100) || undefined;
    // M-02: a public catalogue read is scoped to the request's market (the registrations decide what the market
    // offers); admin/internal reads (includeUnverified) keep the global catalogue. The market is part of the key:
    // two markets must never be served each other's cached list.
    const marketScope = includeUnverified ? null : await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const cacheKey = `med:list:governed-v3:${search || ''}:${category || ''}:${includeUnverified}:${cap}:${sort}:${pharmacyId || 'global'}${marketScope ? ':' + marketScope.market_id : ''}`;
    const cached = await this.redis.getJson<any[]>(cacheKey);
    if (cached) return cached;
    let rows: any[] = [];

    // Continuous Dynamic Ranking Fast-Path when viewing storefront without search query
    if (!search && this.rankingService && normalizeRankingSort(sort) !== 'smart_ranking') {
      const { drugIds } = await this.rankingService.getRankedDrugIds({
        pharmacyId,
        category: (category && category !== 'all') ? category : undefined,
        // P13-R9: every ranking mode is reachable from the storefront sort.
        sort: normalizeRankingSort(sort),
        limit: cap,
      });

      if (drugIds.length > 0) {
        const query: any = applyCatalogueMarketScope({
          id: { $in: drugIds },
          ...this.catalogScope(includeUnverified),
          ...((category && category !== 'all') ? { category } : {}),
        }, marketScope);
        const fetched = await this.model.find(query, MedicinesService.CARD_PROJECTION);
        const map = new Map(fetched.map((m: any) => [m.id, m]));
        rows = drugIds.map((id) => map.get(id)).filter(Boolean);
      }
    }

    // Fast path: full-text index (medicines_fts) — index-backed, ms-fast on 21k docs
    if (rows.length === 0 && search && search.trim().length >= 2) {
      try {
        rows = await this.model.find(
          applyCatalogueMarketScope({ $text: { $search: search.trim() }, ...this.catalogScope(includeUnverified), ...((category && category !== 'all') ? { category } : {}) }, marketScope) as any,
          { ...MedicinesService.CARD_PROJECTION, score: { $meta: 'textScore' } } as any,
        ).sort({ score: { $meta: 'textScore' } } as any).limit(cap);
      } catch { /* fall through to regex path */ }
    }

    // Regex path: substring/normalized/synonym matching (used when FTS misses)
    if (rows.length < 3 || (!search && normalizeRankingSort(sort) === 'smart_ranking')) {
      const filter = applyCatalogueMarketScope(this.buildQuery(search, (category && category !== 'all') ? category : undefined, includeUnverified), marketScope);
      rows = (!search && normalizeRankingSort(sort) === 'smart_ranking')
        ? await this.rankedCards(filter, 0, cap, !(category && category !== 'all'))
        : await this.model.find(filter, MedicinesService.CARD_PROJECTION).sort({ verified: -1, usage_count: -1, name_ar: 1 }).limit(cap);
    }

    // Typo-tolerant fallback: zero hits → retry with letter-gap regex (normalization first)
    if (rows.length === 0 && search && search.trim().length >= 3) {
      const norm = this.normalizeSearchText(search);
      const tolerant = this.tolerantRegex(norm || search);
      rows = await this.model.find(
        applyCatalogueMarketScope({ ...this.catalogScope(includeUnverified), ...((category && category !== 'all') ? { category } : {}), $or: [
          { name_ar: { $regex: tolerant, $options: 'i' } },
          { name_en: { $regex: tolerant, $options: 'i' } },
          { 'translations.ur.name': { $regex: tolerant, $options: 'i' } },
          { 'translations.hi.name': { $regex: tolerant, $options: 'i' } },
          { 'translations.bn.name': { $regex: tolerant, $options: 'i' } },
          { search_text: { $regex: tolerant, $options: 'i' } },
          { active_ingredient: { $regex: tolerant, $options: 'i' } },
        ] }, marketScope),
        MedicinesService.CARD_PROJECTION,
      ).sort({ usage_count: -1 }).limit(Math.min(cap, 50));
    }

    // Blend text search relevance with continuous dynamic popularity
    if (search && rows.length > 0 && this.rankingService) {
      const candidates = rows.map((r: any) => ({
        drugId: r.id,
        textScore: r.score || (r.verified ? 2.0 : 1.0),
      }));
      const blendedIds = await this.rankingService.blendSearchRelevance(candidates, { pharmacyId, category: (category && category !== 'all') ? category : undefined });
      if (blendedIds.length > 0) {
        const map = new Map(rows.map((r: any) => [r.id, r]));
        rows = blendedIds.map((id) => map.get(id)).filter(Boolean);
      }
    }

    this.trackSearch(search, rows.length, userId);
    const withBadges = rows.map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m));
    await this.redis.setJson(cacheKey, withBadges, MedicinesService.LIST_CACHE_TTL);
    return withBadges;
  }

  /**
   * Paginated catalog listing — { data, total, page, total_pages }.
   * Results cached per (query,page,limit,sort,pharmacy) tuple so page turns are instant.
   */
  async paginate(
    search?: string,
    category?: string,
    page = 1,
    limit = 30,
    includeUnverified = true,
    sort = 'smart_ranking',
    pharmacyId?: string,
  ) {
    const safeLimit = clampPageInt(limit, 30, 100);
    const safePage = clampPageInt(page, 1);
    if (typeof category === 'string') category = category.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 100) || undefined;
    // M-02: same market scope as list() — public pages only; the market is part of the cache key.
    const marketScope = includeUnverified ? null : await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const cacheKey = `med:page:governed-v2:${search || ''}:${category || ''}:${includeUnverified}:${safePage}:${safeLimit}:${sort}:${pharmacyId || 'global'}${marketScope ? ':' + marketScope.market_id : ''}`;
    const build = () => MedicinesService.LIST_GATE.run(() => this.paginateUncached(search, category, safePage, safeLimit, includeUnverified, sort, pharmacyId, marketScope));
    // HotCache: fresh for LIST_CACHE_TTL, then the old page is still served (up to LIST_SWR_SECONDS) while ONE caller rebuilds it, so no reader waits for the database
    if (this.hotCache) return this.hotCache.get(cacheKey, { ttl: MedicinesService.LIST_CACHE_TTL, swr: MedicinesService.LIST_SWR_SECONDS }, build);
    const cached = await this.redis.getJson<any>(cacheKey);
    if (cached) return cached;
    const result = await build();
    await this.redis.setJson(cacheKey, result, MedicinesService.LIST_CACHE_TTL);
    return result;
  }

  /**
   * One page of the popular order, read the cheap way (popularPage: the sort sees only the six fields it reads, answered from the covering index, and the full cards are fetched by
   * id for the page alone). The old aggregate carried every matching document (translations in six languages, ~20 KB each) through its $addFields and $sort, then threw all but one
   * page away: that was the ~300 ms of GET /medicines above the floor (SPEED_SWEEP.md).
   */
  private rankedCards(filter: Record<string, unknown>, skip: number, limit: number, mix: boolean): Promise<any[]> {
    return popularPage((this.model as any).db.collection('medicines'), filter, skip, limit, MedicinesService.CARD_PROJECTION, mix);
  }

  private async paginateUncached(
    search?: string,
    category?: string,
    page = 1,
    limit = 30,
    includeUnverified = true,
    sort = 'smart_ranking',
    pharmacyId?: string,
    marketScope: CatalogueMarketScope | null = null,
  ) {
    const safeLimit = clampPageInt(limit, 30, 100);
    const safePage = clampPageInt(page, 1);
    if (typeof category === 'string') category = category.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 100) || undefined;
    // Continuous Dynamic Ranking Fast-Path when not searching text. A market-scoped page skips it: the ranking
    // service's total is market-blind, so a scoped page takes the query path below, whose find and count share
    // the scoped filter.
    if (!search && !marketScope && this.rankingService && normalizeRankingSort(sort) !== 'smart_ranking') {
      const offset = (safePage - 1) * safeLimit;
      const { drugIds, total } = await this.rankingService.getRankedDrugIds({
        pharmacyId,
        category: (category && category !== 'all') ? category : undefined,
        // P13-R9: every ranking mode is reachable from the storefront sort.
        sort: normalizeRankingSort(sort),
        limit: safeLimit,
        offset,
      });

      if (drugIds.length > 0) {
        const query: any = {
          id: { $in: drugIds },
          ...this.catalogScope(includeUnverified),
          ...((category && category !== 'all') ? { category } : {}),
        };
        const rows = await this.model.find(query, MedicinesService.CARD_PROJECTION);
        const map = new Map(rows.map((m: any) => [m.id, m]));
        const ordered = drugIds.map((id) => map.get(id)).filter(Boolean);
        const result = {
          data: await this.applySponsored(ordered.map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m))),
          total,
          page: safePage,
          limit: safeLimit,
          total_pages: Math.ceil(total / safeLimit),
        };
        return result;
      }
    }

    const q = applyCatalogueMarketScope(this.buildQuery(search, (category && category !== 'all') ? category : undefined, includeUnverified), marketScope);
    const byRank = !search && normalizeRankingSort(sort) === 'smart_ranking';
    const skipN = (safePage - 1) * safeLimit;
    const [data, total] = await Promise.all([
      byRank
        ? this.rankedCards(q, skipN, safeLimit, !(category && category !== 'all'))
        : this.model.find(q, MedicinesService.CARD_PROJECTION, MedicinesService.LIST_QUERY_OPTIONS)
          .sort({ verified: -1, usage_count: -1, name_ar: 1 })
          .skip(skipN).limit(safeLimit),
      (this.model as any).countDocuments ? (this.model as any).countDocuments(q, MedicinesService.LIST_QUERY_OPTIONS) : Promise.resolve(0),
    ]);
    const result = {
      data: await this.applySponsored((data as any[]).map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m))),
      total, page: safePage, limit: safeLimit, total_pages: Math.ceil(total / safeLimit),
    };
    return result;
  }

  /**
   * #450/#472: the governed catalogue with the pharmacy screens' filters (forms, brands, prescription-only, price
   * range) and orders (price ascending/descending, newest; otherwise the usual relevance order). A list when no page
   * is asked, else { data, total, page, limit, total_pages }.
   */
  async filtered(
    search: string | undefined,
    category: string | undefined,
    f: { forms: string[]; brands: string[]; rx_only: boolean; min_price?: number; max_price?: number },
    sort: string,
    page: number | undefined,
    limit = 30,
  ) {
    // This was the one list path with NO cache: every request ran its queries (run 133: 108 slow ones in a minute). Now like `paginate`: fresh for LIST_CACHE_TTL, then the old answer is still served
    // (LIST_SWR_SECONDS) while ONE caller rebuilds it, and a build waits for a place in the gate.
    // M-02: filtered() is a public read only, so it is always market-scoped when a market context exists.
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const build = () => MedicinesService.LIST_GATE.run(() => this.filteredUncached(search, category, f, sort, page, limit, marketScope));
    if (!this.hotCache) return build();
    const key = `med:filtered-v1:${createHash('sha1').update(JSON.stringify([search ?? '', category ?? '', f.forms, f.brands, f.rx_only, f.min_price ?? null, f.max_price ?? null, sort, page ?? null, limit, marketScope?.market_id ?? null])).digest('hex')}`;
    return this.hotCache.get(key, { ttl: MedicinesService.LIST_CACHE_TTL, swr: MedicinesService.LIST_SWR_SECONDS }, build);
  }

  private async filteredUncached(
    search: string | undefined,
    category: string | undefined,
    f: { forms: string[]; brands: string[]; rx_only: boolean; min_price?: number; max_price?: number },
    sort: string,
    page: number | undefined,
    limit = 30,
    marketScope: CatalogueMarketScope | null = null,
  ) {
    const q: any = applyCatalogueMarketScope(this.buildQuery(search, (category && category !== 'all') ? category : undefined, false), marketScope);
    const and: any[] = q.$and ? [...q.$and] : [];
    delete q.$and;
    // A brand or form the screens send is a value of the facet lists (`filters()`): an exact `$in` on it is answered from the index, while the case-insensitive substring regex below read every document
    // (the count fetched ALL ~21k, a brand sorted by relevance fetched every document whose brand merely contained the text: run 133). A value that is not a facet value keeps the regex, as before.
    const anyOf = (field: string, values: string[]) => ({ $or: values.map((v) => ({ [field]: { $regex: escapeRegex(v), $options: 'i' } })) });
    const facetClause = async (field: 'manufacturer' | 'form', values: string[]) => {
      const known = await this.facetValues(field === 'manufacturer' ? 'brands' : 'forms');
      const byLower = new Map(known.map((k) => [k.toLowerCase(), k]));
      const exact: string[] = []; const loose: string[] = [];
      for (const v of values) { const hit = byLower.get(String(v).trim().toLowerCase()); if (hit !== undefined) exact.push(hit); else loose.push(v); }
      const parts: Record<string, unknown>[] = [];
      if (exact.length) parts.push({ [field]: { $in: [...new Set(exact)] } });
      if (loose.length) parts.push(...anyOf(field, loose).$or);
      return parts.length === 1 ? parts[0] : { $or: parts };
    };
    if (f.forms.length) and.push(await facetClause('form', f.forms));
    if (f.brands.length) and.push(await facetClause('manufacturer', f.brands));
    if (f.rx_only) q.requires_prescription = true;
    if (f.min_price !== undefined || f.max_price !== undefined) {
      q.price = { $gt: 0, ...(f.min_price !== undefined ? { $gte: f.min_price } : {}), ...(f.max_price !== undefined ? { $lte: f.max_price } : {}) };
    } else if (sort === 'price_asc' || sort === 'price_desc') {
      q.price = { $gt: 0 }; // a missing price is not the cheapest
    }
    if (and.length) q.$and = and;
    const byRank = sort !== 'price_asc' && sort !== 'price_desc' && sort !== 'newest' && sort !== 'most_ordered' && !search;
    const order: any = sort === 'price_asc' ? { price: 1, id: 1 }
      : sort === 'price_desc' ? { price: -1, id: 1 }
      : sort === 'newest' ? { createdAt: -1, id: 1 }
      : sort === 'most_ordered' ? { orders_count: -1, id: 1 }
      : { verified: -1, usage_count: -1, name_ar: 1 };
    const safeLimit = clampPageInt(limit, 30, 100);
    const safePage = page === undefined ? 1 : clampPageInt(page, 1);
    const find = byRank
      ? this.rankedCards(q, (safePage - 1) * safeLimit, safeLimit, !(category && category !== 'all'))
      : this.model.find(q, MedicinesService.CARD_PROJECTION, MedicinesService.LIST_QUERY_OPTIONS).sort(order).skip((safePage - 1) * safeLimit).limit(safeLimit);
    const rows = (await find as any[]).map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m));
    if (page === undefined) return rows;
    const total = await (this.model as any).countDocuments(q, MedicinesService.LIST_QUERY_OPTIONS);
    return { data: rows, total, page: safePage, limit: safeLimit, total_pages: Math.ceil(total / safeLimit) };
  }

  /**
   * Cursor-based catalog browsing (O(1) page turns at any depth, no skip-scan).
   * Cursor encodes the last item's (name_ar, id); the next page continues after it.
   */
  async cursorPage(search: string | undefined, category: string | undefined, cursor: string | undefined, limit = 30) {
    const safeLimit = clampPageInt(limit, 30, 100);
    // M-02: cursor browsing is a public catalogue read — scoped like the other public reads.
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const q: any = this.publicCatalogFilter();
    if (search) Object.assign(q, this.buildQuery(search, category, false));
    else if (category) q.category = category;

    if (cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        const after = [
          { name_ar: { $gt: decoded.n } },
          { name_ar: decoded.n, id: { $gt: decoded.i } },
        ];
        // A search already has its own $or: the cursor joins it with $and (assigning q.$or replaced the search's
        // $or, so a later page dropped the term).
        if (q.$or) q.$and = [...(q.$and || []), { $or: after }];
        else q.$or = after;
      } catch { /* invalid cursor → first page */ }
    }

    const cacheKey = `med:cursor:governed-v2:${search || ''}:${category || ''}:${cursor || ''}:${safeLimit}${marketScope ? ':' + marketScope.market_id : ''}`;
    const cached = await this.redis.getJson<any>(cacheKey);
    if (cached) return cached;

    applyCatalogueMarketScope(q, marketScope);
    const rows = await this.model.find(q, MedicinesService.CARD_PROJECTION)
      .sort({ name_ar: 1, id: 1 }).limit(safeLimit + 1);

    const hasMore = rows.length > safeLimit;
    const page = rows.slice(0, safeLimit);
    const last: any = page[page.length - 1];
    const next_cursor = hasMore && last
      ? Buffer.from(JSON.stringify({ n: last.name_ar, i: last.id }), 'utf8').toString('base64url')
      : null;

    const result = {
      data: page.map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m)),
      limit: safeLimit,
      has_more: hasMore,
      next_cursor,
    };
    await this.redis.setJson(cacheKey, result, MedicinesService.LIST_CACHE_TTL);
    return result;
  }

  // ═══════════ Smart Cache — daily Hot Medicines (Top 50) ═══════════
  // Score over the last 90 days: orders 50% · searches 30% · product views 20%.
  // Generated once daily via cron; served from Redis/collection for instant reads.

  private get hotCol() { return this.conn.collection('hot_medicines'); }

  // On-demand administrative recalculation trigger (Continuous Dynamic Ranking is the live source of truth)
  async generateHotMedicines() {
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);

    // 1) Orders per medicine (qty) — weight 50%
    const ordersAgg = await this.conn.collection('orders').aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.medicine_id', qty: { $sum: { $ifNull: ['$items.qty', 1] } } } },
    ]).toArray();
    const orderScore = new Map<string, number>(ordersAgg.map((o: any) => [String(o._id), o.qty]));

    // 2) Product views — weight 20%
    const viewsAgg = await this.conn.collection('product_views').aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$medicine_id', views: { $sum: 1 } } },
    ]).toArray();
    const viewScore = new Map<string, number>(viewsAgg.map((v: any) => [String(v._id), v.views]));

    // 3) Searches — weight 30%: match search terms to medicine names
    const searchAgg = await this.conn.collection('search_queries').aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$term_lc', n: { $sum: 1 } } },
    ]).toArray();

    // Candidate set = anything with any signal
    const candidates = new Set<string>([...orderScore.keys(), ...viewScore.keys()]);
    // Add medicines matching frequent search terms (top 100 terms)
    const terms = searchAgg.sort((a: any, b: any) => b.n - a.n).slice(0, 100);
    const searchScore = new Map<string, number>();
    for (const t of terms) {
      const term = t._id;
      if (!term || term.length < 3) continue;
      const hits = await this.model.find(
        { $or: [{ name_ar: { $regex: escapeRegex(String(term)), $options: 'i' } }, { name_en: { $regex: escapeRegex(String(term)), $options: 'i' } }], ...this.publicCatalogFilter() },
        { _id: 0, id: 1 } as any,
      ).limit(50);
      for (const h of hits as any[]) {
        searchScore.set(h.id, (searchScore.get(h.id) || 0) + t.n);
        candidates.add(h.id);
      }
    }

    // Normalize each signal to its max, then weight
    const maxOf = (m: Map<string, number>) => Math.max(1, ...m.values());
    const [mo, ms, mv] = [maxOf(orderScore), maxOf(searchScore), maxOf(viewScore)];
    const scored = [...candidates].map((id) => ({
      id,
      score: (orderScore.get(id) || 0) / mo * 0.5
           + (searchScore.get(id) || 0) / ms * 0.3
           + (viewScore.get(id) || 0) / mv * 0.2,
    })).sort((a, b) => b.score - a.score).slice(0, 50);

    // Store with card data embedded (single read at runtime)
    await this.hotCol.deleteMany({});
    for (const s of scored) {
      const med: any = await this.model.findOne({ id: s.id, ...this.publicCatalogFilter() }, MedicinesService.CARD_PROJECTION);
      if (med) {
        await this.hotCol.insertOne({
          medicine_id: s.id,
          score: +s.score.toFixed(4),
          medicine: this.withBadges(med?.toObject ? med.toObject() : med),
          generated_at: new Date(),
        });
      }
    }
    await this.redis.setJson('med:hot', scored.map((s) => s.id), 90000); // 25h
    this.logger?.log?.(`Hot medicines generated: ${scored.length} items`);
    return { generated: scored.length };
  }

  /** GET /medicines/hot — Top 50 hot/trending medicines (continuous dynamic ranking). */
  async hot() {
    const marketScope = await this.discoveryMarketScope();
    // P14.14: the ranking strip of every home page; HotCache keeps one ranking read per refresh across the fleet
    if (this.hotCache) return this.hotCache.get(`med:hot:governed-v2${MedicinesService.discoveryKeySuffix(marketScope)}`, { ttl: 180, swr: 600 }, () => this.buildHot(false, marketScope));
    return this.buildHot(true, marketScope);
  }

  private async buildHot(useRedisCopy: boolean, marketScope: CatalogueMarketScope | null = null): Promise<any[]> {
    const liveKey = `med:hot:governed-v2:live${MedicinesService.discoveryKeySuffix(marketScope)}`;
    if (useRedisCopy) {
      const cached = await this.redis.getJson<any[]>(liveKey);
      if (cached) return cached;
    }

    if (this.rankingService) {
      const { drugIds } = await this.rankingService.getRankedDrugIds({
        pharmacyId: 'global',
        sort: 'trending',
        limit: 50,
      });

      if (drugIds.length > 0) {
        const rows = await this.model.find(
          applyCatalogueMarketScope({ id: { $in: drugIds }, ...this.publicCatalogFilter() }, marketScope),
          MedicinesService.CARD_PROJECTION,
        );
        const map = new Map(rows.map((r: any) => [r.id, r]));
        const ordered = drugIds
          .map((id) => map.get(id))
          .filter(Boolean)
          .map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m));
        if (ordered.length > 0) {
          if (useRedisCopy) await this.redis.setJson(liveKey, ordered, 180);
          return ordered;
        }
      }
    }

    const rows = await this.model.find(applyCatalogueMarketScope(this.publicCatalogFilter(), marketScope), MedicinesService.CARD_PROJECTION)
      .sort({ usage_count: -1, verified: -1 }).limit(50);
    const result = rows.map((m: any) => this.withBadges(m?.toObject ? m.toObject() : m));
    if (useRedisCopy) await this.redis.setJson(liveKey, result, 180);
    return result;
  }

  /** Light autocomplete - id+name only for live suggestions (cached 60s) */
  async autocomplete(query: string) {
    const q = (query || '').trim();
    if (q.length < 1) return [];
    const marketScope = await this.discoveryMarketScope();
    const cacheKey = `med:autocomplete:governed-v1:${q.toLowerCase()}${MedicinesService.discoveryKeySuffix(marketScope)}`;
    const cached = await this.redis.getJson<any[]>(cacheKey);
    if (cached) return cached;
    const re = new RegExp(escapeRegex(q), 'i');
    const rows = await this.model.find(
      applyCatalogueMarketScope({ $or: [{ name_ar: re }, { name_en: re }, { active_ingredient: re }], ...this.publicCatalogFilter() }, marketScope),
      { _id: 0, id: 1, name_ar: 1, name_en: 1, active_ingredient: 1, image: 1, price: 1, requires_prescription: 1, category: 1 }
    ).sort({ usage_count: -1 }).limit(10);
    await this.redis.setJson(cacheKey, rows, MedicinesService.AUTOCOMPLETE_CACHE_TTL);
    return rows;
  }

  /** Invalidate medicine caches after admin create/update/delete. */
  async invalidateCache() {
    try {
      const client = (this.redis as any).getClient?.();
      if (client) {
        const keys = await client.keys('med:*');
        if (keys.length) await client.del(...keys);
      }
    } catch { /* cache invalidation is best-effort */ }
    this.schedulePurge();
  }

  private purgeTimer: NodeJS.Timeout | null = null;

  /**
   * 14.8: every catalogue write (price, availability, image, approval, import) ends in
   * invalidateCache, so the edge purge (Cloudflare tag + Next revalidateTag) starts here.
   * Writes in one burst (a CSV import, a bulk approve) share one purge 500 ms later, well
   * inside the 5 s budget. A purge failure is logged and never fails the write.
   */
  private schedulePurge(): void {
    if (!this.purgeBus || this.purgeTimer) return;
    this.purgeTimer = setTimeout(() => {
      this.purgeTimer = null;
      this.purgeBus!.purge(['medicines']).catch((e: any) => this.logger.error(`purge medicines failed: ${e?.message || e}`));
    }, 500);
    this.purgeTimer.unref?.();
  }

  // ── Pre-computed Aggregations Cron Jobs (Task 2.5) ─────────────────
  // Every 5 min: warm homepage catalog (200 items sorted by usage_count)
  @Cron('*/5 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async warmHomepageCatalog(): Promise<void> {
    try {
      const data = await this.model
        .find(this.publicCatalogFilter() as any, MedicinesService.CARD_PROJECTION as any)
        .sort({ usage_count: -1 })
        .limit(200)
        .lean()
        .exec();
      await this.redis.setJson('precomputed:homepage:catalog', data, 300);
      this.logger.log(`[cache-warm] homepage catalog warmed: ${data.length} items`);
    } catch (e) {
      this.logger.warn(`[cache-warm] warmHomepageCatalog failed: ${String((e as Error)?.message || e)}`);
    }
  }

  // Every 10 min: warm trending (20 items)
  @Cron('*/10 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async warmTrendingCatalog(): Promise<void> {
    try {
      const data = await this.model
        .find(this.publicCatalogFilter() as any, MedicinesService.CARD_PROJECTION as any)
        .sort({ usage_count: -1 })
        .limit(20)
        .lean()
        .exec();
      await this.redis.setJson('precomputed:trending', data, 600);
      this.logger.log(`[cache-warm] trending warmed: ${data.length} items`);
    } catch (e) {
      this.logger.warn(`[cache-warm] warmTrendingCatalog failed: ${String((e as Error)?.message || e)}`);
    }
  }

  /**
   * Parse a raw barcode string. Handles plain GTINs as well as GS1 DataMatrix
   * payloads that interleave Application Identifiers (AIs) like:
   *   01<GTIN14>17<YYMMDD>10<BATCH><GS>21<SERIAL>
   * where <GS> is the ASCII Group Separator (\x1d).
   * Returns the best candidate code(s) to query against the catalog.
   */
  private extractCodes(raw: string): string[] {
    if (!raw) return [];
    const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '|'); // normalize control chars
    const out = new Set<string>();
    out.add(raw);
    out.add(cleaned);

    // GS1 DataMatrix: "01" + 14 digit GTIN is the most common AI prefix
    const gtinMatch = cleaned.match(/^01(\d{14})/);
    if (gtinMatch) {
      const gtin14 = gtinMatch[1];
      out.add(gtin14);
      // Drop the leading "0" to get a GTIN-13 / EAN-13
      if (gtin14.startsWith('0')) out.add(gtin14.substring(1));
    }

    // Sometimes scanners emit the GTIN with leading zeros stripped — also try padded
    if (/^\d{12,14}$/.test(raw)) {
      out.add(raw.padStart(14, '0'));
    }

    return Array.from(out);
  }

  /** Lookup medicine by exact barcode (EAN13/UPC/etc). Returns first match or null.
   *  Supports plain GTINs and GS1 DataMatrix payloads (with non-printable separators).
   */
  async byBarcode(code: string) {
    const c = (code || '').trim();
    if (!c) return { found: false, source: 'none', medicine: null };

    const candidates = this.extractCodes(c);
    const marketScope = await this.discoveryMarketScope();

    // 1) Exact match in catalog (try all candidate codes)
    const doc = await this.model.findOne(
      applyCatalogueMarketScope({ barcode: { $in: candidates }, ...this.publicCatalogFilter() }, marketScope),
      { _id: 0, __v: 0 },
    ).lean();
    if (doc) return { found: true, source: 'catalog', medicine: doc, codes_tried: candidates };

    // 2) Fuzzy match on name / active_ingredient (in case scanner read a textual code)
    const fuzzy = await this.model.findOne(
      applyCatalogueMarketScope({ $or: [{ name_en: { $regex: escapeRegex(c), $options: 'i' } }, { active_ingredient: { $regex: escapeRegex(c), $options: 'i' } }], ...this.publicCatalogFilter() }, marketScope),
      { _id: 0, __v: 0 },
    ).lean();
    if (fuzzy) return { found: true, source: 'fuzzy', medicine: fuzzy, codes_tried: candidates };

    return {
      found: false,
      source: 'none',
      medicine: null,
      codes_tried: candidates,
      // hint for the frontend: ask AI fallback
      ai_lookup_recommended: true,
    };
  }

  /** Category counts for category strip in Pharmacy tab */
  async categories() {
    const marketScope = await this.discoveryMarketScope();
    // P14.14: a hot key. HotCache: one aggregation per refresh across the fleet, stale copy served while it refreshes.
    if (this.hotCache) return this.hotCache.get(`med:categories-governed-v1${MedicinesService.discoveryKeySuffix(marketScope)}`, { ttl: 3600, swr: 3600 }, () => this.buildCategories(marketScope));
    const cacheKey = `med:categories-governed-v1${MedicinesService.discoveryKeySuffix(marketScope)}`;
    const cached = await this.redis.getJson<any[]>(cacheKey);
    if (cached) return cached;
    const result = await this.buildCategories(marketScope);
    await this.redis.setJson(cacheKey, result, 3600);
    return result;
  }

  private async buildCategories(marketScope: CatalogueMarketScope | null = null) {
    const agg: any[] = await this.model.aggregate([
      { $match: applyCatalogueMarketScope(this.publicCatalogFilter(), marketScope) },
      { $group: { _id: { cat: '$category', sub: '$sub_category' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);
    const tree: Record<string, { count: number; subs: Record<string, number> }> = {};
    for (const r of agg) {
      const cat = r._id.cat || 'أخرى';
      if (!tree[cat]) tree[cat] = { count: 0, subs: {} };
      tree[cat].count += r.count;
      if (r._id.sub) tree[cat].subs[r._id.sub] = (tree[cat].subs[r._id.sub] || 0) + r.count;
    }
    const result = Object.entries(tree)
      .map(([slug, v]) => ({
        slug,
        count: v.count,
        sub_categories: Object.entries(v.subs)
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 12),
      }))
      .sort((a, b) => b.count - a.count);
    return result;
  }

  /** The brand or form values of the public catalogue (the facet lists the screens offer), from the hot-cached `filters()`; [] when they cannot be read (the callers then fall back to the regex). */
  async facetValues(kind: 'brands' | 'forms'): Promise<string[]> {
    try {
      const all: any = await this.filters();
      return Array.isArray(all?.[kind]) ? all[kind].filter((v: unknown): v is string => typeof v === 'string' && v.length > 0) : [];
    } catch { return []; }
  }

  async filters() {
    // Run 113 (2026-11-10): this was three `distinct` scans of the whole public catalogue (about 21,000 documents each, 6 to 8 s per call) on every cache miss, and a burst of
    // misses ran them in parallel inside mongod, whose memory grew past its container limit until the OOM killer stopped it, again and again. The answer is public data that changes
    // only when the catalogue is published: HotCache builds it once per refresh for the whole fleet (single flight, a stale copy is served while it refreshes), like `categories`.
    const marketScope = await this.discoveryMarketScope();
    if (this.hotCache) return this.hotCache.get(`med:filters-governed-v1${MedicinesService.discoveryKeySuffix(marketScope)}`, { ttl: 1800, swr: 3600 }, () => this.buildFilters(marketScope));
    return this.buildFilters(marketScope);
  }

  private async buildFilters(marketScope: CatalogueMarketScope | null = null) {
    const categories = await this.model.distinct('category', applyCatalogueMarketScope(this.publicCatalogFilter(), marketScope));
    const brands = await this.model.distinct('manufacturer', applyCatalogueMarketScope({ ...this.publicCatalogFilter(), manufacturer: { $ne: null } }, marketScope));
    const forms = await this.model.distinct('form', applyCatalogueMarketScope({ ...this.publicCatalogFilter(), form: { $ne: null } }, marketScope));

    return {
      categories: categories.filter(Boolean),
      brands: brands.filter(Boolean),
      // Needs-review #449: only forms that exist in the public catalogue (no invented fallback list).
      forms: forms.filter(Boolean),
      // #450: the ids GET /medicines accepts as `sort` (the screens translate them); no display text from the server.
      sortOptions: ['relevant', 'most_ordered', 'price_asc', 'price_desc', 'newest'],
    };
  }

  async compare(ids: string[]) {
    if (!ids || !ids.length) return [];
    // batch-1a-web#8: the medicines a public product page shows (published and approved), as the product page reads them;
    // indexing_eligibility only decides search-engine indexing (approval sets it false); the public filter does not ask
    // for it any more, so it is used as it is.
    const marketScope = await this.discoveryMarketScope();
    return this.model.find(applyCatalogueMarketScope({ id: { $in: ids.slice(0, 4) }, ...this.publicCatalogFilter() }, marketScope), { _id: 0, __v: 0 }).lean();
  }

  async getById(id: string) {
    const m = await this.model.findOne({ id, is_deleted: { $ne: true } }, { _id: 0, __v: 0 });
    if (!m) throw new NotFoundException();
    return m;
  }

  async getPublicById(id: string) {
    // M-02 detail family: the list reads are scoped to what the request's market offers, so a
    // direct-id read is scoped the same way — another market's medicine answers not-found here,
    // never the launch catalogue on a non-launch surface. No context / launch market with no
    // registrations configured keeps today's read (resolveCatalogueMarketScope's own rules), so
    // a correct-market medicine is never hidden.
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const m = await this.model.findOne(
      applyCatalogueMarketScope({ id, ...this.publicCatalogFilter() }, marketScope),
      { _id: 0, __v: 0 },
    );
    if (!m) throw new NotFoundException();
    return m;
  }

  /**
   * Enriched details: medicine + alternatives + live stock aggregation + insurance coverage.
   * Single call to power the Medicine Detail screen.
   */
  async details(id: string, userId?: string, lang?: DbLang) {
    const med = await this.getPublicById(id);
    // Product-view signal for the hot-medicines score + recently-viewed (fire & forget)
    try {
      this.conn.collection('product_views').insertOne({ medicine_id: id, user_id: userId || null, createdAt: new Date() }).catch(() => {});
      this.model.updateOne({ id }, { $inc: { usage_count: 1 } }).catch(() => {});
    } catch { /* analytics must never break details */ }
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const [alts, stock] = await Promise.all([
      med.active_ingredient
        ? this.model.find(
            applyCatalogueMarketScope(
              { active_ingredient: med.active_ingredient, id: { $ne: id }, ...this.publicCatalogFilter(), ...NOT_PROMOTABLE_FILTER },
              marketScope,
            ),
            // Needs-review issue 460: the alternative cards also need a picture, the pack and the name in every language.
            {
              _id: 0, id: 1, name_ar: 1, name_en: 1, price: 1, manufacturer: 1, requires_prescription: 1, online_exclusive: 1,
              image_1: 1, images: { $slice: 1 }, package_size: 1,
              ...Object.fromEntries((['ur', 'hi', 'bn', 'tl'] as const).map((lang) => [`translations.${lang}.name`, 1])),
            },
          ).limit(8)
        : [],
      this.aggregateStock(id),
    ]);
    // Lazily refresh denormalized aggregates if stale. The counters are the
    // global launch-market counters: only a launch-market (or context-less
    // legacy) read may refresh them — a non-launch scoped stock total is a
    // market subset and must never overwrite them.
    const stockCtx = currentMarketContext();
    if ((!stockCtx || stockCtx.market_id === SA_MARKET_ID)
      && (stock.aggregate_stock !== (med as any).aggregate_stock || stock.pharmacies_count !== (med as any).pharmacies_count)) {
      this.model.updateOne({ id }, { $set: { aggregate_stock: stock.aggregate_stock, pharmacies_count: stock.pharmacies_count } }).catch(() => {});
    }
    const raw: any = (med as any).toObject ? (med as any).toObject() : med;

    // Unified gallery: images[] + image_1..image_5 + legacy image, deduped, R2-only order preserved
    const gallery = [
      ...(Array.isArray(raw.images) ? raw.images : []),
      raw.image_1, raw.image_2, raw.image_3, raw.image_4, raw.image_5,
      raw.image,
    ].filter((u: any, i: number, arr: any[]) => typeof u === 'string' && u.length > 4 && arr.indexOf(u) === i);

    // Dynamic discount — old_price is the pre-discount price. D-10: never on prescription-only items.
    const rx = raw.requires_prescription === true;
    const price = raw.price || 0;
    const old = rx ? 0 : (raw.old_price || 0);
    const discount_percent = old > price && price > 0 ? Math.round((1 - price / old) * 100) : 0;

    const localizedRaw: any = localizeMedicineStructured(raw, lang);
    if (rx) delete localizedRaw.old_price;
    // Alternatives follow the same rule (each one is checked on its own flag).
    const altsOut = Array.isArray(alts)
      ? alts.map((a: any) => {
        if (a?.requires_prescription !== true) return a;
        const { old_price: _hidden, ...rest } = a?.toObject ? a.toObject() : a;
        return { ...rest, discount_percent: 0, has_discount: false };
      })
      : alts;

    return {
      ...localizedRaw,
      images: gallery,
      image: gallery[0] || raw.image || null,
      discount_percent,
      has_discount: discount_percent > 0,
      // "Potentially Unavailable" badge — visible only after ADMIN approval of a shortage report
      potentially_unavailable: raw.availability_status === 'availability_may_be_limited' || raw.availability_status === 'admin_flagged_shortage',
      discontinued: raw.availability_status === 'discontinued',
      available: raw.availability_status === 'none' || !raw.availability_status,
      alternatives: altsOut,
      stock_status: stock,
    };
  }

  /**
   * Aggregate stock across pharmacies via the inventory collection.
   * `pharmacy_inventory` is a stamped family: unstamped rows are
   * launch-market (SA) legacy, so a public stock total counts only the
   * request market's inventory (SA keeps unstamped + SA-stamped, a
   * non-launch market matches only its own stamped rows). No request
   * context keeps the legacy global read.
   */
  async aggregateStock(medicine_id: string) {
    // We use a soft import to avoid coupling — query the inventory collection directly via the model connection.
    const conn: any = (this.model as any).db;
    const InvModel = conn.models?.PharmacyInventory || conn.model?.('PharmacyInventory');
    if (!InvModel) return { aggregate_stock: 0, pharmacies_count: 0, in_stock: false };
    const match: Record<string, any> = { medicine_id, is_available: true };
    const ctx = currentMarketContext();
    if (ctx) applyStampedMarketFilter(match, ctx.market_id);
    const agg = await InvModel.aggregate([
      { $match: match },
      { $group: { _id: null, total: { $sum: '$stock_qty' }, n: { $sum: { $cond: [{ $gt: ['$stock_qty', 0] }, 1, 0] } } } },
    ]);
    const row = (agg && agg[0]) || { total: 0, n: 0 };
    return { aggregate_stock: row.total || 0, pharmacies_count: row.n || 0, in_stock: (row.total || 0) > 0 };
  }

  async alternatives(id: string) {
    const med = await this.getPublicById(id);
    if (!med.active_ingredient) return [];
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    return this.model.find(
      applyCatalogueMarketScope(
        { active_ingredient: med.active_ingredient, id: { $ne: id }, ...this.publicCatalogFilter(), ...NOT_PROMOTABLE_FILTER },
        marketScope,
      ),
      { _id: 0, __v: 0 },
    ).limit(20);
  }

  /**
   * 22.3: items that patients bought with this one, counted from delivered or completed orders (counts only, no
   * patient data). Never a prescription or controlled item, and a prescription item itself suggests nothing.
   * Each suggestion carries the known interaction warnings against this item.
   */
  async frequentlyBoughtTogether(id: string, limit = 6): Promise<{ med: any; warnings: InteractionHit[] }[]> {
    const source: any = await this.getPublicById(id);
    if (source.requires_prescription === true || source.controlled === true || source.is_rx === true) return [];
    // public and unauthenticated: the scan of the orders runs at most once an hour per item, not once per visitor
    const cacheKey = `med:fbt:v1:${id}:${limit}`;
    const cachedIds = this.redis ? await this.redis.getJson<{ id: string; orders: number }[]>(cacheKey).catch(() => null) : null;
    const pairs: { _id: string; orders: number }[] = cachedIds ? cachedIds.map((p) => ({ _id: p.id, orders: Number(p.orders) })) : await this.coPurchasePairs(id);
    if (!cachedIds && this.redis) await this.redis.setJson(cacheKey, pairs.map((p) => ({ id: String(p._id), orders: p.orders })), 3600).catch(() => undefined);
    if (!pairs.length) return [];
    const counts = new Map<string, number>(pairs.map((p) => [String(p._id), p.orders]));
    const marketScope = await resolveCatalogueMarketScope(this.catalogueRegs, 'medicine');
    const rows: any[] = await this.model.find(
      applyCatalogueMarketScope(
        {
          id: { $in: [...counts.keys()] }, ...this.publicCatalogFilter(), ...NOT_PROMOTABLE_FILTER,
          active: { $ne: false }, availability_status: { $ne: 'discontinued' },
        },
        marketScope,
      ),
      { _id: 0, __v: 0 },
    ).limit(50);
    const sourceNames = medicineNames(source);
    return rows
      .sort((a, b) => (counts.get(String(b.id)) ?? 0) - (counts.get(String(a.id)) ?? 0))
      .slice(0, limit)
      .map((med) => ({ med, warnings: pairInteractions(sourceNames, medicineNames(med)) }));
  }

  /** 22.3: medicine ids bought in the same delivered or completed orders as `id`, with how many orders (counts only). */
  private async coPurchasePairs(id: string): Promise<{ _id: string; orders: number }[]> {
    return (await this.conn.collection('pharmacy_orders').aggregate([
      { $match: { 'items.medicine_id': id, status: { $in: ['delivered', 'completed'] } } },
      { $unwind: '$items' },
      { $match: { 'items.medicine_id': { $type: 'string', $ne: id } } },
      { $group: { _id: '$items.medicine_id', orders: { $addToSet: '$_id' } } },
      { $project: { orders: { $size: '$orders' } } },
      // a pairing seen in fewer than MIN_CO_PURCHASE_ORDERS orders is not shown: one order must not be identifiable
      { $match: { orders: { $gte: MIN_CO_PURCHASE_ORDERS } } },
      { $sort: { orders: -1 } },
      { $limit: 50 },
    ]).toArray()) as unknown as { _id: string; orders: number }[];
  }

  // RULE: Manual entries from patient/doctor/pharmacy are operational immediately.
  // Admin async review later.
  async createManualEntry(data: Partial<Medicine>, byUserId: string, byRole: string) {
    const m = await this.model.create({
      ...this.pickEditable(data),
      verified: false,
      source: byRole,
      created_by_user_id: byUserId,
      created_by_role: byRole,
    });
    this.events.emit(EVENTS.MEDICINE_PENDING_REVIEW, { medicine_id: m.id, by_role: byRole });
    await this.invalidateCache();
    return m;
  }

  // F-B2-3: the legacy review methods approve()/reject()/update()/pendingReview()
  // are DELETED. Their routes have been Gone stubs since the change-requests
  // contract replaced them, an import-graph sweep found no caller anywhere,
  // and update() applied an unwhitelisted $set of the raw caller body to the
  // medicine row — a latent write hole if any route ever re-bound it.
  // Medicine review now lives exclusively in the change-requests flow
  // (approveChangeRequest / adminApproveCatalog / bulk approve).
  // ============ ADMIN CATALOG CRUD ============
  async createCatalog(data: any, byUserId: string) {
    const m = await this.model.create({
      ...data,
      verified: true,
      public_eligibility: false,
      indexing_eligibility: false,
      medical_review_status: 'pending',
      provenance: 'admin_catalog_draft',
      source: 'admin',
      created_by_user_id: byUserId,
      created_by_role: 'admin',
      approved_by: byUserId,
      approved_at: new Date()
    });
    this.events.emit(EVENTS.MEDICINE_APPROVED, { medicine_id: m.id, by: byUserId });
    await this.invalidateCache();
    return m;
  }

  // ═══════════ "Potentially Unavailable" badge — Phase 6 workflow ═══════════
  // Provider reports → status 'pending' (NO badge yet) → ADMIN approves →
  // availability_status flips → badge appears in API. Product ALWAYS stays
  // purchasable — the badge is a warning only.

  /** Provider reports a shortage. Badge does NOT appear until admin approval. */
  async reportShortage(medicineId: string, reporter: { id: string; role: string }, body: { note?: string; quantity_available?: number }) {
    const med: any = await this.getById(medicineId);
    if (!med) throw new NotFoundException('Medicine not found');
    // One open report per medicine per reporter
    const dup = await this.shortageReports.findOne({ medicine_id: medicineId, reporter_id: reporter.id, status: 'pending' });
    if (dup) return { ok: true, report_id: dup.id, note: 'already_reported' };

    const reportId = `shr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await this.shortageReports.insertOne({
      id: reportId,
      medicine_id: medicineId,
      medicine_name: med.name_ar || med.name_en,
      reporter_id: reporter.id,
      reporter_role: reporter.role,
      note: body?.note || null,
      quantity_available: body?.quantity_available ?? null,
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Notify admins (role-based notification → admin dashboard + push)
    await this.notifications.insertOne({
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      role: 'admin',
      title_key: 'بلاغ نقص دواء جديد',
      body_key: `تم الإبلاغ عن نقص في: ${med.name_ar || med.name_en}`,
      type: 'alert',
      priority: 'high',
      data: { screen: '/admin/shortage-reports', report_id: reportId, medicine_id: medicineId },
      is_read: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    this.audit('medicine.shortage_reported', reportId, reporter.id, reporter.role, { medicine_id: medicineId });
    return { ok: true, report_id: reportId, status: 'pending' };
  }

  /** Admin: list shortage reports (filterable by status, paginated). */
  async listShortageReports(status = 'pending', page = 1, limit = 20): Promise<any> {
    const safeLimit = clampPageInt(limit, 30, 100);
    const safePage = clampPageInt(page, 1);
    const filter = status === 'all' ? {} : { status };
    const [rows, total] = await Promise.all([
      this.shortageReports.find(filter, { projection: { _id: 0 } })
        .sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).toArray(),
      this.shortageReports.countDocuments(filter),
    ]);
    const counts = await this.shortageReports.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]).toArray();
    const by_status: Record<string, number> = {};
    for (const c of counts) by_status[c._id] = c.n;
    return { data: rows, total, page: safePage, total_pages: Math.ceil(total / safeLimit), counts: by_status };
  }

  /** Admin: approve → the "Potentially Unavailable" badge becomes visible. */
  async approveShortageReport(reportId: string, adminId: string) {
    const report: any = await this.shortageReports.findOne({ id: reportId });
    if (!report) throw new NotFoundException('Report not found');
    if (report.status !== 'pending') throw new BadRequestException(`Report already ${report.status}`);

    await this.model.updateOne(
      { id: report.medicine_id },
      { $set: { availability_status: 'availability_may_be_limited', shortage_notes: report.note || null, updatedAt: new Date() } },
    );
    await this.shortageReports.updateOne(
      { id: reportId },
      { $set: { status: 'approved', reviewed_by: adminId, reviewed_at: new Date(), updatedAt: new Date() } },
    );
    // Auto-reject other pending reports for the same medicine (superseded)
    await this.shortageReports.updateMany(
      { medicine_id: report.medicine_id, status: 'pending', id: { $ne: reportId } },
      { $set: { status: 'superseded', updatedAt: new Date() } },
    );
    this.audit('medicine.shortage_approved', reportId, adminId, 'admin', { medicine_id: report.medicine_id });
    await this.invalidateCache();
    return { ok: true, badge: 'availability_may_be_limited' };
  }

  /** Admin: reject → no badge; product keeps selling normally. */
  async rejectShortageReport(reportId: string, adminId: string, reason?: string) {
    const report: any = await this.shortageReports.findOne({ id: reportId });
    if (!report) throw new NotFoundException('Report not found');
    if (report.status !== 'pending') throw new BadRequestException(`Report already ${report.status}`);
    await this.shortageReports.updateOne(
      { id: reportId },
      { $set: { status: 'rejected', reviewed_by: adminId, reviewed_at: new Date(), rejection_reason: reason || null, updatedAt: new Date() } },
    );
    this.audit('medicine.shortage_rejected', reportId, adminId, 'admin', { medicine_id: report.medicine_id, reason });
    return { ok: true };
  }

  /** One per-item change-log row ({ field, before, after, reason, changed_by }) in the history the admin quick
   *  edit reads (GET admin/catalog/:id/price-history); price keeps its own before_price/after_price rows. */
  private async logFieldChange(medicineId: string, field: string, before: unknown, after: unknown, reason: string | null, adminId: string) {
    await this.priceHistory.insertOne({ id: `mch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, medicine_id: medicineId, field, before, after, reason, changed_by: adminId, createdAt: new Date() });
  }

  /** Admin: clear the badge when stock normalizes. */
  async clearShortageBadge(medicineId: string, adminId: string) {
    const med: any = await this.model.findOne({ id: medicineId }, { _id: 0, availability_status: 1 });
    await this.model.updateOne(
      { id: medicineId },
      { $set: { availability_status: 'none', shortage_notes: null, updatedAt: new Date() } },
    );
    const prevStatus = med?.availability_status || 'none';
    if (med && prevStatus !== 'none') await this.logFieldChange(medicineId, 'availability_status', prevStatus, 'none', null, adminId);
    this.audit('medicine.shortage_badge_cleared', medicineId, adminId, 'admin', {});
    await this.invalidateCache();
    return { ok: true };
  }

  /** Admin: set availability explicitly — Available | May be unavailable | Discontinued (future) */
  async setAvailability(medicineId: string, adminId: string, status: string, reason?: string) {
    const allowed = ['none', 'availability_may_be_limited', 'admin_flagged_shortage', 'discontinued'];
    if (!allowed.includes(status)) throw new BadRequestException(`status must be one of: ${allowed.join(', ')}`);
    const med: any = await this.model.findOne({ id: medicineId }, { _id: 0, availability_status: 1 });
    if (!med) throw new NotFoundException('الصنف غير موجود');
    await this.model.updateOne({ id: medicineId }, { $set: { availability_status: status, updatedAt: new Date() } });
    const prevStatus = med.availability_status || 'none';
    const why = String(reason || '').trim() || null;
    if (prevStatus !== status) await this.logFieldChange(medicineId, 'availability_status', prevStatus, status, why, adminId);
    this.audit('medicine.availability_changed', medicineId, adminId, 'admin', { status, before: prevStatus, reason: why });
    await this.invalidateCache();
    return { ok: true, status };
  }

  // ═══════════ Medicine image suggestion workflow (Phase 2) ═══════════
  // Pharmacy suggests an image (uploaded via POST /storage first) → pending →
  // ADMIN approves → R2 object becomes the medicine image, old R2 image deleted.

  private get imageSuggestions() { return this.conn.collection('medicine_image_suggestions'); }
  private get storageObjects() { return this.conn.collection('storage_objects'); }

  /** Immutable audit trail for sensitive admin/provider actions (system_events). */
  private audit(type: string, entityId: string, actorId: string, actorRole: string, meta?: any) {
    this.conn.collection('system_events').insertOne({
      type,
      entity_type: type.split('.')[0],
      entity_id: entityId,
      actor_account_id: actorId,
      actor_role: actorRole,
      meta: meta || {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }).catch(() => { /* audit must never break the action */ });
  }

  /** Provider suggests a new image for a medicine. */
  async suggestImage(medicineId: string, reporter: { id: string; role: string }, body: { storage_id?: string; image_url?: string; note?: string }) {
    // Public door: the medicine must be public AND offered in the request
    // market (getPublicById scope) — another market's catalogue item is
    // not-found here, never a suggestion target on this surface.
    const med: any = await this.getPublicById(medicineId);
    if (!med) throw new NotFoundException('Medicine not found');
    if (!body?.storage_id && !body?.image_url) throw new BadRequestException('storage_id or image_url is required');

    // Resolve the uploaded object (must exist and not be deleted)
    let resolvedUrl = body.image_url || null;
    if (body.storage_id) {
      const obj: any = await this.storageObjects.findOne({ id: body.storage_id, deleted: { $ne: true } });
      if (!obj) throw new NotFoundException('Uploaded image not found');
      assertScanned(obj);
      resolvedUrl = obj.external_url || `/api/v1/storage/${obj.id}`;
    }

    // Guests share the synthetic id 'guest' — dedupe only for real accounts,
    // otherwise one visitor's pending suggestion would swallow everyone else's.
    if (reporter.id !== 'guest') {
      const dup = await this.imageSuggestions.findOne({ medicine_id: medicineId, suggested_by: reporter.id, status: 'pending' });
      if (dup) return { ok: true, suggestion_id: dup.id, note: 'already_pending' };
    }

    const id = `mgi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await this.imageSuggestions.insertOne({
      id,
      market_id: currentMarketContext()?.market_id ?? SA_MARKET_ID,
      medicine_id: medicineId,
      medicine_name: med.name_ar || med.name_en,
      current_image: med.image || null,
      suggested_url: resolvedUrl,
      storage_id: body.storage_id || null,
      suggested_by: reporter.id,
      suggested_by_role: reporter.role,
      note: body?.note || null,
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await this.notifications.insertOne({
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      role: 'admin',
      title_key: 'اقتراح صورة دواء جديد',
      body_key: `تم اقتراح صورة للصنف: ${med.name_ar || med.name_en}`,
      type: 'alert',
      priority: 'normal',
      data: { screen: '/admin/image-suggestions', suggestion_id: id, medicine_id: medicineId },
      is_read: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return { ok: true, suggestion_id: id, status: 'pending' };
  }

  /** Admin: list image suggestions. */
  async listImageSuggestions(status = 'pending', page = 1, limit = 20): Promise<any> {
    const safeLimit = clampPageInt(limit, 30, 100);
    const filter = status === 'all' ? {} : { status };
    const [rows, total] = await Promise.all([
      this.imageSuggestions.find(filter, { projection: { _id: 0 } })
        .sort({ createdAt: -1 }).skip((clampPageInt(page, 1) - 1) * safeLimit).limit(safeLimit).toArray(),
      this.imageSuggestions.countDocuments(filter),
    ]);
    return { data: rows, total, page: clampPageInt(page, 1), total_pages: Math.ceil(total / safeLimit) };
  }

  /** Admin: approve → new image goes live in R2, old one deleted, DB updated. */
  async approveImageSuggestion(suggestionId: string, adminId: string) {
    const s: any = await this.imageSuggestions.findOne({ id: suggestionId });
    if (!s) throw new NotFoundException('Suggestion not found');
    if (s.status !== 'pending') throw new BadRequestException(`Suggestion already ${s.status}`);

    const med: any = await this.getById(s.medicine_id);
    if (!med) throw new NotFoundException('Medicine not found');

    // Update the medicine image (main + first slot)
    await this.model.updateOne(
      { id: s.medicine_id },
      { $set: { image: s.suggested_url, image_1: s.suggested_url, updatedAt: new Date() } },
    );
    // Physically delete the OLD image from R2 (event handled by storage module)
    if (med.image && med.image !== s.suggested_url) {
      this.events.emit('storage.delete_by_url', { url: med.image });
    }
    await this.imageSuggestions.updateOne(
      { id: suggestionId },
      { $set: { status: 'approved', reviewed_by: adminId, reviewed_at: new Date(), updatedAt: new Date() } },
    );
    this.audit('medicine.image_approved', suggestionId, adminId, 'admin', { medicine_id: s.medicine_id, new_image: s.suggested_url });
    await this.invalidateCache();
    return { ok: true, medicine_id: s.medicine_id, new_image: s.suggested_url, old_image_deleted: !!med.image };
  }

  /** Admin: reject an image suggestion. */
  async rejectImageSuggestion(suggestionId: string, adminId: string, reason?: string) {
    const s: any = await this.imageSuggestions.findOne({ id: suggestionId });
    if (!s) throw new NotFoundException('Suggestion not found');
    if (s.status !== 'pending') throw new BadRequestException(`Suggestion already ${s.status}`);
    await this.imageSuggestions.updateOne(
      { id: suggestionId },
      { $set: { status: 'rejected', reviewed_by: adminId, reviewed_at: new Date(), rejection_reason: reason || null, updatedAt: new Date() } },
    );
    this.audit('medicine.image_rejected', suggestionId, adminId, 'admin', { medicine_id: s.medicine_id, reason });
    return { ok: true };
  }

  async deleteCatalog(id: string) {
    const m = await this.model.findOneAndUpdate({ id }, { $set: { is_deleted: true } }, { new: true });
    if (!m) throw new NotFoundException();
    // Physically remove the medicine image from S3/R2 (if it lives there)
    if ((m as any).image) this.events.emit('storage.delete_by_url', { url: (m as any).image });
    await this.invalidateCache();
    return { ok: true };
  }

  // ============ BULK IMPORT (CSV / JSON) ============
  /**
   * Bulk imports stay UNVERIFIED until admin approves them — they're operational
   * (returned in search) but flagged so the admin can validate.
   */
  async bulkImport(rows: any[], byUserId: string, byRole: string, autoApprove = false) {
    const created: any[] = [];
    const failed: any[] = [];
    for (const r of rows) {
      try {
        const name_ar = String(r.name_ar || r['name ar'] || r['اسم عربي'] || '').trim();
        if (!name_ar) { failed.push({ row: r, error: 'missing name_ar' }); continue; }
        const doc: any = {
          name_ar,
          name_en: String(r.name_en || r['name en'] || r['english name'] || '').trim() || undefined,
          active_ingredient: String(r.active_ingredient || r['active ingredient'] || r['المادة الفعالة'] || '').trim() || undefined,
          manufacturer: String(r.manufacturer || r['الشركة'] || '').trim() || undefined,
          category: String(r.category || 'medications').trim() || 'medications',
          price: Number(r.price ?? r['السعر'] ?? 0) || 0,
          description_ar: r.description_ar || undefined,
          description_en: r.description_en || undefined,
          requires_prescription: !!(r.requires_prescription === true || String(r.requires_prescription || '').toLowerCase() === 'true' || r['rx'] === '1'),
          image: r.image || undefined,
          source: 'bulk_import',
          created_by_user_id: byUserId,
          created_by_role: byRole,
          verified: !!autoApprove,
          // Imports remain hidden until an explicit medical publication review.
          public_eligibility: false,
          indexing_eligibility: false,
          medical_review_status: 'pending',
          provenance: 'bulk_import_pending_review',
          approved_at: autoApprove ? new Date() : undefined,
          approved_by: autoApprove ? byUserId : undefined,
        };
        // Upsert by name_ar to avoid duplicates
        const m = await this.model.findOneAndUpdate(
          { name_ar: doc.name_ar },
          { $setOnInsert: doc },
          { upsert: true, new: true, projection: { _id: 0, __v: 0 } },
        );
        created.push(m);
        if (!autoApprove) this.events.emit(EVENTS.MEDICINE_PENDING_REVIEW, { medicine_id: m.id, by_role: byRole });
      } catch (e: any) {
        failed.push({ row: r, error: e.message });
      }
    }
        await this.invalidateCache();
    return { ok: true, imported: created.length, failed: failed.length, failed_rows: failed.slice(0, 20), needs_review: !autoApprove };
  }

  parseCsv(csv: string): any[] {
    if (typeof csv !== 'string' || csv.length > 5_000_000) throw new BadRequestException('csv_too_large');
    const lines = csv.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return [];
    if (lines.length > 10_001) throw new BadRequestException('csv_too_many_rows');
    const headers = this.splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    return lines.slice(1).map((line) => {
      const cells = this.splitCsvLine(line);
      const obj: any = {};
      headers.forEach((h, i) => { obj[h] = (cells[i] || '').trim(); });
      return obj;
    });
  }
  private splitCsvLine(line: string): string[] {
    if (typeof line !== 'string' || line.length > 20_000) throw new BadRequestException('csv_line_too_long');
    const out: string[] = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') { inQ = !inQ; }
      else if (c === ',' && !inQ) { out.push(cur); cur = ''; }
      else { cur += c; }
    }
    out.push(cur);
    return out;
  }

  // ═══════════ Unified catalog change-request workflow ═══════════
  // ANY user (patient / provider / pharmacist) can propose ANY change to a
  // catalog item — field edit, image removal, shortage badge, duplicate
  // removal, a brand-new item, or free-form. Nothing goes live until an
  // ADMIN approves; every decision is audited in system_events.

  private get changeRequests() { return this.conn.collection('catalog_change_requests'); }

  /** Fields a change-request (or admin direct edit) may touch — mass-assignment whitelist. */
  /** Editable fields whose change needs a fresh medical review before the item is public again. */
  static readonly REVIEW_FIELDS = new Set([
    'name_ar', 'name_en', 'active_ingredient', 'generic_name', 'description_ar', 'description_en', 'dosage_ar', 'dosage_en',
    'form', 'strength', 'usage_instructions_ar', 'usage_instructions_en', 'requires_prescription',
    'indications_ar', 'indications_en', 'contraindications_ar', 'contraindications_en',
    'warnings_ar', 'warnings_en', 'side_effects_ar', 'side_effects_en', 'precautions_ar', 'precautions_en', 'interactions',
  ]);

  static readonly EDITABLE_FIELDS = [
    'name_ar', 'name_en', 'active_ingredient', 'generic_name', 'manufacturer',
    'category', 'sub_category', 'brand', 'description_ar', 'description_en', 'dosage_ar', 'dosage_en',
    'form', 'strength', 'usage_instructions_ar', 'usage_instructions_en',
    'requires_prescription', 'controlled', 'online_exclusive', 'barcode', 'price', 'sfda_price', 'images', 'image',
    'indications_ar', 'indications_en', 'contraindications_ar', 'contraindications_en',
    'warnings_ar', 'warnings_en', 'side_effects_ar', 'side_effects_en',
    'precautions_ar', 'precautions_en', 'interactions', 'package_size', 'storage_conditions', 'storage_conditions_ar', 'storage_conditions_en',
  ];

  /** Decision 10 / needs-review admin-catalogue#20: the prescription and controlled flags are as sensitive as the
   *  price, so changing either needs a typed reason (>= 5 chars) that the per-item change log keeps. */
  static readonly REASON_REQUIRED_FLAGS = ['requires_prescription', 'controlled'] as const;

  static assertFlagChangeReason(med: Record<string, unknown>, clean: Record<string, unknown>, patch: { reason?: unknown } | null | undefined) {
    const changed = MedicinesService.REASON_REQUIRED_FLAGS.some((f) => clean[f] !== undefined && !!clean[f] !== !!med[f]);
    if (changed && String(patch?.reason || '').trim().length < 5) throw new BadRequestException('flag_change_reason_required');
  }

  static readonly CHANGE_TYPES = ['field_edit', 'image_remove', 'shortage_badge', 'duplicate_remove', 'new_item', 'other'];

  /** Fields only an admin edit may set: they are commercial claims, never accepted from a pharmacy's suggestion (#456, #1601). */
  static readonly ADMIN_ONLY_FIELDS = ['covered_by_insurance'] as const;

  /** The editable fields plus the admin-only ones; `covered_by_insurance` is normalised and validated by `normaliseInsurers`. */
  private pickAdminEditable(obj: any): any {
    const out = this.pickEditable(obj);
    for (const f of MedicinesService.ADMIN_ONLY_FIELDS) if (obj && obj[f] !== undefined) out[f] = obj[f];
    return out;
  }

  /** Company ids that cover the medicine: unique, each an active company of the catalogue; anything else is refused. */
  private async normaliseInsurers(obj: any): Promise<void> {
    if (!obj || obj.covered_by_insurance === undefined) return;
    const ids = [...new Set((Array.isArray(obj.covered_by_insurance) ? obj.covered_by_insurance : []).map((x: unknown) => String(x).trim()).filter(Boolean))] as string[];
    if (ids.length) {
      const found = await this.conn.collection(CATALOG_COLLECTIONS.insurance_companies).find({ id: { $in: ids }, $and: [{ active: { $ne: false } }, { is_active: { $ne: false } }] }, { projection: { id: 1 } }).toArray();
      if (found.length !== ids.length) throw new BadRequestException('insurance_company_not_found');
    }
    obj.covered_by_insurance = ids;
  }

  private pickEditable(obj: any): any {
    const out: any = {};
    for (const f of MedicinesService.EDITABLE_FIELDS) {
      if (obj && obj[f] !== undefined) out[f] = obj[f];
    }
    return out;
  }

  private notifyAdmin(title: string, body: string, data: any) {
    return this.notifications.insertOne({
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      role: 'admin', title_key: title, body_key: body, type: 'alert', priority: 'normal',
      data, is_read: false, createdAt: new Date(), updatedAt: new Date(),
    }).catch(() => {});
  }

  /** User proposes a change to an existing catalog item. */
  static readonly GUEST_PENDING_PER_ITEM = 10;

  async suggestChange(medicineId: string, reporter: { id: string; role: string }, body: { type?: string; changes?: any; note?: string }) {
    const med: any = await this.getPublicById(medicineId);
    if (!med) throw new NotFoundException('الصنف غير موجود');
    const type = String(body?.type || '');
    if (!MedicinesService.CHANGE_TYPES.includes(type) || type === 'new_item') {
      throw new BadRequestException(`type must be one of: ${MedicinesService.CHANGE_TYPES.filter(t => t !== 'new_item').join(', ')}`);
    }
    const changes = this.pickEditable(body?.changes);
    if (type === 'field_edit' && Object.keys(changes).length === 0) {
      throw new BadRequestException('changes must include at least one editable field');
    }
    // Snapshot current values so the admin sees a real old→new diff
    const current: any = {};
    for (const f of Object.keys(changes)) current[f] = med[f] ?? null;

    if (reporter.id !== 'guest') {
      const dup = await this.changeRequests.findOne({ medicine_id: medicineId, reporter_id: reporter.id, type, status: 'pending' });
      if (dup) return { ok: true, request_id: dup.id, note: 'already_pending' };
    } else {
      // guests share one id, so the per-account duplicate guard cannot apply: cap what an anonymous visitor can leave waiting for one item, or the admin inbox floods
      const waiting = await this.changeRequests.countDocuments({ medicine_id: medicineId, reporter_id: 'guest', status: 'pending' });
      if (waiting >= MedicinesService.GUEST_PENDING_PER_ITEM) throw new HttpException('too_many_pending_suggestions', HttpStatus.TOO_MANY_REQUESTS);
    }

    const id = `ccr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await this.changeRequests.insertOne({
      id, type, medicine_id: medicineId,
      market_id: currentMarketContext()?.market_id ?? SA_MARKET_ID,
      medicine_name: med.name_ar || med.name_en,
      changes, current_values: current,
      note: body?.note || null,
      reporter_id: reporter.id, reporter_role: reporter.role,
      status: 'pending', createdAt: new Date(), updatedAt: new Date(),
    });
    await this.notifyAdmin('اقتراح تعديل على صنف', `اقتراح ${type} على: ${med.name_ar || med.name_en}`, { screen: '/admin/catalog-suggestions', request_id: id });
    this.audit('medicine.change_suggested', id, reporter.id, reporter.role, { medicine_id: medicineId, type });
    return { ok: true, request_id: id, status: 'pending' };
  }

  /** User proposes a catalog item that does not exist yet. */
  async suggestNewItem(reporter: { id: string; role: string }, body: any) {
    const data = this.pickEditable(body);
    if (!data.name_ar && !data.name_en) throw new BadRequestException('name_ar or name_en is required');
    const id = `ccr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await this.changeRequests.insertOne({
      id, type: 'new_item', medicine_id: null,
      market_id: currentMarketContext()?.market_id ?? SA_MARKET_ID,
      medicine_name: data.name_ar || data.name_en,
      changes: data, current_values: {},
      note: body?.note || null,
      reporter_id: reporter.id, reporter_role: reporter.role,
      status: 'pending', createdAt: new Date(), updatedAt: new Date(),
    });
    await this.notifyAdmin('اقتراح صنف جديد', `اقتراح إضافة: ${data.name_ar || data.name_en}`, { screen: '/admin/catalog-suggestions', request_id: id });
    this.audit('medicine.new_item_suggested', id, reporter.id, reporter.role, { name: data.name_ar || data.name_en });
    return { ok: true, request_id: id, status: 'pending' };
  }

  /** Admin: list change requests with filters. */
  async listChangeRequests(status = 'pending', type?: string, page = 1, limit = 20): Promise<any> {
    const safeLimit = clampPageInt(limit, 30, 100);
    const filter: any = status === 'all' ? {} : { status };
    if (type) filter.type = type;
    const [rows, total] = await Promise.all([
      this.changeRequests.find(filter, { projection: { _id: 0 } })
        .sort({ createdAt: -1 }).skip((clampPageInt(page, 1) - 1) * safeLimit).limit(safeLimit).toArray(),
      this.changeRequests.countDocuments(filter),
    ]);
    return { data: rows, total, page: clampPageInt(page, 1), total_pages: Math.ceil(total / safeLimit) };
  }

  /** Admin: approve → the proposed change is applied to the catalog NOW.
   *  Supports PARTIAL approval: `approved_fields` limits which suggested
   *  fields go live, and `overrides` lets the admin edit values before
   *  approval (both still pass through the EDITABLE_FIELDS whitelist). */
  async approveChangeRequest(requestId: string, adminId: string, opts: { overrides?: any; approved_fields?: string[] } = {}) {
    const r: any = await this.changeRequests.findOne({ id: requestId });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'pending' && r.status !== 'needs_info') throw new BadRequestException(`Request already ${r.status}`);

    const overrides = this.pickEditable(opts?.overrides);
    let rejectedFields: string[] = [];
    let applied: any = {};
    if (r.type === 'field_edit') {
      let patch = this.pickEditable(r.changes);
      if (Array.isArray(opts?.approved_fields)) {
        const keep = new Set(opts.approved_fields.filter(f => MedicinesService.EDITABLE_FIELDS.includes(f)));
        rejectedFields = Object.keys(patch).filter(f => !keep.has(f));
        patch = Object.fromEntries(Object.entries(patch).filter(([f]) => keep.has(f)));
      }
      patch = { ...patch, ...overrides };
      if (Object.keys(patch).length === 0) throw new BadRequestException('Nothing to apply');
      await this.model.updateOne({ id: r.medicine_id }, { $set: { ...patch, updatedAt: new Date() } });
      applied = patch;
    } else if (r.type === 'image_remove') {
      const med: any = await this.getById(r.medicine_id);
      if (med?.image) this.events.emit('storage.delete_by_url', { url: med.image });
      await this.model.updateOne({ id: r.medicine_id }, { $set: { image: null, image_1: null, updatedAt: new Date() } });
      applied = { image: null };
    } else if (r.type === 'shortage_badge') {
      await this.model.updateOne({ id: r.medicine_id }, { $set: { availability_status: 'admin_flagged_shortage', updatedAt: new Date() } });
      applied = { availability_status: 'admin_flagged_shortage' };
    } else if (r.type === 'duplicate_remove') {
      await this.model.updateOne({ id: r.medicine_id }, { $set: { is_deleted: true, updatedAt: new Date() } });
      applied = { is_deleted: true };
    } else if (r.type === 'new_item') {
      const data = { ...this.pickEditable(r.changes), ...overrides };
      const created = await this.createCatalog({ ...data, verified: true }, adminId);
      applied = { new_medicine_id: created.id };
    } else if (r.type === 'ingredients_review') {
      // Issue 1556 PR 2: the admin's own values for a row the parser could not read with confidence. Only the values the
      // admin sends are written, each checked against the closed lists; the parser's guess is never written.
      const checked = checkReviewedIngredients(opts?.overrides);
      if (checked.ok === false) throw new BadRequestException(checked.error);
      await this.model.updateOne(
        { id: r.medicine_id },
        { $set: { ...checked.patch, ingredients_status: 'reviewed', ingredients_reviewed_by: adminId, updatedAt: new Date() } },
      );
      applied = checked.patch;
    }
    // 'other' → informational; approval just acknowledges it.

    await this.changeRequests.updateOne(
      { id: requestId },
      { $set: { status: rejectedFields.length ? 'partially_approved' : 'approved', reviewed_by: adminId, reviewed_at: new Date(), applied, rejected_fields: rejectedFields, updatedAt: new Date() } },
    );
    this.audit('medicine.change_approved', requestId, adminId, 'admin', { type: r.type, medicine_id: r.medicine_id, applied, rejected_fields: rejectedFields });
    await this.invalidateCache();
    return { ok: true, applied };
  }

  /** Admin: reject with a reason the reporter can see. */
  async rejectChangeRequest(requestId: string, adminId: string, reason?: string) {
    const r: any = await this.changeRequests.findOne({ id: requestId });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'pending' && r.status !== 'needs_info') throw new BadRequestException(`Request already ${r.status}`);
    await this.changeRequests.updateOne(
      { id: requestId },
      { $set: { status: 'rejected', reviewed_by: adminId, reviewed_at: new Date(), rejection_reason: reason || null, updatedAt: new Date() } },
    );
    this.audit('medicine.change_rejected', requestId, adminId, 'admin', { type: r.type, medicine_id: r.medicine_id, reason });
    return { ok: true };
  }

  /** Notify a registered reporter about their change request (guests have no account to notify). */
  private notifyReporter(r: any, title: string, body: string) {
    if (!r?.reporter_id || r.reporter_id === 'guest') return Promise.resolve();
    return this.notifications.insertOne({
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      user_id: r.reporter_id, role: r.reporter_role || 'patient', title_key: title, body_key: body, type: 'info', priority: 'normal',
      data: { screen: '/medicines', request_id: r.id }, is_read: false, createdAt: new Date(), updatedAt: new Date(),
    }).catch(() => {});
  }

  /** Admin: ask the reporter for clarification (Q59 needs_info state) — the request waits
   *  in needs_info with the admin's message until the reporter responds or the admin decides. */
  async requestChangeInfo(requestId: string, adminId: string, message: string) {
    const text = String(message || '').trim();
    if (!text) throw new BadRequestException('message is required');
    const r: any = await this.changeRequests.findOne({ id: requestId });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'pending' && r.status !== 'needs_info') throw new BadRequestException(`Request already ${r.status}`);
    await this.changeRequests.updateOne(
      { id: requestId },
      { $set: { status: 'needs_info', info_request: { message: text, by: adminId, at: new Date() }, reviewed_by: adminId, reviewed_at: new Date(), updatedAt: new Date() } },
    );
    this.audit('medicine.change_info_requested', requestId, adminId, 'admin', { type: r.type, medicine_id: r.medicine_id });
    await this.notifyReporter(r, 'مطلوب استيضاح عن اقتراحك', text);
    return { ok: true, status: 'needs_info' };
  }

  /** Reporter: answer a needs_info request — updated fields merge over the original
   *  suggestion (editable whitelist only) and the request returns to pending. */
  async respondToChangeRequest(requestId: string, reporter: { id: string; role: string }, body: { changes?: any; note?: string }) {
    const r: any = await this.changeRequests.findOne({ id: requestId });
    if (!r) throw new NotFoundException('Request not found');
    if (!reporter?.id || reporter.id === 'guest' || r.reporter_id !== reporter.id) throw new ForbiddenException('not_your_request');
    if (r.status !== 'needs_info') throw new BadRequestException(`Request is ${r.status}, not needs_info`);
    const extra = this.pickEditable(body?.changes);
    const changes = { ...(r.changes || {}), ...extra };
    if ((r.type === 'new_item') && !changes.name_ar && !changes.name_en) throw new BadRequestException('name_ar or name_en is required');
    await this.changeRequests.updateOne(
      { id: requestId },
      { $set: { status: 'pending', changes, info_response: { note: body?.note || null, at: new Date() }, updatedAt: new Date() } },
    );
    await this.notifyAdmin('رد على طلب استيضاح', `وصل رد على الاقتراح: ${r.medicine_name || r.medicine_id || ''}`, { screen: '/admin/catalog-suggestions', request_id: requestId });
    this.audit('medicine.change_info_responded', requestId, reporter.id, reporter.role, { type: r.type, medicine_id: r.medicine_id });
    return { ok: true, status: 'pending' };
  }

  /** Reporter: their own change requests (any status), newest first. */
  async listMyChangeRequests(reporterId: string, status?: string, page = 1, limit = 20): Promise<any> {
    const safeLimit = clampPageInt(limit, 30, 100);
    const filter: any = { reporter_id: reporterId };
    if (status && status !== 'all') filter.status = status;
    const [rows, total] = await Promise.all([
      this.changeRequests.find(filter, { projection: { _id: 0 } })
        .sort({ createdAt: -1 }).skip((clampPageInt(page, 1) - 1) * safeLimit).limit(safeLimit).toArray(),
      this.changeRequests.countDocuments(filter),
    ]);
    return { data: rows, total, page: clampPageInt(page, 1), total_pages: Math.ceil(total / safeLimit) };
  }

  /** Admin: direct edit of any catalog item (search → edit → save, no request needed). */
  /** Admin catalog browser: paginated, searchable, incl. soft-deleted filter. */
  async adminListCatalog(opts: { q?: string; category?: string; page?: number; limit?: number; includeDeleted?: boolean; status?: string }) {
    const page = clampPageInt(opts.page, 1);
    const limit = clampPageInt(opts.limit, 25, 100);
    const filter: any = {};
    // B-4 (#947): items-to-review queue — the catalog manager filters by
    // medical review status. Allowlisted: exact match, never a regex.
    if (opts.status && ['pending', 'approved', 'rejected', 'suspended'].includes(opts.status)) {
      filter.medical_review_status = opts.status;
    }
    // AuditPlugin auto-hides deleted docs unless the query pins is_deleted:true —
    // so includeDeleted needs two parallel queries (active + deleted) merged.
    if (opts.category) filter.category = opts.category;
    if (opts.q?.trim()) {
      const rx = new RegExp(opts.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name_ar: rx }, { name_en: rx }, { active_ingredient: rx }, { barcode: rx }, { manufacturer: rx }, { brand: rx }];
    }
    if (opts.includeDeleted) {
      // The AuditPlugin hooks aggregate(): a pipeline that never mentions
      // is_deleted is narrowed to live docs. This branch deliberately wants
      // every doc, so the second stage pins that intent explicitly (the
      // tautology also keeps legacy rows that predate the is_deleted field,
      // which $ne:true matches).
      const [res] = await this.model.model.aggregate([
        { $match: filter },
        { $match: { $or: [{ is_deleted: true }, { is_deleted: { $ne: true } }] } },
        { $sort: { updatedAt: -1 } },
        { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
      ]);
      const total = res?.total?.[0]?.n || 0;
      return { data: res?.data || [], total, page, pages: Math.ceil(total / limit) };
    }
    const [items, total] = await Promise.all([
      this.model.find({ ...filter, is_deleted: { $ne: true } }).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.model.countDocuments({ ...filter, is_deleted: { $ne: true } }),
    ]);
    return { data: items, total, page, pages: Math.ceil(total / limit) };
  }

  /** Admin: create a brand-new catalog item (all editable fields accepted). */
  async adminCreateCatalog(body: any, adminId: string) {
    await this.normaliseInsurers(body);
    const clean = this.pickAdminEditable(body);
    if (!clean.name_ar && !clean.name_en) throw new BadRequestException('name_ar أو name_en مطلوب');
    const id = require('crypto').randomUUID();
    const doc = {
      id,
      ...clean,
      categories: clean.category ? [clean.category, ...(clean.sub_category ? [clean.sub_category] : [])] : [],
      images: Array.isArray(clean.images) ? clean.images : (clean.image ? [clean.image] : []),
      price: Number(clean.price) || 0,
      is_deleted: false,
      deleted_at: null,
      source: 'admin_console',
      verified: true,
      public_eligibility: false,
      indexing_eligibility: false,
      medical_review_status: 'pending',
      provenance: 'admin_catalog_draft',
      usage_count: 0,
      search_text: [clean.name_ar, clean.name_en, clean.active_ingredient, clean.manufacturer, clean.brand].filter(Boolean).join(' ').toLowerCase(),
      created_by: adminId,
      updated_by: adminId,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await this.model.create(doc as any);
    await this.priceHistory.insertOne({ id: `mph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, medicine_id: id, before_price: null, after_price: doc.price, reason: String(body?.reason || 'إنشاء صنف جديد'), changed_by: adminId, createdAt: new Date() });
    this.audit('medicine.admin_create', id, adminId, 'admin', { after: clean });
    await this.invalidateCache();
    return { ok: true, id };
  }

  /** Admin: soft-delete (hidden everywhere) or restore a catalog item. */
  async adminSetDeleted(medicineId: string, deleted: boolean, adminId: string) {
    // The global AuditPlugin auto-filters out soft-deleted docs unless the query
    // explicitly pins is_deleted — so pin it to the state we're transitioning FROM.
    const med: any = await this.model.findOne({ id: medicineId, is_deleted: !deleted }, { _id: 0, __v: 0 }).lean();
    if (!med) throw new NotFoundException(deleted ? 'الصنف غير موجود' : 'الصنف غير موجود أو ليس محذوفاً');
    // updateOne IS hooked by the plugin under the same rule as the reads; the
    // pin below names the state being transitioned FROM, which stays
    // compatible: deleting pins is_deleted:false (the hook's added $ne:true
    // still matches), restoring pins is_deleted:true (the hook defers to it).
    await this.model.updateOne({ id: medicineId, is_deleted: !deleted }, { $set: { is_deleted: deleted, deleted_at: deleted ? new Date() : null, updated_by: adminId, updatedAt: new Date() } });
    this.audit(deleted ? 'medicine.admin_soft_delete' : 'medicine.admin_restore', medicineId, adminId, 'admin', {});
    await this.invalidateCache();
    return { ok: true, is_deleted: deleted };
  }

  /** P6.0: direct medical-review decision — approve surfaces the item publicly. */
  async adminApproveCatalog(medicineId: string, approve: boolean, adminId: string) {
    const med: any = await this.model.findOne({ id: medicineId }, { _id: 0, __v: 0 }).lean();
    if (!med) throw new NotFoundException('الصنف غير موجود');
    // F8: a waiting revision is published (applied as the approver's edit) or discarded; the approved version stays.
    if (med.pending_revision && typeof med.pending_revision === 'object') {
      const changes = { ...(med.pending_revision.changes || {}) };
      await this.model.updateOne({ id: medicineId }, { $set: { pending_revision: null } });
      if (approve) {
        await this.applyCatalogEdit(medicineId, changes, adminId);
        this.audit('medicine.revision_approved', medicineId, adminId, 'admin', { changes, submitted_by: med.pending_revision.submitted_by });
      } else {
        this.audit('medicine.revision_rejected', medicineId, adminId, 'admin', { changes, submitted_by: med.pending_revision.submitted_by });
      }
      await this.invalidateCache();
      return { ok: true, id: medicineId, revision: approve ? 'approved' : 'rejected', medical_review_status: med.medical_review_status };
    }
    // S4: approval is the governed activation path for search visibility,
    // the same shape as provider approval (which sets indexing_eligibility
    // on approval). A medicine additionally has to be complete (slug, name,
    // price — medicine-indexing-eligibility.ts): an approved-but-incomplete
    // import stays public to patients but out of sitemaps/IndexNow/llms/
    // merchant until it is completed and re-approved. Rejection deactivates
    // indexing, as provider rejection does. Governance is unchanged:
    // publication still requires public_eligibility + approved +
    // indexing_eligibility everywhere it is read.
    const indexing = indexingEligibilityOnReview(med, approve);
    await this.model.updateOne(
      { id: medicineId },
      { $set: { medical_review_status: approve ? 'approved' : 'rejected', public_eligibility: !!approve, indexing_eligibility: indexing, verified: approve ? true : med.verified, last_reviewed: new Date(), updated_by: adminId, updatedAt: new Date() } },
    );
    if (approve && this.catalogueRegs) {
      // The approving market offers the concept: registration is what the
      // market-scoped patient and SEO reads filter by, so an approved item
      // must be registered in the market that approved it (the request's
      // market, or the launch market for context-less admin tooling) or it
      // would be approved yet invisible. Best-effort like the projection
      // refresh below; the registration backfill is the repair path.
      const marketId = currentMarketContext()?.market_id ?? SA_MARKET_ID;
      await this.catalogueRegs.register('medicine', medicineId, marketId, { created_by: adminId }).catch(() => undefined);
    }
    this.audit(approve ? 'medicine.admin_approved' : 'medicine.admin_rejected', medicineId, adminId, 'admin', {
      indexing_eligibility: indexing,
      ...(approve && !indexing ? { indexing_gaps: medicineIndexingGaps(med) } : {}),
    });
    await this.invalidateCache();
    // Governed projection refresh: emits catalog.publication.projected,
    // which the IndexNow listener turns into the (coalesced) ping. Only on
    // approval — a rejection's removal ping goes through the sweep, whose
    // updatedAt window this update just entered.
    if (approve) {
      await this.refreshPublicProjection(
        { ...med, medical_review_status: 'approved', public_eligibility: true, indexing_eligibility: indexing, last_reviewed: new Date() },
        adminId,
        'medicine_admin_approved',
      ).catch(() => undefined);
    }
    return { ok: true, id: medicineId, medical_review_status: approve ? 'approved' : 'rejected', indexing_eligibility: indexing };
  }

  /** Admin reports: top-selling medicines + most-reported-unavailable. */
  async getPriceHistory(medicineId: string, page = 1, limit = 50): Promise<{ data: any[]; total: number; page: number; pages: number }> {
    const safePage = clampPageInt(page, 1);
    const safeLimit = clampPageInt(limit, 50, 100);
    const [data, total] = await Promise.all([
      this.priceHistory.find({ medicine_id: medicineId }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).toArray(),
      this.priceHistory.countDocuments({ medicine_id: medicineId }),
    ]);
    // "Who changed it": the staff member's name next to the stored id.
    const ids = [...new Set(data.map((r: any) => r.changed_by).filter((v: unknown): v is string => typeof v === 'string' && v.length > 0))];
    const staff: any[] = ids.length
      ? await this.conn.collection('users').find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, full_name: 1, name: 1 } }).toArray()
      : [];
    const names = new Map(staff.map((u) => [u.id, u.full_name || u.name || null]));
    const rows = data.map((r: any) => ({ ...r, changed_by_name: names.get(r.changed_by) ?? null }));
    return { data: rows, total, page: safePage, pages: Math.ceil(total / safeLimit) };
  }

  async adminCatalogReports() {
    const db = this.model.db;
    // Top selling: aggregate delivered/completed pharmacy order items
    let topSelling: any[] = [];
    try {
      topSelling = await db.collection('pharmacy_orders').aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
        { $unwind: '$items' },
        { $group: { _id: { id: '$items.medicine_id', name: { $ifNull: ['$items.name_ar', '$items.name'] } }, qty: { $sum: { $ifNull: ['$items.quantity', 1] } }, revenue: { $sum: { $ifNull: ['$items.price', 0] } } } },
        { $sort: { qty: -1 } },
        { $limit: 20 },
      ]).toArray();
    } catch { /* orders collection shape varies */ }
    // Fallback/merge: usage_count field maintained on the catalog itself
    const byUsage = await this.model.find({ usage_count: { $gt: 0 }, is_deleted: { $ne: true } } as any, { id: 1, name_ar: 1, name_en: 1, usage_count: 1, price: 1 } as any).sort({ usage_count: -1 }).limit(20).lean();
    // Most requested-but-unavailable: shortage reports grouped by medicine
    const mostUnavailable = await db.collection('pharmacy_shortage_reports').aggregate([
      { $group: { _id: '$medicine_id', name: { $last: '$medicine_name' }, reports: { $sum: 1 }, last_report: { $max: '$createdAt' } } },
      { $sort: { reports: -1 } },
      { $limit: 20 },
    ]).toArray();
    return {
      top_selling: topSelling.map((t: any) => ({ medicine_id: t._id?.id || null, name: t._id?.name || '—', qty: t.qty, revenue: t.revenue })),
      top_by_usage: (byUsage as any[]).map((m) => ({ medicine_id: m.id, name: m.name_ar || m.name_en, usage_count: m.usage_count, price: m.price })),
      most_unavailable: mostUnavailable.map((r: any) => ({ medicine_id: r._id, name: r.name || '—', reports: r.reports, last_report: r.last_report })),
      generated_at: new Date(),
    };
  }

  /**
   * F8 (owner decision 2026-10-05, pending revision "b"): an edit to a PUBLISHED item by an editor without
   * catalog.approve is stored as `pending_revision` (joined with any earlier pending edit); patients keep the approved
   * version until an approver publishes it (adminApproveCatalog). An approver's edit and an edit to a draft are applied
   * directly.
   */
  async adminUpdateCatalog(medicineId: string, patch: any, adminId: string) {
    const found: any = await this.getById(medicineId);
    const med: any = typeof found?.toObject === 'function' ? found.toObject() : found;
    if (!med) throw new NotFoundException('الصنف غير موجود');
    const published = med.public_eligibility === true || med.indexing_eligibility === true || med.medical_review_status === 'approved';
    if (!published || await this.canApproveCatalog(adminId)) return this.applyCatalogEdit(medicineId, patch, adminId);

    await this.normaliseInsurers(patch);
    const clean = this.pickAdminEditable(patch);
    const changes: Record<string, unknown> = { ...clean };
    if (patch?.availability_status !== undefined) changes.availability_status = patch.availability_status;
    if (patch?.image !== undefined) changes.image = patch.image;
    if (Object.keys(changes).length === 0) throw new BadRequestException('patch must include at least one editable field');
    if (clean.price !== undefined && Number(clean.price) !== Number(med.price || 0) && String(patch?.reason || '').trim().length < 5) {
      throw new BadRequestException('price_change_reason_required');
    }
    MedicinesService.assertFlagChangeReason(med, clean, patch);
    const prev = med.pending_revision && typeof med.pending_revision === 'object' ? med.pending_revision : null;
    const reason = String(patch?.reason || '').trim() || (prev?.changes as any)?.reason;
    const revision = {
      changes: { ...(prev?.changes || {}), ...changes, ...(reason ? { reason } : {}) },
      submitted_by: adminId,
      submitted_at: new Date(),
    };
    await this.model.updateOne({ id: medicineId }, { $set: { pending_revision: revision, updatedAt: new Date() } });
    this.audit('medicine.revision_submitted', medicineId, adminId, 'admin', { changes });
    return { ok: true, updated: Object.keys(changes), requires_reapproval: true, pending_revision: true };
  }

  /** Whether this staff account holds catalog.approve (role, custom roles or direct permissions). */
  private async canApproveCatalog(userId: string): Promise<boolean> {
    const user: any = await this.conn.collection('users').findOne({ id: { $eq: String(userId) } });
    if (!user) return false;
    return hasEffectivePermission(this.conn, user, Permission.CATALOG_APPROVE);
  }

  private async applyCatalogEdit(medicineId: string, patch: any, adminId: string) {
    // getById returns a mongoose document: spreading it ({ ...med }) drops `id`, and the publication
    // refresh below then ran with an undefined id -> 404 to the admin after the edit was already saved.
    const found: any = await this.getById(medicineId);
    const med: any = typeof found?.toObject === 'function' ? found.toObject() : found;
    if (!med) throw new NotFoundException('الصنف غير موجود');
    await this.normaliseInsurers(patch);
    const clean = this.pickAdminEditable(patch);
    const extra: any = {};
    if (clean.price !== undefined && Number(clean.price) !== Number(med.price || 0)) {
      const priceReason = String(patch?.reason || '').trim();
      if (priceReason.length < 5) throw new BadRequestException('price_change_reason_required');
    }
    MedicinesService.assertFlagChangeReason(med, clean, patch);
    if (patch?.availability_status !== undefined) {
      const allowed = ['none', 'availability_may_be_limited', 'admin_flagged_shortage', 'discontinued'];
      if (!allowed.includes(patch.availability_status)) throw new BadRequestException('invalid availability_status');
      extra.availability_status = patch.availability_status;
    }
    if (patch?.image !== undefined) extra.image = patch.image;
    if (Object.keys(clean).length === 0 && Object.keys(extra).length === 0) {
      throw new BadRequestException('patch must include at least one editable field');
    }
    const before: any = {};
    for (const f of Object.keys({ ...clean, ...extra })) before[f] = med[f] ?? null;
    // A change to MEDICAL content (names, ingredients, form, strength, the clinical texts, the prescription flag)
    // needs a fresh medical review and takes a published item down until then. Operational fields (price,
    // availability, images, barcode, category, the 'controlled' and 'online only' flags) do not: a price
    // correction must not unpublish an approved medicine (admin journey 2). Setting 'controlled' only restricts.
    const wasPublished = med.public_eligibility === true
      || med.indexing_eligibility === true
      || med.medical_review_status === 'approved';
    // F8: an edit reaching here is an approver's (published directly) or a draft's (stays unpublished): no reset.
    const requiresReapproval = false;
    const governanceReset = requiresReapproval ? {
      verified: false,
      public_eligibility: false,
      indexing_eligibility: false,
      medical_review_status: 'pending',
      last_reviewed: null,
      provenance: 'admin_direct_edit_pending_review',
    } : {};
    await this.model.updateOne({ id: medicineId }, { $set: { ...clean, ...extra, ...governanceReset, updatedAt: new Date() } });
    if (clean.price !== undefined && Number(clean.price) !== Number(med.price || 0)) {
      await this.priceHistory.insertOne({ id: `mph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, medicine_id: medicineId, before_price: Number(med.price || 0), after_price: Number(clean.price), reason: String(patch.reason).trim(), changed_by: adminId, createdAt: new Date() });
    }
    // B-4 (#945): the change log covers every edited field, not just the
    // price. One row per changed field (price/sfda keep their legacy shapes
    // above); the price-history read already returns every row per medicine.
    {
      const afterAll: any = { ...clean, ...extra };
      const reason = String(patch?.reason || patch?.sfda_price_reason || '').trim() || null;
      for (const field of Object.keys(afterAll)) {
        if (field === 'price' || field === 'sfda_price' || field === 'sfda_price_reason') continue;
        const prev = med[field] ?? null;
        const next = afterAll[field];
        if (JSON.stringify(prev) === JSON.stringify(next)) continue;
        // An unset flag equals false: re-sending `false` for a never-set flag is not a change.
        if (typeof next === 'boolean' && !!prev === next) continue;
        await this.logFieldChange(medicineId, field, prev, next, reason, adminId);
      }
    }
    // D-12: the catalogue price ceiling is an operational field (no re-review) with its own source and
    // date; every change is audit-logged with the old and new value.
    if (clean.sfda_price !== undefined) {
      const next = Number(clean.sfda_price);
      if (!Number.isFinite(next) || next <= 0) throw new BadRequestException('invalid_sfda_price');
      const prev = med.sfda_price ?? null;
      await this.model.updateOne({ id: medicineId }, { $set: { sfda_price: next, sfda_price_source: `admin ${adminId}`, sfda_price_updated_at: new Date() } });
      if (Number(prev) !== next) this.audit('medicine.sfda_price_changed', medicineId, adminId, 'admin', { before_sfda_price: prev, after_sfda_price: next });
    }
    // Physically delete any image the edit removed (main image, gallery
    // entries, image_1..5 slots) from R2 — no orphaned files on the CDN.
    const after = { ...clean, ...extra };
    const collectImgs = (doc: any): string[] => {
      if (!doc) return [];
      const out: string[] = [];
      if (Array.isArray(doc.images)) out.push(...doc.images.filter(Boolean));
      for (const k of ['image', 'image_1', 'image_2', 'image_3', 'image_4', 'image_5']) if (doc[k]) out.push(doc[k]);
      return [...new Set(out)];
    };
    // Compare against the FULL merged document so a URL still referenced by an
    // un-patched slot (e.g. main image) is never deleted out from under it.
    const merged = { ...med, ...after };
    const removed = collectImgs(med).filter(u => !collectImgs(merged).includes(u));
    for (const url of removed) this.events.emit('storage.delete_by_url', { url });
    // A published item is refreshed either way: taken down for review, or re-published with the new price/image.
    if (wasPublished) {
      await this.refreshPublicProjection({ ...med, ...after, ...governanceReset }, adminId, requiresReapproval ? 'medicine_admin_edit_reapproval' : 'medicine_admin_edit');
    }
    this.audit('medicine.admin_direct_edit', medicineId, adminId, 'admin', { before, after, requires_reapproval: requiresReapproval, images_deleted: removed });
    await this.invalidateCache();
    return { ok: true, updated: Object.keys({ ...clean, ...extra }), requires_reapproval: requiresReapproval };
  }
}

/** A pairing shown to anyone must come from at least this many orders. */
const MIN_CO_PURCHASE_ORDERS = 3;

function medicineNames(m: any): string[] {
  return [m.active_ingredient, m.generic_name, m.name_en, m.name_ar].filter((n) => typeof n === 'string' && n.length > 0);
}
