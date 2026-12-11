import { localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Doctors by specialty and city: /{locale}/doctors/{specialty}/{city}, only for pairs that have
 *  public doctors (an empty pair answers noindex), ar/en + x-default (the grid page's declared set).
 *  Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 *  per-locale files instead (/sitemaps/locations/{locale}/{n}.xml, ar/en only). */
export function GET() {
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("locations")));
}
