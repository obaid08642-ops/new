import { localizedSitemap, sitemapRoute } from "@/lib/sitemap";
import { sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Public hospitals and clinics: /{locale}/facility/{slug}, ar/en + x-default (the detail page's declared set).
 *  Past 50,000 URLs this file answers 503 (W-29) and the sitemap index lists the paged
 *  per-locale files instead (/sitemaps/facilities/{locale}/{n}.xml, ar/en only). */
export function GET() {
  return sitemapRoute(async () => localizedSitemap(await sitemapFamilyEntries("facilities")));
}
