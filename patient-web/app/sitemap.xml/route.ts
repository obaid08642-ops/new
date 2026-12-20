import { NextResponse } from "next/server";
import { locales } from "@/lib/i18n";
import { CONTENT_LOCALES, siteOrigin } from "@/lib/seo";
import { getProductSitemap } from "@/lib/api/public-products-server";
import { patientApiUrl } from "@/lib/api/upstream";
import { getDisabledModules } from "@/lib/api/public-config-server";
import { MODULE_SITEMAPS } from "@/lib/modules";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { entriesForLocale, localizedUrlCount, MAX_SITEMAP_URLS, sitemapPageCount } from "@/lib/sitemap";
import { labSitemapEntries, nursingSitemapEntries } from "@/lib/sitemap-catalogue";
import { SITEMAP_FAMILIES, sitemapFamilyEntries, type SitemapFamily } from "@/lib/sitemap-families";
import { EG_WIRED_SITEMAP_FAMILIES, seoDiscoveryEmissionAllowed, seoMarketForHost, seoMarketSurface, sitemapFamiliesForMarket } from "@/lib/seo-market";

// Computed per request: a build-time prerender (backend unreachable during the image build) froze an
// index with no product sitemaps. The backend count itself is cached for an hour (fetch revalidate).
export const dynamic = "force-dynamic";

/** Sitemap index: static pages + paginated product sitemaps per locale. */
export async function GET(req?: Request) {
  // EG-5: the Egypt host has its own sitemap families (ar/en only, eg
  // origin) and emits them only once Egypt is served and its backend
  // feeds answer for the EG scope. Before that: no index at all — the
  // Saudi families must never be listed under eg.nabd.plus.
  if (seoMarketForHost(req?.headers.get("host")) === "EG") {
    if (!seoDiscoveryEmissionAllowed("EG")) {
      return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" } });
    }
    const egOrigin = seoMarketSurface("EG")!.origin;
    // EG-9: only families wired end to end for Egypt are listed, plus the
    // Egypt product pages (ar/en) counted from Egypt's own product feed —
    // a served+feeds-ready flip can no longer list a Saudi family file or
    // omit Egypt's catalogue. labs/nursing/services/radiology join when
    // their catalogue list feeds take a market selector.
    const egEntries = sitemapFamiliesForMarket("EG")
      .filter((f) => f.family !== "products" && EG_WIRED_SITEMAP_FAMILIES.includes(f.family))
      .map((f) => `${egOrigin}/sitemaps/${f.family}.xml`);
    let egPages = 0;
    try {
      const res = await fetch(patientApiUrl(`/public/sitemaps/products-count?market=EG`), { signal: publicReadSignal(),
        headers: { Accept: "application/json" },
        next: { revalidate: 3600 },
      } as RequestInit);
      if (res.ok) egPages = (await res.json().catch(() => null))?.pages || 0;
    } catch { egPages = 0; }
    if (!egPages) {
      const first = await getProductSitemap("ar", 1, "EG");
      egPages = first?.pages || 0;
    }
    for (const locale of seoMarketSurface("EG")!.locales) {
      for (let p = 1; p <= egPages; p++) egEntries.push(`${egOrigin}/sitemaps/products/${locale}/${p}.xml`);
    }
    const egXml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${egEntries
      .map((loc) => `  <sitemap><loc>${loc}</loc></sitemap>`)
      .join("\n")}\n</sitemapindex>`;
    return new NextResponse(egXml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
  }
  const entries: string[] = [
    `${siteOrigin()}/sitemaps/static.xml`,
    `${siteOrigin()}/sitemaps/categories.xml`,
  ];
  // a switched-off module drops its entity sitemaps (#953)
  const disabled = await getDisabledModules();
  const hidden = new Set([...disabled].flatMap((key) => MODULE_SITEMAPS[key] ?? []));
  const kept = entries.filter((url) => !hidden.has(url.slice(url.lastIndexOf("/") + 1)));
  entries.length = 0;
  entries.push(...kept);
  // The fixed families: one localized file each while the family fits the
  // 50,000-URL protocol cap — counted per declared locale, so an ar/en
  // family fits 25,000 entities and a six-locale family 8,333; past it,
  // the paged per-locale files for exactly the locales the entries declare
  // (the single file would 503, W-29). A feed that fails keeps the legacy
  // file listed — it answers 503 + Retry-After itself, so the family never
  // silently vanishes from the index. Feeds are Next-cached for 6 h, like
  // the labs/nursing counts below.
  const familyOrder: SitemapFamily[] = [
    "doctors", "facilities", "conditions", "locations",
    "services", "pharmacies", "radiology", "articles",
  ];
  for (const family of familyOrder) {
    if (!SITEMAP_FAMILIES.includes(family)) continue;
    if (hidden.has(`${family}.xml`)) continue;
    let familyEntries: Awaited<ReturnType<typeof sitemapFamilyEntries>> | null = null;
    try { familyEntries = await sitemapFamilyEntries(family); } catch { familyEntries = null; }
    if (familyEntries && localizedUrlCount(familyEntries) > MAX_SITEMAP_URLS) {
      for (const locale of locales) {
        const count = entriesForLocale(locale, familyEntries).length;
        if (!count) continue;
        for (let p = 1; p <= sitemapPageCount(count); p++) {
          entries.push(`${siteOrigin()}/sitemaps/${family}/${locale}/${p}.xml`);
        }
      }
    } else {
      entries.push(`${siteOrigin()}/sitemaps/${family}.xml`);
    }
  }
  // labs and nursing are paged per locale (/sitemaps/<kind>/<locale>/<n>.xml, <= 45,000 URLs each); a module switched off drops its pages.
  // A feed that fails leaves that kind out of this index only: the other sitemaps and the pages crawlers already know stay.
  // Labs claim ar/en only (the lab-by-city page's declared set); nursing pages declare all six.
  const paged: Array<[string, string, () => Promise<unknown[]>, readonly string[]]> = [
    ["labs", "labs.xml", labSitemapEntries, CONTENT_LOCALES],
    ["nursing", "nursing.xml", nursingSitemapEntries, locales],
  ];
  for (const [kind, file, build, langs] of paged) {
    if (hidden.has(file)) continue;
    let count = 0;
    try { count = (await build()).length; } catch { count = 0; }
    if (!count) continue;
    for (const locale of langs) for (let p = 1; p <= sitemapPageCount(count); p++) entries.push(`${siteOrigin()}/sitemaps/${kind}/${locale}/${p}.xml`);
  }
  for (const locale of locales) {
    // Light count endpoint (bytes, not megabytes): total → pages.
    let pages = 0;
    try {
      const res = await fetch(patientApiUrl(`/public/sitemaps/products-count`), { signal: publicReadSignal(),
        headers: { Accept: "application/json" },
        next: { revalidate: 3600 },
      } as RequestInit);
      if (res.ok) pages = (await res.json().catch(() => null))?.pages || 0;
    } catch { pages = 0; }
    // Fallback: full page-1 (also repairs a count outage).
    if (!pages) {
      const first = await getProductSitemap(locale, 1);
      pages = first?.pages || 0;
    }
    for (let p = 1; p <= pages; p++) {
      entries.push(`${siteOrigin()}/sitemaps/products/${locale}/${p}.xml`);
    }
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
    .map((loc) => `  <sitemap><loc>${loc}</loc></sitemap>`)
    .join("\n")}\n</sitemapindex>`;
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
