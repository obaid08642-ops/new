import { NextResponse } from "next/server";
import { locales, type Locale } from "@/lib/i18n";
import { SITEMAP_NS, escXml, hreflangLinksFor, localizedUrl } from "@/lib/seo";
import { seoDiscoveryEmissionAllowed, seoMarketForHost, seoMarketSurface, type SeoMarketId } from "@/lib/seo-market";
import { publicReadSignal } from "@/lib/api/public-timeout";

/** Sitemap protocol limit per file. */
export const MAX_SITEMAP_URLS = 50_000;
/** The protocol allows 50,000 URLs and 50 MB (uncompressed) per file; a test fails above these margins. */
export const SITEMAP_LIMIT_URLS = 45_000;
export const SITEMAP_MAX_BYTES = 45 * 1024 * 1024;
/**
 * What one paged file holds. A URL with its six hreflang links and x-default is about 0.8-1.1 KB, so 45,000 of them would pass the byte limit
 * long before the count one (about 48 MB): 25,000 keeps a file near 28 MB even with longer slugs.
 */
export const SITEMAP_PAGE_URLS = 25_000;

export function backendOrigin() {
  return (process.env.NEXT_PUBLIC_API_URL || "https://api.nabd.plus").replace(/\/$/, "");
}

/**
 * GET a backend JSON feed for a sitemap. Throws when the backend fails (see `sitemapRoute`): an
 * empty sitemap is never published, it would tell crawlers every page is gone. The feed itself is
 * kept in the Next data cache for `revalidate` seconds.
 */
export async function sitemapFeed<T>(path: string, revalidate = 21600, market: SeoMarketId = "SA"): Promise<T> {
  // EG-9: a non-launch market asks the backend feed for its own scope
  // explicitly. The query string is part of the fetch cache key, so an EG
  // page is never served from the SA cache entry (or vice versa). The SA
  // URL is unchanged byte-for-byte.
  const scoped = market === "SA" ? path : `${path}${path.includes("?") ? "&" : "?"}market=${market}`;
  const res = await fetch(`${backendOrigin()}/api/v1${scoped}`, { signal: publicReadSignal(),
    // issue 1541: the backend purges "sitemap" when a provider is deleted, so its entry leaves the sitemap at once
    next: { revalidate, tags: ["sitemap"] },
    headers: { "User-Agent": "NabdPlus-Sitemap-Renderer/1.0", Accept: "application/json" },
  } as RequestInit);
  if (!res.ok) throw new Error(`sitemap_feed_${res.status}:${scoped}`);
  return (await res.json()) as T;
}

/** Items of a list response ({items}|{data}|{urls}|array). */
export function listItems<T = Record<string, unknown>>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  const d = data as { items?: T[]; data?: T[]; urls?: T[] } | null;
  return d?.urls ?? d?.items ?? d?.data ?? [];
}

/** The public city slugs (same source the city pages read). */
export async function citySlugs(market: SeoMarketId = "SA"): Promise<string[]> {
  const data = await sitemapFeed<unknown>("/locations/cities", 21600, market);
  const prefix = new RegExp(`^${market.toLowerCase()}-`);
  return [...new Set(listItems<{ code?: string }>(data).map((c) => String(c.code || "").replace(prefix, "").toLowerCase()).filter(Boolean))].slice(0, 150);
}

/**
 * EG-9 host gate for every sitemap/llms-full/merchant document route:
 * the Egypt host emits only once BOTH legs hold (served + feeds-ready);
 * before that 404 + noindex, never the Saudi document under eg.nabd.plus.
 * Returns the market to render, or a closed response to return as-is.
 */
export function discoveryMarketForRequest(req?: Request | null): SeoMarketId | NextResponse {
  const market = seoMarketForHost(req?.headers.get("host"));
  if (market === "EG" && !seoDiscoveryEmissionAllowed("EG")) {
    return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" } });
  }
  return market;
}

/** Closed answer for a family not yet wired for Egypt (see EG_WIRED_SITEMAP_FAMILIES). */
export function egFamilyClosedResponse(): NextResponse {
  return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" } });
}

/**
 * One locale-less path. `locales` is the set the PAGE declares as hreflang alternates
 * (lib/seo.ts): hub/static/product/category families declare all six (the default), entity
 * detail families declare CONTENT_LOCALES (ar/en) because the record content exists only in
 * those languages. The sitemap must claim exactly the page's set — a wider claim is
 * non-reciprocal and engines ignore the alternates.
 */
type Entry = { path: string; lastmod?: string; changefreq?: string; priority?: string; locales?: readonly Locale[] };

/** The declared locale set of an entry (all six unless the page declares fewer). */
export const entryLocales = (e: Entry): readonly Locale[] => e.locales ?? locales;

/**
 * URLs a localized (all-declared-locales) file would hold for these entries: one per declared
 * locale, so an ar/en entity costs 2 URLs and a six-locale hub costs 6. This — not the entry
 * count — is what the 50,000-URL protocol cap and the index's paging threshold measure
 * (S1+S4 recompose: a fixed 8,333-entity threshold would page ar/en families at a third of
 * the file's real capacity, and would let a mixed family like pharmacies overflow unnoticed).
 */
export const localizedUrlCount = (entries: Entry[]): number =>
  entries.reduce((n, e) => n + entryLocales(e).length, 0);

/** Entries that declare `locale` — the only ones a per-locale paged file may list. */
export const entriesForLocale = (locale: Locale, entries: Entry[]): Entry[] =>
  entries.filter((e) => entryLocales(e).includes(locale));

/** One <url> per declared locale for a locale-less path, each carrying that set's hreflang links and x-default. */
export function localizedEntries(e: Entry, market: SeoMarketId = "SA"): string[] {
  const extra = `${e.lastmod ? `<lastmod>${escXml(e.lastmod)}</lastmod>` : ""}<changefreq>${e.changefreq ?? "weekly"}</changefreq><priority>${e.priority ?? "0.7"}</priority>`;
  if (market !== "SA") {
    // Egypt: ar/en only, eg origin, ar-EG/en-EG tags. The entry's declared
    // set is intersected with the market's, so a six-locale hub entry
    // renders its ar/en Egypt versions and nothing else.
    const surface = seoMarketSurface(market)!;
    const langs = entryLocales(e).filter((l) => surface.locales.includes(l));
    const alternates = langs
      .map((l) => `<xhtml:link rel="alternate" hreflang="${surface.hreflangTags[l] ?? l}" href="${escXml(`${surface.origin}/${l}${e.path}`)}" />`)
      .join("") + (langs.includes(surface.defaultLocale)
        ? `<xhtml:link rel="alternate" hreflang="x-default" href="${escXml(`${surface.origin}/${surface.defaultLocale}${e.path}`)}" />` : "");
    return langs.map((l: Locale) => `  <url><loc>${escXml(`${surface.origin}/${l}${e.path}`)}</loc>${alternates}${extra}</url>`);
  }
  const langs = entryLocales(e);
  const alternates = hreflangLinksFor(e.path, langs);
  return langs.map((l: Locale) => `  <url><loc>${escXml(localizedUrl(l, e.path))}</loc>${alternates}${extra}</url>`);
}

/**
 * The URL entries of one locale for locale-less paths: the page's own URL with its declared
 * hreflang set and x-default. Entries that do not declare this locale are skipped — a paged
 * ar/en family must not emit ur/hi/bn/fil URLs claiming alternates the page does not declare.
 */
export function localeEntries(locale: Locale, entries: Entry[], market: SeoMarketId = "SA"): string[] {
  if (market !== "SA") {
    const surface = seoMarketSurface(market)!;
    if (!surface.locales.includes(locale)) return [];
    return entriesForLocale(locale, entries)
      .flatMap((e) => localizedEntries(e, market).filter((u) => u.includes(`<loc>${surface.origin}/${locale}/`) || u.includes(`<loc>${surface.origin}/${locale}<`)));
  }
  return entriesForLocale(locale, entries).map((e) => {
    const extra = `${e.lastmod ? `<lastmod>${escXml(e.lastmod)}</lastmod>` : ""}<changefreq>${e.changefreq ?? "weekly"}</changefreq><priority>${e.priority ?? "0.7"}</priority>`;
    return `  <url><loc>${escXml(localizedUrl(locale, e.path))}</loc>${hreflangLinksFor(e.path, entryLocales(e))}${extra}</url>`;
  });
}

export const sitemapPageCount = (entries: number, pageSize = SITEMAP_PAGE_URLS) => Math.max(1, Math.ceil(entries / pageSize));

/**
 * One page of a paged sitemap: /sitemaps/<kind>/<locale>/<n>.xml. Each file holds one locale (so a catalogue of N paths needs N URLs per file,
 * not 6N) and at most SITEMAP_PAGE_URLS (25,000) of them; the index lists as many pages as the entries need. Only entries declaring
 * this locale are paged (an ar-only article never lands in the en file, so page counts differ per locale), a locale no entry declares
 * has no file at all (404, the labs ar/en precedent), and a page past the end is a 404.
 */
export function pagedSitemapResponse(locale: Locale, entries: Entry[], page: number, pageSize = SITEMAP_PAGE_URLS, market: SeoMarketId = "SA") {
  const declared = entriesForLocale(locale, entries);
  if (!declared.length || !Number.isInteger(page) || page < 1 || page > sitemapPageCount(declared.length, pageSize)) return new NextResponse("not_found", { status: 404 });
  const slice = declared.slice((page - 1) * pageSize, page * pageSize);
  return urlsetResponse(localeEntries(locale, slice, market));
}

export function urlsetResponse(entries: string[]) {
  // W-29: over the protocol cap this THROWS instead of silently truncating
  // (categories.xml used to slice to 50,000 and drop the rest without a
  // trace). sitemapRoute answers 503 and crawlers keep the URLs they know;
  // a family that outgrows the cap must move to the paged shape.
  if (entries.length > MAX_SITEMAP_URLS) throw new Error(`sitemap_overflow:${entries.length}>${MAX_SITEMAP_URLS}`);
  const body = entries.join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${SITEMAP_NS}>\n${body}\n</urlset>`;
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}

/**
 * A whole sitemap of locale-less paths, capped to the protocol limit (one URL per declared
 * locale: a six-locale family fits floor(50,000/6) = 8,333 entries, an ar/en family 25,000).
 * W-29: over the cap this THROWS instead of silently truncating — a partial sitemap tells crawlers the
 * dropped pages are gone, which is worse than not publishing (sitemapRoute answers 503 and crawlers keep
 * the URLs they know). A family that outgrows the cap must move to the paged per-locale shape
 * (pagedSitemapResponse, as products/labs/nursing already use); the index switches its listing
 * to the paged files at exactly this URL-count threshold.
 */
export function localizedSitemap(entries: Entry[], market: SeoMarketId = "SA") {
  const rendered = entries.flatMap((e) => localizedEntries(e, market));
  if (rendered.length > MAX_SITEMAP_URLS) throw new Error(`sitemap_overflow:${rendered.length}>${MAX_SITEMAP_URLS}`);
  return urlsetResponse(rendered);
}

/**
 * Runs a sitemap builder. When a feed fails it answers 503 + Retry-After, so crawlers come back
 * later and keep the URLs they know (never an empty or invented list). The routes are dynamic: a
 * build without the backend must not fail or freeze an empty file.
 */
export async function sitemapRoute(build: () => Promise<Response>): Promise<Response> {
  try {
    return await build();
  } catch {
    return new NextResponse("sitemap temporarily unavailable", { status: 503, headers: { "Retry-After": "600", "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
}
