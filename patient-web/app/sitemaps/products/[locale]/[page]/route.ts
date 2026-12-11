import { NextResponse } from "next/server";
import { getProductSitemap } from "@/lib/api/public-products-server";
import { isLocale } from "@/lib/i18n";
import { localizedUrl, SITEMAP_NS, hreflangLinksPerLocale } from "@/lib/seo";
import { discoveryMarketForRequest } from "@/lib/sitemap";
import { seoMarketSurface } from "@/lib/seo-market";

export const revalidate = 21600;

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

type Props = { params: Promise<{ locale: string; page: string }> };

/** Paginated product sitemap (same-host URLs for /{lang}/p/{slug}). */
export async function GET(req: Request, { params }: Props) {
  const { locale, page } = await params;
  const pageNum = Number((page || "").replace(/\.xml$/, ""));
  if (!isLocale(locale) || !Number.isInteger(pageNum) || pageNum < 1) {
    return new NextResponse("not_found", { status: 404 });
  }
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  const surface = market === "SA" ? null : seoMarketSurface(market);
  if (surface && !surface.locales.includes(locale)) return new NextResponse("not_found", { status: 404 });
  const data = await getProductSitemap(locale, pageNum, market);
  if (!data) return new NextResponse("upstream_unavailable", { status: 503 });
  const urls = data.urls.map((u) => {
    const path = `/p/${encodeURIComponent(u.slug)}`;
    const loc = surface ? `${surface.origin}/${locale}${path}` : localizedUrl(locale, path);
    const alt = surface
      ? surface.locales.map((l) => {
          const slug = u.alternates?.[l] || (l === locale ? u.slug : null);
          return slug ? `<xhtml:link rel="alternate" hreflang="${surface.hreflangTags[l] ?? l}" href="${esc(`${surface.origin}/${l}/p/${encodeURIComponent(slug)}`)}" />` : "";
        }).join("") + (u.alternates?.[surface.defaultLocale] || locale === surface.defaultLocale
          ? `<xhtml:link rel="alternate" hreflang="x-default" href="${esc(`${surface.origin}/${surface.defaultLocale}/p/${encodeURIComponent(u.alternates?.[surface.defaultLocale] || u.slug)}`)}" />` : "")
      : hreflangLinksPerLocale((l) => {
          const s = u.alternates?.[l] || (l === locale ? u.slug : null);
          return s ? `/p/${encodeURIComponent(s)}` : null;
        });
    return `  <url><loc>${esc(loc)}</loc>${alt}${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}<changefreq>weekly</changefreq><priority>0.8</priority></url>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${SITEMAP_NS}>\n${urls.join("\n")}\n</urlset>`;
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
