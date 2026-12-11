import { localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Public, reviewed, index-eligible doctors: /{locale}/doctor/{slug}. The detail page declares
 *  ar/en + x-default (record content exists in those languages), so the sitemap claims the same set.
 *  The /doctor/{slug}/{city} variants are not listed: they repeat the same doctor for any city.
 *  Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 *  per-locale files instead (/sitemaps/doctors/{locale}/{n}.xml, ar/en only). */
export function GET() {
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("doctors")));
}
