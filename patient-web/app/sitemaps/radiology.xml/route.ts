import { sitemapRoute, localizedSitemap } from "@/lib/sitemap";
import { allCatalogueRows } from "@/lib/sitemap-catalogue";
import { CONTENT_LOCALES } from "@/lib/seo";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

/** Radiology: each reviewed service (/{locale}/diagnostics/radiology/{id}), ar/en + x-default (the
 *  detail page's declared set). Every catalogue page is read — the sitemap used to stop at the
 *  first 100 services. The /radiology/{service}/{city} variants are not listed: their content does
 *  not depend on the city, so they point at the service page (canonical) and are not indexed. */
export function GET() {
  return sitemapRoute(async () => {
    const services = await allCatalogueRows<{ id?: string }>("/radiology/services");
    return localizedSitemap(services.filter((s) => s.id).map((s) => ({ path: `/diagnostics/radiology/${encodeURIComponent(String(s.id))}`, priority: "0.8", locales: CONTENT_LOCALES })));
  });
}
