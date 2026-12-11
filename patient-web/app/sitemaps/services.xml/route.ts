import { localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Home nursing by city and catalogue services by city, six locales + x-default (the hub pages' declared set).
 *  Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 *  per-locale files instead (/sitemaps/services/{locale}/{n}.xml). */
export function GET() {
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("services")));
}
