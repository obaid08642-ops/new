import { NextResponse } from "next/server";
import { isLocale } from "@/lib/i18n";
import { discoveryMarketForRequest, egFamilyClosedResponse, pagedSitemapResponse, sitemapRoute } from "@/lib/sitemap";
import { isSitemapFamily, sitemapFamilyEntries } from "@/lib/sitemap-families";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ family: string; locale: string; page: string }> };

/**
 * Paged sitemap /sitemaps/<family>/{locale}/{n}.xml for the fixed families
 * (doctors, facilities, pharmacies, conditions, articles, locations,
 * services, radiology): one locale per file, at most 25,000 URLs each (see
 * pagedSitemapResponse — the labs/nursing shape). The index lists these
 * files once a family outgrows the single localized file (50,000 URLs,
 * counted per declared locale); below that the legacy
 * /sitemaps/<family>.xml is listed instead. A file exists only for a locale
 * the family's entries declare (ar/en for entity detail families, the
 * title languages for articles, all six for services and the pharmacies
 * by-city entries) — any other locale answers 404, as labs do. The
 * static labs/nursing/products segments win over this dynamic one.
 */
export async function GET(req: Request, { params }: Props) {
  const { family, locale, page } = await params;
  const pageNum = Number((page || "").replace(/\.xml$/, ""));
  if (!isSitemapFamily(family) || !isLocale(locale) || !Number.isInteger(pageNum) || pageNum < 1) {
    return new NextResponse("not_found", { status: 404 });
  }
  // EG-9: Egypt host gate + ar/en only; services/radiology not wired for EG.
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  if (market === "EG" && (family === "services" || family === "radiology")) return egFamilyClosedResponse();
  return sitemapRoute(async () => pagedSitemapResponse(locale, await sitemapFamilyEntries(family, market), pageNum, undefined, market));
}
