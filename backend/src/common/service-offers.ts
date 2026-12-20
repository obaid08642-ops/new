import { DEFAULT_CURRENCY } from './market-defaults';
import { currentMarketContext } from '../modules/markets/market-context';
import { applyStampedMarketFilter, CATALOGUE_LAUNCH_MARKET } from '../modules/markets/catalogue/catalogue-market-scope';
/**
 * What providers offer for each catalogue service (owner, 2026-10-28: the patient lists read the CATALOGUE, and every item carries its offers).
 * One reader for the three diagnostics/care verticals, so the lists, the detail pages and the filters agree:
 *
 *   lab        provider_capabilities_lab        row = { code, name_ar, price, available, home_collection_supported, insurance_covered, premises_supported? }
 *              plus the lab profile's `test_categories` (a test id or its category)
 *   radiology  provider_capabilities_radiology  row = { service_id?, scan_type, body_part, price, available, insurance_covered, home_supported?, premises_supported? }
 *              plus the centre profile's `equipment_list` (a scan id or its modality)
 *   nursing    provider_profiles.nursing_services[] = { key (the service id), price, home?, premises?, insurance? }
 *
 * The provider's own choice per service lives in `provider_service_offers` (see PROVIDER_OFFERS_COLLECTION): { provider_account_id, vertical, service_id, offered,
 * where: premises|home|both, insurance, price }. When a provider has such a row for a service it decides (offered false = the provider does not offer it, whatever the
 * older sources say); the older sources above stay as the fallback for providers that never used it.
 * An offer exists when the provider is approved and active and either has an available capability row for the service or lists it on its profile.
 * `price` is null when the provider offers it without a price: the patient list then shows no price ("from X" only when someone priced it).
 * Nothing here is private: the provider card is the same public card the carousels use (no contact, no account details).
 */
export type Vertical = 'lab' | 'radiology' | 'nursing';

export interface DbHandle { collection(name: string): { find(filter: Record<string, unknown>, options?: Record<string, unknown>): { toArray(): Promise<any[]> } } }

export interface ServiceOffer {
  provider: { id: string; name_ar: string | null; name_en: string | null; logo: string | null; rating: number | null; rating_count: number };
  price: number | null; currency: string;
  premises: boolean; home: boolean; insurance: boolean;
}
export interface OfferSummary { providers_count: number; from_price: number | null; premises_available: boolean; home_available: boolean; insurance_accepted: boolean }

/** The provider's own per-service options (offered, where, insurance, price): one row per provider and catalogue service. */
export const PROVIDER_OFFERS_COLLECTION = 'provider_service_offers';
export type OfferWhere = 'premises' | 'home' | 'both';
export const whereFlags = (where: unknown): { premises: boolean; home: boolean } => ({ premises: where !== 'home', home: where === 'home' || where === 'both' });

export const PROVIDER_TYPES: Record<Vertical, string[]> = { lab: ['lab', 'hospital'], radiology: ['radiology', 'hospital'], nursing: ['home_care', 'nursing', 'nurse'] };
const CAPABILITY: Partial<Record<Vertical, string>> = { lab: 'provider_capabilities_lab', radiology: 'provider_capabilities_radiology' };
const ci = (s: unknown) => String(s ?? '').trim().toLowerCase();
const publicCard = (p: any): ServiceOffer['provider'] => ({ id: p.account_id, name_ar: p.name_ar ?? null, name_en: p.name_en ?? null, logo: p.logo ?? null, rating: p.rating_count > 0 ? p.rating_avg : null, rating_count: p.rating_count || 0 });
/** A registration map value ({serviceId: true|"true"|1}) read as a yes; undefined when the map has no entry for any of the keys. */
const flag = (map: unknown, ...keys: Array<string | undefined>): boolean | undefined => {
  if (!map || typeof map !== 'object') return undefined;
  for (const k of keys) {
    if (!k || !(k in (map as Record<string, unknown>))) continue;
    const v = (map as Record<string, unknown>)[k];
    return v === true || v === 1 || (typeof v === 'string' && ['true', '1', 'yes'].includes(v.trim().toLowerCase()));
  }
  return undefined;
};
const priced = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);
const ASCII_DIGIT: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
/**
 * A typed price as a number, or null when it is not certain what was meant (the caller then falls back to the catalogue price, never to a guess).
 * Arabic-Indic and Persian digits become ASCII; "٫" is the decimal and "٬" the thousands separator; spaces are dropped. A comma followed by exactly three digits is a
 * thousands separator ("1,200", "1,200.50"), a comma followed by one or two digits a decimal ("95,5"); anything else (units, signs, "1,2000", "1.2.3") is null.
 */
export const parsePriceText = (raw: string): number | null => {
  const t = raw.replace(/[٠-٩۰-۹]/g, (d) => ASCII_DIGIT[d] ?? d).replace(/٫/g, '.').replace(/٬/g, ',').replace(/[\s\u00A0]/g, '');
  if (!t) return null;
  if (t.includes(',')) {
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ''));
    if (/^\d+,\d{1,2}$/.test(t)) return Number(t.replace(',', '.'));
    return null;
  }
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
/**
 * A price the provider typed at registration (`test_prices`, `scan_prices`: { serviceId: 95 } or { serviceId: "95" } as the apps send it), read as a number; null when the
 * map has no usable entry for any of the keys. This is the provider's own price when it has made no per-service choice yet (provider_service_offers) and has no capability row.
 */
export const registeredPrice = (map: unknown, ...keys: Array<string | undefined>): number | null => {
  if (!map || typeof map !== 'object') return null;
  for (const k of keys) {
    if (!k || !(k in (map as Record<string, unknown>))) continue;
    const raw = (map as Record<string, unknown>)[k];
    const n = typeof raw === 'string' ? parsePriceText(raw) : raw;
    const p = priced(n);
    if (p !== null) return p;
  }
  return null;
};

/** service id -> its offers (one per provider, the cheapest priced one when a provider holds several rows), cheapest first, unpriced last. */
export async function loadOffers(db: DbHandle, vertical: Vertical, services: any[], marketId?: string): Promise<Map<string, ServiceOffer[]>> {
  // Offers belong to the list's market: another market's providers must not
  // inflate this market's providers_count/from_price (EG catalogue isolation).
  // Default is the request market (launch market for context-less reads);
  // launch-market reads keep unstamped legacy providers, non-launch reads
  // match the stamp exactly.
  const market = marketId ?? currentMarketContext()?.market_id ?? CATALOGUE_LAUNCH_MARKET;
  const out = new Map<string, ServiceOffer[]>();
  for (const s of services) out.set(s.id, []);
  if (!services.length) return out;
  const profileFilter: Record<string, any> = {
    type: { $in: PROVIDER_TYPES[vertical] }, status: 'active', public_eligibility: true, medical_review_status: 'approved', account_id: { $exists: true, $ne: null },
  };
  applyStampedMarketFilter(profileFilter, market);
  const profiles: any[] = await db.collection('provider_profiles').find(profileFilter, { projection: { _id: 0, account_id: 1, name_ar: 1, name_en: 1, logo: 1, rating_avg: 1, rating_count: 1, home_visit_supported: 1, test_categories: 1, equipment_list: 1, nursing_services: 1, test_home_map: 1, test_insurance_map: 1, scan_insurance_map: 1, test_prices: 1, scan_prices: 1 } }).toArray();
  if (!profiles.length) return out;
  const accounts = profiles.map((p) => p.account_id);
  const capsColl = CAPABILITY[vertical];
  const caps: any[] = capsColl ? await db.collection(capsColl).find({ provider_account_id: { $in: accounts }, available: true }, { projection: { _id: 0 } }).toArray() : [];
  const chosen = new Map<string, any>();
  for (const r of await db.collection(PROVIDER_OFFERS_COLLECTION).find({ provider_account_id: { $in: accounts }, vertical }, { projection: { _id: 0 } }).toArray()) chosen.set(`${r.provider_account_id}|${r.service_id}`, r);
  const put = (svc: any, p: any, o: Omit<ServiceOffer, 'provider'>) => {
    const list = out.get(svc.id)!;
    const i = list.findIndex((x) => x.provider.id === p.account_id);
    const offer: ServiceOffer = { provider: publicCard(p), ...o };
    if (i < 0) list.push(offer);
    else {
      const cur = list[i];
      list[i] = { ...cur, price: cur.price === null ? offer.price : offer.price === null ? cur.price : Math.min(cur.price, offer.price), premises: cur.premises || offer.premises, home: cur.home || offer.home, insurance: cur.insurance || offer.insurance };
    }
  };
  for (const p of profiles) {
    for (const svc of services) {
      const own = chosen.get(`${p.account_id}|${svc.id}`);
      if (own) {
        // the provider's own choice decides, whatever the older sources say
        if (own.offered === true) put(svc, p, { price: priced(own.price), currency: own.currency || DEFAULT_CURRENCY, ...whereFlags(own.where), insurance: own.insurance === true });
        continue;
      }
      if (vertical === 'lab') {
        const own = caps.filter((c) => c.provider_account_id === p.account_id && (c.code === svc.id || (svc.short_code && c.code === svc.short_code) || (svc.name_ar && c.name_ar === svc.name_ar)));
        // the price: the lab's own choice (above), else its capability row, else what it typed at registration (test_prices); the catalogue price is the patient lists' last resort, not here
        const regPrice = registeredPrice(p.test_prices, svc.id, svc.short_code);
        for (const c of own) put(svc, p, { price: priced(c.price) ?? regPrice, currency: c.currency || DEFAULT_CURRENCY, premises: c.premises_supported !== false, home: !!(c.home_collection_supported || c.home_supported), insurance: !!c.insurance_covered });
        const listed = Array.isArray(p.test_categories) && (p.test_categories.includes(svc.id) || (!!svc.category && p.test_categories.includes(svc.category)));
        // what the lab entered at registration (test_home_map / test_insurance_map, keyed by the test id) decides home and insurance when it has an entry
        const keys = [svc.id, svc.short_code];
        if (!own.length && listed) put(svc, p, { price: regPrice, currency: DEFAULT_CURRENCY, premises: true, home: flag(p.test_home_map, ...keys) ?? !!(p.home_visit_supported && svc.home_visit_supported), insurance: flag(p.test_insurance_map, ...keys) ?? false });
      } else if (vertical === 'radiology') {
        const own = caps.filter((c) => c.provider_account_id === p.account_id && (c.service_id ? c.service_id === svc.id
          : ci(c.scan_type) === ci(svc.modality) && (!svc.body_part || ci(c.body_part) === ci(svc.body_part))));
        const regPrice = registeredPrice(p.scan_prices, svc.id, svc.short_code, svc.modality);
        for (const c of own) put(svc, p, { price: priced(c.price) ?? regPrice, currency: c.currency || DEFAULT_CURRENCY, premises: c.premises_supported !== false, home: !!c.home_supported, insurance: !!c.insurance_covered });
        const listed = Array.isArray(p.equipment_list) && (p.equipment_list.includes(svc.id) || (!!svc.modality && p.equipment_list.includes(svc.modality)));
        if (!own.length && listed) put(svc, p, { price: regPrice, currency: DEFAULT_CURRENCY, premises: true, home: !!(p.home_visit_supported && svc.home_visit_supported), insurance: flag(p.scan_insurance_map, svc.id, svc.modality) ?? false });
      } else {
        const entry = (Array.isArray(p.nursing_services) ? p.nursing_services : []).find((n: any) => n?.key === svc.id);
        if (entry) put(svc, p, { price: registeredPrice({ v: entry.price }, 'v'), currency: entry.currency || DEFAULT_CURRENCY, premises: entry.premises === true, home: entry.home !== false, insurance: entry.insurance === true });
      }
    }
  }
  for (const list of out.values()) list.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  return out;
}

export function summarize(offers: ServiceOffer[]): OfferSummary {
  const prices = offers.map((o) => o.price).filter((p): p is number => p !== null);
  return {
    providers_count: new Set(offers.map((o) => o.provider.id)).size,
    from_price: prices.length ? Math.min(...prices) : null,
    premises_available: offers.some((o) => o.premises),
    home_available: offers.some((o) => o.home),
    insurance_accepted: offers.some((o) => o.insurance),
  };
}

export interface OfferFilters { home_only?: boolean; insurance?: boolean; market_id?: string }

/** The rows with their offer summary (never the offers themselves: the list stays small), filtered by what providers actually offer. */
export async function withOfferSummary<T extends { id: string }>(db: DbHandle, vertical: Vertical, rows: T[], filters: OfferFilters = {}): Promise<Array<T & OfferSummary>> {
  const offers = await loadOffers(db, vertical, rows, filters.market_id);
  let out = rows.map((r) => ({ ...r, ...summarize(offers.get(r.id) ?? []) }));
  if (filters.home_only) out = out.filter((r) => r.home_available);
  if (filters.insurance) out = out.filter((r) => r.insurance_accepted);
  return out;
}

/** One service with its full offers (provider card, price, where, insurance) and the summary. */
export async function withOffers<T extends { id: string }>(db: DbHandle, vertical: Vertical, row: T, marketId?: string): Promise<T & OfferSummary & { offers: ServiceOffer[] }> {
  const offers = (await loadOffers(db, vertical, [row], marketId)).get(row.id) ?? [];
  return { ...row, ...summarize(offers), offers };
}

/**
 * For the older "compare prices" lists: the providers that made their own choice for this service. `hidden` are those who chose NOT to offer it (an older
 * capability row of theirs must not show), `offers` those who offer it with a price (to add to the older rows of providers without a choice).
 */
export async function ownChoices(db: DbHandle, vertical: Vertical, svc: { id: string }): Promise<{ hidden: Set<string>; offers: ServiceOffer[] }> {
  const rows = await db.collection(PROVIDER_OFFERS_COLLECTION).find({ vertical, service_id: svc.id }, { projection: { _id: 0, provider_account_id: 1, offered: 1 } }).toArray();
  const chosen = new Set(rows.map((r) => r.provider_account_id as string));
  const hidden = new Set(rows.filter((r) => r.offered !== true).map((r) => r.provider_account_id as string));
  const all = (await loadOffers(db, vertical, [svc])).get(svc.id) ?? [];
  return { hidden, offers: all.filter((o) => chosen.has(o.provider.id) && o.price !== null) };
}

/**
 * The provider's own price for each service: account id -> service id -> price. One resolver for every place that shows or charges a provider's price (lists, detail, comparison,
 * quote, booking): the provider's own per-service choice (provider_service_offers), else its capability row, else what it typed at registration. A service the provider has no
 * price for is absent from its map, and the caller falls back to the catalogue price. Only active, approved providers are read.
 */
export async function ownPrices(db: DbHandle, vertical: Vertical, accountIds: string[], services: any[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  const wanted = new Set(accountIds.filter((id) => typeof id === 'string' && id));
  if (!wanted.size || !services.length) return out;
  const offers = await loadOffers(db, vertical, services);
  for (const [serviceId, list] of offers) {
    for (const o of list) {
      if (o.price === null || !wanted.has(o.provider.id)) continue;
      const m = out.get(o.provider.id) ?? new Map<string, number>();
      m.set(serviceId, o.price);
      out.set(o.provider.id, m);
    }
  }
  return out;
}
