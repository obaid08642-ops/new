import { sitemapRoute, listItems, localizedSitemap, sitemapFeed } from "@/lib/sitemap";
import { CONTENT_LOCALES } from "@/lib/seo";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Public, reviewed, index-eligible doctors: /{locale}/doctor/{slug}. The detail page declares
 *  ar/en + x-default (record content exists in those languages), so the sitemap claims the same set.
 *  The /doctor/{slug}/{city} variants are not listed: they repeat the same doctor for any city. */
export function GET() {
  return sitemapRoute(async () => {
    const doctors = listItems<{ slug: string; lastmod?: string }>(await sitemapFeed("/public/sitemaps/doctors/ar"));
    return localizedSitemap(doctors.filter((d) => d.slug).map((d) => ({ path: `/doctor/${encodeURIComponent(d.slug)}`, lastmod: d.lastmod, priority: "0.85", locales: CONTENT_LOCALES })));
  });
}
