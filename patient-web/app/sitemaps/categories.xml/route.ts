import { locales, type Locale } from "@/lib/i18n";
import { escXml, hreflangLinksPerLocale, localizedUrl } from "@/lib/seo";
import { sitemapFeed, sitemapRoute, urlsetResponse } from "@/lib/sitemap";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

type CategoryNode = { name?: string; ar_name?: string; subs?: Record<string, number>; sub_ar_names?: Record<string, string> };
type CategoryTree = { categories?: CategoryNode[] };

/**
 * W-28: the catalogue category pages (/{locale}/c/{category} and /{locale}/c/{category}/{sub}) are
 * indexable but were in no sitemap. Category names are per-locale (each locale's tree names its own
 * pages), so the alternates of a category are the OTHER locales' names for the same category —
 * joined across the six trees on the Arabic canonical name the backend reports (`ar_name` /
 * `sub_ar_names`). Reusing one locale's name under every locale (the old shape) pointed each
 * alternate at a URL that is not that locale's canonical category page. A node the backend cannot
 * map to an Arabic name claims only its own locale: absent data, absent claim.
 */
export function GET() {
  return sitemapRoute(async () => {
    const trees = await Promise.all(locales.map(async (locale: Locale) => ({ locale, tree: await sitemapFeed<CategoryTree>(`/public/categories/${locale}`) })));
    // identity (Arabic category [+ Arabic sub]) -> the path of that category in each locale that names it
    const groups = new Map<string, { paths: Partial<Record<Locale, string>>; changefreq: string; priority: string }>();
    const add = (key: string, locale: Locale, path: string, changefreq: string, priority: string) => {
      const group = groups.get(key) ?? { paths: {}, changefreq, priority };
      group.paths[locale] = path;
      groups.set(key, group);
    };
    for (const { locale, tree } of trees) {
      for (const category of tree.categories ?? []) {
        if (!category.name) continue;
        const main = `/c/${encodeURIComponent(category.name)}`;
        const catKey = category.ar_name ? `cat:${category.ar_name}` : `own:${locale}:${main}`;
        add(catKey, locale, main, "daily", "0.8");
        for (const sub of Object.keys(category.subs ?? {})) {
          const path = `${main}/${encodeURIComponent(sub)}`;
          const arSub = category.sub_ar_names?.[sub];
          const subKey = category.ar_name && arSub ? `sub:${category.ar_name}/${arSub}` : `own:${locale}:${path}`;
          add(subKey, locale, path, "weekly", "0.7");
        }
      }
    }
    const urls: string[] = [];
    for (const group of groups.values()) {
      const alternates = hreflangLinksPerLocale((l) => group.paths[l] ?? null);
      for (const locale of locales) {
        const path = group.paths[locale];
        if (path) urls.push(`  <url><loc>${escXml(localizedUrl(locale, path))}</loc>${alternates}<changefreq>${group.changefreq}</changefreq><priority>${group.priority}</priority></url>`);
      }
    }
    return urlsetResponse(urls);
  });
}
