import { discoveryMarketForRequest, egFamilyClosedResponse, localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Pharmacies: each public pharmacy (/{locale}/pharmacy/{slug}) and the pharmacies-by-city pages
 *  (/{locale}/pharmacies/{city}). The pharmacy detail page declares ar/en + x-default; the
 *  by-city hub declares all six — each entry claims its own page's set.
 *  Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 *  per-locale files instead (/sitemaps/pharmacies/{locale}/{n}.xml; a non-ar/en file holds
 *  only the by-city entries that declare that locale). */
export function GET(req?: Request) {
  // EG-9: the Egypt host renders Egypt's own feed (ar/en, eg origin) only
  // once both discovery legs hold; before that 404 noindex.
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("pharmacies", market), market));
}
