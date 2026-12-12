import type { MarketStatus } from '../markets/market-config.types';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';

/**
 * EG-5 (SEO per market): the public search-engine surface of each market.
 *
 * S4 (`seo-market-scope.ts`) isolated the READS: a concept with no active
 * registration in the surface's market is not in that surface, fail-closed.
 * This module is the other half S4 deliberately left to the origin decision:
 * WHICH surface a market has — origin, locale set, hreflang tags, currency —
 * and whether it may emit anything indexable at all.
 *
 * Owner decisions (2026-12-10, EGYPT-DECISIONS-AR.md):
 *  - Egypt's origin is `eg.nabd.plus` first (a `.eg` domain is a later 301
 *    bridge); locale-first paths stay (`/ar/…`, `/en/…`).
 *  - Egypt is ar/en ONLY. It never advertises ur/hi/bn/fil, and its
 *    hreflang tags carry the region (`ar-EG` / `en-EG`) so an Egyptian
 *    Arabic page and a Saudi Arabic page are distinct alternates, never
 *    duplicates of each other. Saudi keeps its shipped six locales and its
 *    bare tags (`ar`, `en`, `ur`, `hi`, `bn`, `fil`) byte-for-byte: changing
 *    SA tags now would break reciprocity with every live page for no gain.
 *  - Currency follows the market (EGP for Egypt, SAR for Saudi). An offer
 *    priced in another market's currency is not this market's offer.
 *
 * Fail-closed activation: a market whose status is not served
 * (pilot/live/internal_test — the same set the market middleware serves)
 * emits NOTHING indexable: no canonical, no hreflang alternates, no sitemap
 * or llms URL, and every entity decision is `indexable: false` even when
 * the entity is offered and governance-eligible. Egypt is seeded `draft`
 * (EG-1), so flipping Egypt on for search engines is the same governed
 * status flip that turns Egypt traffic on — never a separate SEO switch
 * that could run ahead of the market itself.
 *
 * Unknown markets fail closed too: no surface is guessed for a market this
 * module does not describe.
 */

export interface SeoMarketSurface {
  marketId: string;
  /** Canonical origin, no trailing slash. */
  origin: string;
  /** Locales this market's public pages exist in, default first. */
  locales: readonly string[];
  defaultLocale: string;
  /** hreflang tag per locale (region-qualified where two markets share a language). */
  hreflangTags: Readonly<Record<string, string>>;
  /** ISO 4217 currency offers on this surface are priced in. */
  currency: string;
  /** og:locale-style signal per locale, e.g. ar_EG. */
  ogLocales: Readonly<Record<string, string>>;
}

export const SEO_MARKET_SURFACES: Readonly<Record<string, SeoMarketSurface>> = {
  SA: {
    marketId: 'SA',
    origin: 'https://nabd.plus',
    locales: ['ar', 'en', 'ur', 'hi', 'bn', 'fil'],
    defaultLocale: 'ar',
    hreflangTags: { ar: 'ar', en: 'en', ur: 'ur', hi: 'hi', bn: 'bn', fil: 'fil' },
    currency: DEFAULT_CURRENCY,
    ogLocales: { ar: 'ar_SA', en: 'en_SA', ur: 'ur_PK', hi: 'hi_IN', bn: 'bn_BD', fil: 'fil_PH' },
  },
  EG: {
    marketId: 'EG',
    origin: 'https://eg.nabd.plus',
    locales: ['ar', 'en'],
    defaultLocale: 'ar',
    hreflangTags: { ar: 'ar-EG', en: 'en-EG' },
    currency: 'EGP',
    ogLocales: { ar: 'ar_EG', en: 'en_EG' },
  },
};

/** The surface of a market, or null when the market has no described surface. */
export function seoMarketSurface(marketId: string): SeoMarketSurface | null {
  return SEO_MARKET_SURFACES[marketId] ?? null;
}

/** Served = the market middleware serves traffic for it (pilot/live/internal_test). */
export function isSeoMarketServed(status: MarketStatus | string | null | undefined): boolean {
  return status === 'pilot' || status === 'live' || status === 'internal_test';
}

export type SeoIndexingReason =
  | 'ok'
  | 'unknown_market'
  | 'market_not_served'
  | 'locale_not_in_market'
  | 'not_offered_in_market'
  | 'not_governance_eligible';

export interface SeoIndexingDecision {
  indexable: boolean;
  reason: SeoIndexingReason;
}

/**
 * May this entity be indexed on this market's surface in this locale?
 * Every leg must hold: known surface, market served, locale in the
 * market's set, entity offered in the market (S4 registration scope), and
 * governance-eligible (the catalogue's own public/indexing flags). The
 * negative control that matters: an Egypt-offered, eligible entity while
 * Egypt is `draft` is NOT indexable, and an Egyptian entity in `ur` is
 * never indexable however eligible it is.
 */
export function seoIndexingDecision(input: {
  marketId: string;
  status: MarketStatus | string | null | undefined;
  locale: string;
  offeredInMarket: boolean;
  governanceEligible: boolean;
}): SeoIndexingDecision {
  const surface = seoMarketSurface(input.marketId);
  if (!surface) return { indexable: false, reason: 'unknown_market' };
  if (!isSeoMarketServed(input.status)) return { indexable: false, reason: 'market_not_served' };
  if (!surface.locales.includes(input.locale)) return { indexable: false, reason: 'locale_not_in_market' };
  if (!input.offeredInMarket) return { indexable: false, reason: 'not_offered_in_market' };
  if (!input.governanceEligible) return { indexable: false, reason: 'not_governance_eligible' };
  return { indexable: true, reason: 'ok' };
}

const withPath = (origin: string, locale: string, path: string): string => {
  const suffix = path === '' ? '' : path.startsWith('/') ? path : `/${path}`;
  return `${origin}/${locale}${suffix}`;
};

/**
 * Canonical URL of a page on a market's surface, or null when the surface
 * must not emit one (unknown/unserved market, locale outside the market).
 * Null is the fail-closed answer: callers stamp noindex instead of
 * canonicalising an Egyptian page to the Saudi origin or vice versa.
 */
export function canonicalForSeoMarket(
  marketId: string,
  status: MarketStatus | string | null | undefined,
  locale: string,
  path = '',
): string | null {
  const surface = seoMarketSurface(marketId);
  if (!surface || !isSeoMarketServed(status)) return null;
  if (!surface.locales.includes(locale)) return null;
  return withPath(surface.origin, locale, path);
}

export interface HreflangAlternate {
  hreflang: string;
  href: string;
}

/**
 * Reciprocal hreflang alternates for one path on one market's surface.
 * `contentLocales` is the set the page's content genuinely exists in
 * (entity detail pages: ar/en); the emitted set is its intersection with
 * the market's locales, so an Egyptian entity page can never advertise a
 * ur/hi/bn/fil alternate and a Saudi hub keeps all six. x-default points
 * at the market default locale when it is in the set. Unserved or unknown
 * market ⇒ no alternates at all.
 */
export function hreflangAlternatesForSeoMarket(
  marketId: string,
  status: MarketStatus | string | null | undefined,
  path: string,
  contentLocales?: readonly string[],
): HreflangAlternate[] {
  const surface = seoMarketSurface(marketId);
  if (!surface || !isSeoMarketServed(status)) return [];
  const langs = surface.locales.filter((l) => !contentLocales || contentLocales.includes(l));
  const alternates = langs.map((l) => ({
    hreflang: surface.hreflangTags[l] ?? l,
    href: withPath(surface.origin, l, path),
  }));
  if (langs.includes(surface.defaultLocale)) {
    alternates.push({ hreflang: 'x-default', href: withPath(surface.origin, surface.defaultLocale, path) });
  }
  return alternates;
}

/**
 * Discovery-document URLs of a market's surface (sitemap index, llms.txt,
 * llms-full.txt), or null while the market is unserved: a draft market has
 * no sitemap family and no llms document to submit or cite.
 */
export function discoveryUrlsForSeoMarket(
  marketId: string,
  status: MarketStatus | string | null | undefined,
): { sitemapIndex: string; llms: string; llmsFull: string } | null {
  const surface = seoMarketSurface(marketId);
  if (!surface || !isSeoMarketServed(status)) return null;
  return {
    sitemapIndex: `${surface.origin}/sitemap.xml`,
    llms: `${surface.origin}/llms.txt`,
    llmsFull: `${surface.origin}/llms-full.txt`,
  };
}

/**
 * Sitemap families of a market with the locale set each family declares.
 * Hub/static/product families declare the market's full set (SA six, EG
 * ar/en); entity detail families declare the content set intersected with
 * the market's (ar/en in both markets today). Unserved ⇒ no families.
 */
export function sitemapFamiliesForSeoMarket(
  marketId: string,
  status: MarketStatus | string | null | undefined,
): Array<{ family: string; locales: readonly string[] }> {
  const surface = seoMarketSurface(marketId);
  if (!surface || !isSeoMarketServed(status)) return [];
  const content = surface.locales.filter((l) => l === 'ar' || l === 'en');
  return [
    { family: 'static', locales: surface.locales },
    { family: 'categories', locales: surface.locales },
    { family: 'products', locales: surface.locales },
    { family: 'doctors', locales: content },
    { family: 'facilities', locales: content },
    { family: 'pharmacies', locales: content },
    { family: 'conditions', locales: content },
    { family: 'articles', locales: content },
    { family: 'locations', locales: content },
    { family: 'services', locales: surface.locales },
    { family: 'radiology', locales: content },
    { family: 'labs', locales: content },
    { family: 'nursing', locales: surface.locales },
  ];
}

/** An offer belongs on a surface only priced in that market's currency. */
export function offerCurrencyMatchesSeoMarket(marketId: string, currency: string | null | undefined): boolean {
  const surface = seoMarketSurface(marketId);
  return surface !== null && currency === surface.currency;
}
