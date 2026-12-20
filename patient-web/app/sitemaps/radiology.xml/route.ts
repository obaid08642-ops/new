import { discoveryMarketForRequest, egFamilyClosedResponse, localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Radiology: each reviewed service (/{locale}/diagnostics/radiology/{id}), ar/en + x-default (the
 *  detail page's declared set). Every catalogue page is read — the sitemap used to stop at the
 *  first 100 services. The /radiology/{service}/{city} variants are not listed: their content does not depend on the
 *  city, so they point at the service page (canonical) and are not indexed.
 *  Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 *  per-locale files instead (/sitemaps/radiology/{locale}/{n}.xml, ar/en only). */
export function GET(req?: Request) {
  // EG-9: not yet wired for Egypt (catalogue list feed has no market
  // selector) — closed on the Egypt host, never Saudi rows as Egyptian.
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  if (market === "EG") return egFamilyClosedResponse();
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("radiology")));
}
