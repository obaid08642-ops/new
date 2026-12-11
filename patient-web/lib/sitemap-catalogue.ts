import { citySlugs, listItems, sitemapFeed } from "@/lib/sitemap";
import { CONTENT_LOCALES } from "@/lib/seo";
import type { Locale } from "@/lib/i18n";
import { citiesOf, publicNursingServices, serviceTokens } from "@/lib/nursing/service-pages";

/** `locales` is the page-declared hreflang set (default all six); `changefreq` overrides the weekly default. */
export type CatalogueEntry = { path: string; lastmod?: string; changefreq?: string; priority?: string; locales?: readonly Locale[] };

/**
 * Sanity bound on a feed's own page count (100 rows/page => 1,000,000 rows).
 * Past it the feed is broken, and the sitemap must fail honestly (503 via
 * sitemapRoute) instead of silently truncating or looping forever.
 */
const MAX_FEED_PAGES_SANITY = 10_000;
const FEED_PAGE_CONCURRENCY = 10;
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined);

/** Every row of a catalogue feed that answers `{ data, total_pages }` when asked for a page (an older answer that is a plain list is returned as it is). All pages are read — the old 30-page cap silently dropped every lab test past 3,000. */
export async function allCatalogueRows<T>(path: string, pageSize = 100): Promise<T[]> {
  const first = await sitemapFeed<unknown>(`${path}?page=1&limit=${pageSize}`);
  const rows = listItems<T>(first);
  const pages = Number((first as { total_pages?: number } | null)?.total_pages) || 1;
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_FEED_PAGES_SANITY) {
    throw new Error(`sitemap_feed_pages:${path}:${pages}`);
  }
  for (let start = 2; start <= pages; start += FEED_PAGE_CONCURRENCY) {
    const batch = Array.from(
      { length: Math.min(FEED_PAGE_CONCURRENCY, pages - start + 1) },
      (_, i) => start + i,
    );
    const chunks = await Promise.all(
      batch.map(async (p) => listItems<T>(await sitemapFeed<unknown>(`${path}?page=${p}&limit=${pageSize}`))),
    );
    for (const chunk of chunks) rows.push(...chunk);
  }
  return rows;
}

/**
 * Lab tests by city: /labs/{test}/{city} for every reviewed test of the catalogue, including a test no lab offers yet (the page shows "notify me").
 * All pages of the catalogue are read: the sitemap used to stop at the first 100 tests.
 * The lab-by-city page declares ar/en + x-default, so the entries claim that set and only the
 * ar/en paged files exist.
 */
export async function labSitemapEntries(): Promise<CatalogueEntry[]> {
  const [rows, cities] = await Promise.all([
    allCatalogueRows<{ slug?: string; short_code?: string; id?: string; updatedAt?: string; updated_at?: string }>("/labs/services"),
    citySlugs(),
  ]);
  const tests = rows
    .map((x) => ({ token: x.slug || x.short_code || x.id, lastmod: day(x.updatedAt ?? x.updated_at) }))
    .filter((t): t is { token: string; lastmod: string | undefined } => Boolean(t.token));
  return tests.flatMap((t) => cities.map((c) => ({ path: `/labs/${encodeURIComponent(t.token)}/${encodeURIComponent(c)}`, lastmod: t.lastmod, priority: "0.7", locales: CONTENT_LOCALES })));
}

/** Home nursing by service and city: /home-nursing/{city}/{service} for every approved catalogue service, whether or not a nurse offers it yet. The page declares all six locales, so the entries do too. */
export async function nursingSitemapEntries(): Promise<CatalogueEntry[]> {
  const [data, cityData] = await Promise.all([sitemapFeed<unknown>("/home-care/services"), sitemapFeed<unknown>("/locations/cities")]);
  const cities = citiesOf(cityData).map((c) => c.slug).slice(0, 150);
  const tokens = serviceTokens(publicNursingServices(data)).map((x) => x.token);
  return tokens.flatMap((t) => cities.map((c) => ({ path: `/home-nursing/${encodeURIComponent(c)}/${encodeURIComponent(t)}`, priority: "0.6" })));
}
