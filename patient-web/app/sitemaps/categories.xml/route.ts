import { locales, type Locale } from "@/lib/i18n";
import { localeEntries, sitemapFeed, sitemapRoute, urlsetResponse } from "@/lib/sitemap";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

type CategoryTree = { categories?: Array<{ name?: string; subs?: Record<string, number> }> };

/**
 * W-28: the catalogue category pages (/{locale}/c/{category} and /{locale}/c/{category}/{sub}) are
 * indexable but were in no sitemap. Category names are per-locale (each locale's tree names its own
 * pages), so each locale's URLs come from that locale's tree — one <url> per locale, hreflang-linked
 * like every other family.
 */
export function GET() {
  return sitemapRoute(async () => {
    const perLocale = await Promise.all(
      locales.map(async (locale: Locale) => {
        const tree = await sitemapFeed<CategoryTree>(`/public/categories/${locale}`);
        const paths: Array<{ path: string; changefreq: string; priority: string }> = [];
        for (const category of tree.categories ?? []) {
          if (!category.name) continue;
          const main = `/c/${encodeURIComponent(category.name)}`;
          paths.push({ path: main, changefreq: "daily", priority: "0.8" });
          for (const sub of Object.keys(category.subs ?? {})) {
            paths.push({ path: `${main}/${encodeURIComponent(sub)}`, changefreq: "weekly", priority: "0.7" });
          }
        }
        return localeEntries(locale, paths);
      }),
    );
    return urlsetResponse(perLocale.flat());
  });
}
