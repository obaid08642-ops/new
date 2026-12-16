/**
 * D-29 (owner decision 29): one search document per catalogue item or provider, built from MongoDB (the
 * source of truth). Pure functions, shared by the MongoDB fallback and the Meilisearch adapter.
 */
import { createHash } from 'crypto';
import { normalizeSearchText, MULTILINGUAL_SYNONYM_MAP } from '../seo-search/seo-search.module';
import { CATALOGUE_SYNONYM_MAP } from './catalogue-synonyms';

export const SEARCH_LOCALES = ['ar', 'en', 'ur', 'hi', 'bn', 'fil'] as const;
export type SearchLocale = (typeof SEARCH_LOCALES)[number];

export const SEARCH_SECTIONS = ['pharmacy', 'consultations', 'labs', 'nursing'] as const;
export type SearchSection = (typeof SEARCH_SECTIONS)[number];

export type SearchType = 'medicine' | 'doctor' | 'specialty' | 'lab_test' | 'lab_package' | 'radiology' | 'nursing' | 'article';

/** Home groups follow this order. Health articles are found from home only (no section owns them). */
/**
 * The cache tag of the public suggestions (search.controller.ts) and of the search index: a catalogue write or a change of
 * the suggestions kill switch purges it, so no edge copy outlives the change by more than the purge.
 */
export const SEARCH_CACHE_TAG = 'search';

export const SEARCH_TYPES: SearchType[] =['medicine', 'doctor', 'specialty', 'lab_test', 'lab_package', 'radiology', 'nursing', 'article'];

export const SECTION_TYPES: Record<SearchSection, SearchType[]> = {
  pharmacy: ['medicine'],
  consultations: ['doctor', 'specialty'],
  labs: ['lab_test', 'lab_package', 'radiology'],
  nursing: ['nursing'],
};

const TYPE_SECTION: Record<SearchType, SearchSection | null> = {
  medicine: 'pharmacy', doctor: 'consultations', specialty: 'consultations',
  lab_test: 'labs', lab_package: 'labs', radiology: 'labs', nursing: 'nursing', article: null,
};

/** The source collections the index is built from (and watched for changes). */
export const SEARCH_SOURCES = ['medicines', 'provider_profiles', 'specialties', 'lab_services', 'radiology_services', 'nursing_services', 'articles'] as const;
export type SearchSource = (typeof SEARCH_SOURCES)[number];

export interface SearchDocument {
  /** Stable key: type + hash of the item id (Meilisearch primary keys allow only [A-Za-z0-9_-]). */
  key: string;
  /** `<collection>:<_id>`, so a delete event (which carries only the _id) finds the document. */
  src: string;
  id: string;
  type: SearchType;
  section: SearchSection | null;
  names: Partial<Record<SearchLocale, string>>;
  /** Normalised names, codes, ingredients and synonym variants, one string, for matching. */
  text: string;
  /** Normalised names only (ranking: a name match beats a match on an ingredient or synonym). */
  name_text: string;
  slug?: string | null;
  price?: number | null;
  /** The price before a reduction; null when none, and always null for a prescription item (decision 10). */
  old_price?: number | null;
  specialty?: string | null;
  code?: string | null;
  /**
   * The market stamp of the source row, carried ONLY for market-bound documents: doctors
   * (`provider_profiles`) and articles (`articles`) are market-stamped collections — article
   * writers stamp at insert and the family joined the market backfill set — so each belongs to
   * exactly one market (null = unstamped legacy row, launch-market by the read rules). Every
   * other source (medicines, lab/radiology/nursing services, specialties) is NOT market-stamped
   * — catalogue-registration or global content — so its documents always carry null and are
   * never stamped-scoped: a `market_id` clause on them would hide every correct-market row
   * (the M-03b defect class). The query paths scope market-bound documents by this field alone,
   * and catalogue documents by the request market's registration set (below), resolved at query
   * time — a registration change answers on the next search, no reindex.
   */
  market_id?: string | null;
  requires_prescription: boolean;
  /** Decision 11: a medicine sold online only (the result row says so). */
  online_exclusive: boolean;
  /**
   * Popularity used for ranking. Always 0 for prescription-only items: decision 29 says they are never
   * promoted or boosted, so neither popularity nor sponsorship can lift them.
   */
  boost: number;
}

/** Only active, approved items and providers. Same rules as the patient lists of each section. */
export function sourceFilter(source: SearchSource): Record<string, unknown> {
  const governed = { is_deleted: { $ne: true }, public_eligibility: true, medical_review_status: 'approved' };
  switch (source) {
    // 439: the site's own search shows every medicine approved for publication, as the pharmacy list does;
    // indexing_eligibility is for search engines (sitemaps, IndexNow), not for the people on the site.
    case 'medicines': return { ...governed, active: { $ne: false } };
    case 'provider_profiles': return { type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } };
    case 'specialties': return { active: { $ne: false }, is_deleted: { $ne: true } };
    case 'lab_services':
    case 'radiology_services':
    case 'nursing_services': return { ...governed, active: true };
    case 'articles': return { status: 'PUBLISHED', is_deleted: { $ne: true } };
  }
}

/** Mirrors `sourceFilter` for one document already read (a change event). */
export function isVisible(source: SearchSource, raw: any): boolean {
  if (!raw || raw.is_deleted === true) return false;
  const approved = raw.public_eligibility === true && raw.medical_review_status === 'approved';
  switch (source) {
    case 'medicines': return approved && raw.active !== false;
    case 'provider_profiles': return raw.type === 'doctor' && raw.status === 'active' && approved;
    case 'specialties': return raw.active !== false;
    case 'lab_services': return approved && raw.active === true && !isImaging(raw);
    case 'radiology_services':
    case 'nursing_services': return approved && raw.active === true;
    case 'articles': return raw.status === 'PUBLISHED';
  }
}

/** Imaging rows stored with the lab tests belong to radiology (same rule as the labs list). */
function isImaging(raw: any): boolean {
  return raw?.category === 'imaging' || raw?.sample_type === 'imaging';
}

function typeOf(source: SearchSource, raw: any): SearchType {
  switch (source) {
    case 'medicines': return 'medicine';
    case 'provider_profiles': return 'doctor';
    case 'specialties': return 'specialty';
    case 'lab_services': return raw?.is_package === true ? 'lab_package' : 'lab_test';
    case 'radiology_services': return 'radiology';
    case 'nursing_services': return 'nursing';
    case 'articles': return 'article';
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Names in every locale the record stores. Filipino is stored as `tl` (some rows use `fil`). */
export function localeNames(raw: any): Partial<Record<SearchLocale, string>> {
  const t = raw?.translations || {};
  const names: Partial<Record<SearchLocale, string>> = {
    ar: str(raw?.name_ar) || str(raw?.display_name_ar) || str(raw?.title_ar),
    en: str(raw?.name_en) || str(raw?.display_name_en) || str(raw?.title_en),
    ur: str(t.ur?.name) || str(t.ur?.title),
    hi: str(t.hi?.name) || str(t.hi?.title),
    bn: str(t.bn?.name) || str(t.bn?.title),
    fil: str(t.tl?.name) || str(t.fil?.name) || str(t.tl?.title) || str(t.fil?.title),
  };
  for (const l of SEARCH_LOCALES) if (!names[l]) delete names[l];
  return names;
}

/** Synonym variants (brand ↔ ingredient, Arabic ↔ English, other locales) that apply to these words. */
export function synonymVariants(words: string[]): string[] {
  const norm = words.map(normalizeSearchText).filter(Boolean);
  const out = new Set<string>();
  for (const entry of [...MULTILINGUAL_SYNONYM_MAP, ...CATALOGUE_SYNONYM_MAP]) {
    const variants = entry.variants.map(normalizeSearchText).filter(Boolean);
    if (variants.some((v) => norm.some((w) => w === v || ` ${w} `.includes(` ${v} `)))) for (const v of variants) out.add(v);
  }
  return [...out];
}

export function searchKey(type: SearchType, id: string): string {
  return `${type}-${createHash('sha1').update(String(id)).digest('hex').slice(0, 24)}`;
}

/** The search document for a source record, or null when it must not be searchable. */
export function toSearchDocument(source: SearchSource, raw: any): SearchDocument | null {
  if (!isVisible(source, raw)) return null;
  const id = str(raw?.id) || (raw?._id != null ? String(raw._id) : '');
  if (!id) return null;
  const type = typeOf(source, raw);
  const names = localeNames(raw);
  if (!Object.keys(names).length) return null;
  const t = raw?.translations || {};
  const extra: string[] = [
    raw?.active_ingredient, raw?.generic_name, raw?.short_code, raw?.code, raw?.body_part, raw?.modality, raw?.specialty,
    ...['ur', 'hi', 'bn', 'tl', 'fil'].flatMap((l) => [t[l]?.active_ingredient, ...(Array.isArray(t[l]?.search_aliases) ? t[l].search_aliases : [t[l]?.search_aliases])]),
    ...(Array.isArray(raw?.search_aliases) ? raw.search_aliases : []),
    ...(Array.isArray(raw?.tags) ? raw.tags : []),
  ].map(str).filter(Boolean);
  const nameList = Object.values(names) as string[];
  const synonyms = synonymVariants([...nameList, ...extra]);
  const name_text = nameList.map(normalizeSearchText).join(' | ');
  const text = [name_text, ...extra.map(normalizeSearchText), ...synonyms].filter(Boolean).join(' | ');
  const rx = raw?.requires_prescription === true;
  // labs, radiology and nursing: the popularity ranking's score (visits, searches, cart adds, orders) when the row has one, else the editorial popularity
  const ranked = (source === 'lab_services' || source === 'radiology_services' || source === 'nursing_services') && Number(raw?.rank_score) > 0;
  const popularity = ranked ? Number(raw.rank_score) : Number(raw?.usage_count ?? raw?.popularity ?? raw?.rating_count ?? 0);
  const price = Number(raw?.price ?? raw?.price_clinic);
  const oldPrice = Number(raw?.old_price);
  return {
    key: searchKey(type, id),
    src: `${source}:${String(raw?._id ?? id)}`,
    id,
    type,
    section: TYPE_SECTION[type],
    names,
    text,
    name_text,
    slug: str(raw?.slug) || null,
    price: Number.isFinite(price) && price > 0 ? price : null,
    old_price: !rx && Number.isFinite(oldPrice) && oldPrice > price && price > 0 ? oldPrice : null,
    market_id: (source === 'provider_profiles' || source === 'articles') && str(raw?.market_id) ? str(raw.market_id) : null,
    specialty: str(raw?.specialty) || null,
    code: str(raw?.code) || str(raw?.short_code) || null,
    requires_prescription: rx,
    online_exclusive: raw?.online_exclusive === true,
    boost: rx || !Number.isFinite(popularity) || popularity <= 0 ? 0 : Math.log10(1 + popularity),
  };
}

/** The name shown for a locale, and which locale it came from (a missing translation is not hidden). */
export function displayName(doc: Pick<SearchDocument, 'names'>, locale: SearchLocale): { name: string; name_locale: SearchLocale } {
  for (const l of [locale, 'en', 'ar', ...SEARCH_LOCALES] as SearchLocale[]) {
    const n = doc.names[l];
    if (n) return { name: n, name_locale: l };
  }
  return { name: '', name_locale: locale };
}

/** Text relevance of a document for a normalised query: name match first, then any other match. */
export function textScore(doc: Pick<SearchDocument, 'name_text' | 'text'>, terms: string[]): number {
  let best = 0;
  const names = doc.name_text.split(' | ');
  for (const term of terms) {
    if (!term) continue;
    if (names.some((n) => n === term)) best = Math.max(best, 100);
    else if (names.some((n) => n.startsWith(term))) best = Math.max(best, 80);
    else if (names.some((n) => ` ${n}`.includes(` ${term}`))) best = Math.max(best, 60);
    else if (names.some((n) => n.includes(term))) best = Math.max(best, 40);
    else if (` ${doc.text}`.includes(` ${term}`)) best = Math.max(best, 30);
    else if (doc.text.includes(term)) best = Math.max(best, 10);
  }
  return best;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Typo-tolerant pattern: the query's letters in order inside one word (one missing or doubled letter). */
export function tolerantPattern(term: string): string {
  return [...term.replace(/\s+/g, '')].map(escapeRegex).join('[^ |]{0,2}?');
}

/**
 * The document types whose source collection is market-stamped, so the document itself belongs
 * to exactly one market. Everything else is catalogue-registration or global content and is
 * never stamped-scoped.
 */
export const MARKET_BOUND_SEARCH_TYPES: readonly SearchType[] = ['doctor', 'article'];

/**
 * Market visibility of one search document, same rules as the stamped-collection families
 * (`applyStampedMarketFilter`): only market-bound documents (doctor, article) are scoped. A
 * non-launch market matches its stamp exactly (an unstamped legacy row is never Egypt's); the
 * launch market (SA) also keeps unstamped legacy rows so correct-market rows the backfill has
 * not reached never vanish, while another market's stamped row is excluded. Other documents
 * pass this check (their collections are not market-stamped; catalogue types are
 * registration-scoped separately, below), and no market (jobs/scripts/bare specs) keeps the
 * global read.
 */
export function searchDocVisibleInMarket(doc: { type?: unknown; market_id?: unknown }, marketId?: string | null): boolean {
  if (!marketId || !MARKET_BOUND_SEARCH_TYPES.includes(doc?.type as SearchType)) return true;
  const stamp = typeof doc.market_id === 'string' && doc.market_id ? doc.market_id : null;
  return marketId === 'SA' ? stamp === 'SA' || stamp === null : stamp === marketId;
}

/**
 * The MongoDB clause for the same rule over a mixed-type index query, merged alongside the caller's
 * own filter (implicit AND, so it can only narrow): every non-market-bound document passes, a
 * market-bound document must satisfy the stamped rule. Never a bare `market_id` clause on the
 * whole index — that would hide every medicine/catalogue row, none of which carry a stamp.
 */
export function searchMarketMongoClause(marketId: string): Record<string, unknown> {
  const bound = marketId === 'SA'
    ? { type: { $in: [...MARKET_BOUND_SEARCH_TYPES] }, $or: [{ market_id: 'SA' }, { market_id: { $exists: false } }, { market_id: null }] }
    : { type: { $in: [...MARKET_BOUND_SEARCH_TYPES] }, market_id: marketId };
  return { $or: [{ type: { $nin: [...MARKET_BOUND_SEARCH_TYPES] } }, bound] };
}

/**
 * The Meilisearch filter expression for the same rule (`market_id` is a filterable attribute).
 * The market id is server-resolved, never client input; anything that is not a two-letter code
 * fails closed to "no market-bound documents" rather than leaking across markets. Documents
 * indexed before this field existed have no `market_id`: NOT EXISTS keeps them on the launch
 * surface only.
 */
export function searchMarketMeiliFilter(marketId?: string | null): string | undefined {
  if (!marketId) return undefined;
  const unbound = MARKET_BOUND_SEARCH_TYPES.map((t) => `type != "${t}"`).join(' AND ');
  if (!/^[A-Z]{2}$/.test(marketId)) return unbound;
  return marketId === 'SA'
    ? `((${unbound}) OR market_id = "SA" OR market_id IS NULL OR market_id NOT EXISTS)`
    : `((${unbound}) OR market_id = "${marketId}")`;
}

/**
 * The catalogue-registration kind behind each catalogue search type. Medicines, lab tests and
 * packages, radiology and nursing services are GLOBAL concepts: what a market offers is the
 * registration layer (`catalogue_registrations`), and every public list/detail read of them is
 * already restricted to the request market's offered concept ids
 * (`resolveCatalogueContextScopeFromDb`). Their search documents carry no stamp, so without the
 * same restriction at query time home search, suggestions and the catalogue lists' own search
 * box answered with another market's catalogue — rows whose pages then refuse. Specialties are
 * deliberately absent: the specialty list is the global master registry (only its doctor counts
 * are market-scoped), so a specialty document answers in every market.
 */
export const CATALOGUE_SEARCH_KINDS: Partial<Record<SearchType, string>> = {
  medicine: 'medicine',
  lab_test: 'lab_test',
  lab_package: 'lab_test',
  radiology: 'radiology_service',
  nursing: 'nursing_service',
};

/**
 * The request market's offered concept ids per catalogue search type, resolved at query time.
 * A type absent from the map (or mapped to null) is unscoped: no request context, or the launch
 * market holding no registrations yet ("not configured" — correct-market rows never vanish).
 * An empty set is a real scope: the market offers nothing of that type yet.
 */
export type CatalogueSearchScopes = Partial<Record<SearchType, ReadonlySet<string> | null>>;

/**
 * The price a search answer may claim for one document in the request market. A catalogue
 * document's `price`/`old_price` are the GLOBAL concept row's figures — the launch market's
 * price (the same fact the SEO merchant feed is built on: relabelling it with another
 * market's currency would publish a Saudi price as an Egyptian one, and the registration's
 * own reference price is a regulator reference, not a selling price to substitute). So a
 * non-launch market's catalogue answer carries no price claim at all — absent data, absent
 * claim, the row itself still answers (a correct-market row is never hidden). Market-bound
 * documents (doctor, article) carry their own market's row, so their price is that market's
 * own and stays. The launch market and no request context keep today's figures byte-identical.
 * A price filter/sort on a non-launch surface therefore matches/sorts on no catalogue price —
 * fail-closed, never a launch price range relabelled.
 */
export function searchDocPrice(
  doc: { type?: unknown; price?: number | null; old_price?: number | null },
  marketId?: string | null,
): { price: number | null; old_price: number | null } {
  if (marketId && marketId !== 'SA' && CATALOGUE_SEARCH_KINDS[doc?.type as SearchType]) {
    return { price: null, old_price: null };
  }
  return { price: doc?.price ?? null, old_price: doc?.old_price ?? null };
}

/** Catalogue visibility of one search document under the resolved scopes (the engine-hit belt). */
export function searchDocCatalogueVisible(doc: { type?: unknown; id?: unknown }, scopes?: CatalogueSearchScopes | null): boolean {
  if (!scopes) return true;
  const offered = scopes[doc?.type as SearchType];
  if (!offered) return true;
  return offered.has(String(doc?.id ?? ''));
}

/**
 * The MongoDB clause for the same rule over a mixed-type index query (suggestions), merged
 * alongside the caller's own filter via `$and` so it can only narrow: every unscoped type
 * passes, a scoped catalogue type must be one of the offered concept ids. Null when nothing is
 * scoped, so the unscoped query stays byte-identical.
 */
export function searchCatalogueMongoClause(scopes?: CatalogueSearchScopes | null): Record<string, unknown> | null {
  if (!scopes) return null;
  const scoped = (Object.entries(scopes) as Array<[SearchType, ReadonlySet<string> | null]>).filter(([, offered]) => offered);
  if (!scoped.length) return null;
  return {
    $or: [
      { type: { $nin: scoped.map(([type]) => type) } },
      ...scoped.map(([type, offered]) => ({ type, id: { $in: [...(offered as ReadonlySet<string>)] } })),
    ],
  };
}
