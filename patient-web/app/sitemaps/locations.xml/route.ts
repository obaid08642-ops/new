import { sitemapRoute, listItems, localizedSitemap, sitemapFeed } from "@/lib/sitemap";
import { CONTENT_LOCALES } from "@/lib/seo";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Doctors by specialty and city: /{locale}/doctors/{specialty}/{city}, only for pairs that have
 *  public doctors (an empty pair answers noindex), ar/en + x-default (the grid page's declared set). */
export function GET() {
  return sitemapRoute(async () => {
    const rows = listItems<{ specialty?: string; city?: string; lastmod?: string }>(await sitemapFeed("/public/sitemaps/doctor-cities/ar", 86400));
    return localizedSitemap(rows.filter((r) => r.specialty && r.city).map((r) => ({
      path: `/doctors/${encodeURIComponent(String(r.specialty))}/${encodeURIComponent(String(r.city))}`, lastmod: r.lastmod, locales: CONTENT_LOCALES,
    })));
  });
}
