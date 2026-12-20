import { locales, type Locale } from "@/lib/i18n";
import { escXml, hreflangLinksPerLocale, localizedUrl } from "@/lib/seo";
import { discoveryMarketForRequest, sitemapFeed, sitemapRoute, urlsetResponse } from "@/lib/sitemap";
import { seoMarketSurface } from "@/lib/seo-market";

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
export function GET(req?: Request) {
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  return sitemapRoute(async () => {
    // EG-9: Egypt reads its own ar/en category trees (backend counts only
    // Egypt-offered products); Saudi reads the shipped six.
    const marketLocales: readonly Locale[] = market === "SA" ? locales : seoMarketSurface(market)!.locales;
    const trees = await Promise.all(marketLocales.map(async (locale: Locale) => ({ locale, tree: await sitemapFeed<CategoryTree>(`/public/categories/${locale}`, 21600, market) })));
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
    const surface = market === "SA" ? null : seoMarketSurface(market);
    for (const group of groups.values()) {
      const alternates = surface
        ? surface.locales.filter((l) => group.paths[l]).map((l) => `<xhtml:link rel="alternate" hreflang="${surface.hreflangTags[l] ?? l}" href="${escXml(`${surface.origin}/${l}${group.paths[l]}`)}" />`).join("")
          + (group.paths[surface.defaultLocale] ? `<xhtml:link rel="alternate" hreflang="x-default" href="${escXml(`${surface.origin}/${surface.defaultLocale}${group.paths[surface.defaultLocale]}`)}" />` : "")
        : hreflangLinksPerLocale((l) => group.paths[l] ?? null);
      for (const locale of marketLocales) {
        const path = group.paths[locale];
        if (path) urls.push(`  <url><loc>${escXml(surface ? `${surface.origin}/${locale}${path}` : localizedUrl(locale, path))}</loc>${alternates}<changefreq>${group.changefreq}</changefreq><priority>${group.priority}</priority></url>`);
      }
    }
    return urlsetResponse(urls);
  });
}
