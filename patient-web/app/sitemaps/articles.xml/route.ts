import { discoveryMarketForRequest, egFamilyClosedResponse, localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/**
 * Published health articles: /{locale}/articles/{slug}. An article exists in Arabic, English, or
 * both — the detail page declares exactly the languages its titles exist in (+ x-default), and the
 * backend feed reports that set per article (`locales`). A row without the set (older backend)
 * claims Arabic only: absent data, absent claim.
 * Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 * per-locale files instead (/sitemaps/articles/{locale}/{n}.xml, each holding only the
 * articles that declare that locale).
 */
export function GET(req?: Request) {
  // EG-9: the Egypt host renders Egypt's own feed (ar/en, eg origin) only
  // once both discovery legs hold; before that 404 noindex.
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("articles", market), market));
}
