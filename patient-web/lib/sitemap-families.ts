import { citySlugs, listItems, sitemapFeed } from "@/lib/sitemap";
import { allCatalogueRows, type CatalogueEntry } from "@/lib/sitemap-catalogue";
import { CONTENT_LOCALES } from "@/lib/seo";
import type { Locale } from "@/lib/i18n";
import type { SeoMarketId } from "@/lib/seo-market";

/**
 * S4 (visibility scale gates): the entry builders of the fixed sitemap
 * families, in one place so each family can be served two ways from the
 * same entries:
 *  - the legacy single file (/sitemaps/<family>.xml, every declared locale
 *    in one file), while the family fits the 50,000-URL protocol cap, and
 *  - the paged per-locale shape (/sitemaps/<family>/<locale>/<n>.xml,
 *    pagedSitemapResponse — the labs/nursing shape) once it outgrows it.
 * Before this, a family crossing the cap answered 503 for ALL its URLs
 * (W-29 throw in localizedSitemap) until someone moved it by hand. The
 * sitemap index now lists the paged files automatically when a family's
 * URL count (one URL per declared locale — S1: entity detail families
 * declare ar/en, hubs all six, articles their title languages) passes
 * 50,000; below the cap the legacy file is listed as before.
 *
 * Each builder stamps the page-declared locale set on its entries
 * (CONTENT_LOCALES for entity detail families, per-article sets for
 * articles, the six-locale default for hubs): the sitemap claims exactly
 * what the page declares, in both the legacy and the paged shape.
 *
 * No silent caps: radiology reads the whole catalogue feed (it used to stop
 * at limit=100), services list every service in every city (they used to
 * shrink cities-per-service to fit), and the labs feed reader no longer
 * stops at 30 pages (sitemap-catalogue.ts).
 */

export type SitemapFamily =
  | "doctors" | "facilities" | "pharmacies" | "conditions"
  | "articles" | "locations" | "services" | "radiology";

export const SITEMAP_FAMILIES: readonly SitemapFamily[] = [
  "doctors", "facilities", "pharmacies", "conditions",
  "articles", "locations", "services", "radiology",
];

export function isSitemapFamily(value: string): value is SitemapFamily {
  return (SITEMAP_FAMILIES as readonly string[]).includes(value);
}

type SlugRow = { slug: string; lastmod?: string };

const slugEntries = (
  rows: SlugRow[],
  pathOf: (slug: string) => string,
  extra: Partial<CatalogueEntry>,
): CatalogueEntry[] =>
  rows.filter((r) => r.slug).map((r) => ({ path: pathOf(encodeURIComponent(r.slug)), lastmod: r.lastmod, ...extra }));

export async function sitemapFamilyEntries(family: SitemapFamily, market: SeoMarketId = "SA"): Promise<CatalogueEntry[]> {
  // EG-9: services/radiology read catalogue list endpoints that do not
  // take a market selector yet; for Egypt they answer empty here and
  // their routes stay closed (EG_WIRED_SITEMAP_FAMILIES) rather than
  // listing the Saudi catalogue under eg.nabd.plus.
  if (market !== "SA" && (family === "services" || family === "radiology")) return [];
  switch (family) {
    case "doctors": {
      // Public, reviewed, index-eligible doctors. The /doctor/{slug}/{city}
      // variants are not listed: they repeat the same doctor for any city.
      const rows = listItems<SlugRow>(await sitemapFeed("/public/sitemaps/doctors/ar", 21600, market));
      return slugEntries(rows, (s) => `/doctor/${s}`, { priority: "0.85", locales: CONTENT_LOCALES });
    }
    case "facilities": {
      const rows = listItems<SlugRow>(await sitemapFeed("/public/sitemaps/facilities/ar", 21600, market));
      return slugEntries(rows, (s) => `/facility/${s}`, { changefreq: "monthly", priority: "0.7", locales: CONTENT_LOCALES });
    }
    case "pharmacies": {
      const [rows, cities] = await Promise.all([
        sitemapFeed("/public/sitemaps/pharmacies/ar", 21600, market).then((d) => listItems<SlugRow>(d)),
        citySlugs(market),
      ]);
      // Pharmacy detail pages declare ar/en; the by-city hubs declare all six.
      return [
        ...slugEntries(rows, (s) => `/pharmacy/${s}`, { priority: "0.7", locales: CONTENT_LOCALES }),
        ...cities.map((c) => ({ path: `/pharmacies/${encodeURIComponent(c)}`, priority: "0.6" })),
      ];
    }
    case "conditions": {
      const rows = listItems<SlugRow>(await sitemapFeed("/public/sitemaps/conditions/ar", 21600, market));
      return slugEntries(rows, (s) => `/condition/${s}`, { changefreq: "monthly", priority: "0.6", locales: CONTENT_LOCALES });
    }
    case "articles": {
      // An article exists in Arabic, English, or both — the detail page
      // declares exactly the languages its titles exist in, and the feed
      // reports that set per article (`locales`). A row without the set
      // (older backend) claims Arabic only: absent data, absent claim.
      const rows = listItems<SlugRow & { locales?: string[] }>(await sitemapFeed("/public/sitemaps/articles/ar", 3600, market));
      return rows.filter((r) => r.slug).map((r) => {
        const langs = CONTENT_LOCALES.filter((l) => r.locales?.includes(l)) as Locale[];
        return {
          path: `/articles/${encodeURIComponent(r.slug)}`,
          lastmod: r.lastmod,
          priority: "0.7",
          locales: langs.length ? langs : (["ar"] as Locale[]),
        };
      });
    }
    case "locations": {
      // Doctors by specialty and city, only for pairs that have public
      // doctors (an empty pair answers noindex).
      const rows = listItems<{ specialty?: string; city?: string; lastmod?: string }>(
        await sitemapFeed("/public/sitemaps/doctor-cities/ar", 86400, market),
      );
      return rows.filter((r) => r.specialty && r.city).map((r) => ({
        path: `/doctors/${encodeURIComponent(String(r.specialty))}/${encodeURIComponent(String(r.city))}`,
        lastmod: r.lastmod,
        locales: CONTENT_LOCALES,
      }));
    }
    case "services": {
      // Home nursing by city and catalogue services by city: EVERY service
      // in EVERY city. This used to shrink cities-per-service to fit the
      // single file — silent partial coverage as services grew. Overflow
      // now pages (index) or throws honestly (legacy file, W-29).
      const [data, cities] = await Promise.all([sitemapFeed<unknown>("/public/ai-catalog/services"), citySlugs()]);
      // Feed uses `id` (+optional slug); skip unidentifiable rows instead of emitting /undefined/.
      const ids = listItems<{ service_id?: string; slug?: string; id?: string }>(data)
        .map((i) => i.service_id || i.slug || i.id)
        .filter((x): x is string => Boolean(x));
      return [
        ...cities.map((c) => ({ path: `/home-nursing/${encodeURIComponent(c)}`, priority: "0.7" })),
        ...ids.flatMap((sid) => cities.map((c) => ({
          path: `/services/${encodeURIComponent(sid)}/${encodeURIComponent(c)}`, priority: "0.6",
        }))),
      ];
    }
    case "radiology": {
      // Each reviewed service. The /radiology/{service}/{city} variants are
      // not listed: their content does not depend on the city, so they point
      // at the service page (canonical) and are not indexed. The whole
      // catalogue feed is read, page by page — this used to stop at 100.
      const rows = await allCatalogueRows<{ id?: string }>("/radiology/services");
      return rows.filter((s) => s.id).map((s) => ({
        path: `/diagnostics/radiology/${encodeURIComponent(String(s.id))}`, priority: "0.8", locales: CONTENT_LOCALES,
      }));
    }
  }
}
