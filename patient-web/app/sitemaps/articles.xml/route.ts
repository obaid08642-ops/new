import { sitemapRoute, listItems, localizedSitemap, sitemapFeed } from "@/lib/sitemap";
import { CONTENT_LOCALES } from "@/lib/seo";
import type { Locale } from "@/lib/i18n";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/**
 * Published health articles: /{locale}/articles/{slug}. An article exists in Arabic, English, or
 * both — the detail page declares exactly the languages its titles exist in (+ x-default), and the
 * backend feed reports that set per article (`locales`). A row without the set (older backend)
 * claims Arabic only: absent data, absent claim.
 */
export function GET() {
  return sitemapRoute(async () => {
    const rows = listItems<{ slug: string; lastmod?: string; locales?: string[] }>(await sitemapFeed("/public/sitemaps/articles/ar", 3600));
    return localizedSitemap(rows.filter((a) => a.slug).map((a) => {
      const langs = CONTENT_LOCALES.filter((l) => a.locales?.includes(l)) as Locale[];
      return { path: `/articles/${encodeURIComponent(a.slug)}`, lastmod: a.lastmod, priority: "0.7", locales: langs.length ? langs : (["ar"] as Locale[]) };
    }));
  });
}
