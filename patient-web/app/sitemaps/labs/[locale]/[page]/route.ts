import { NextResponse } from "next/server";
import { isLocale } from "@/lib/i18n";
import { CONTENT_LOCALES } from "@/lib/seo";
import { discoveryMarketForRequest, egFamilyClosedResponse, pagedSitemapResponse, sitemapRoute } from "@/lib/sitemap";
import { labSitemapEntries } from "@/lib/sitemap-catalogue";

// Dynamic: the feeds are cached in the Next data cache instead (a build without the backend must not fail).
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string; page: string }> };

/** Paged sitemap /sitemaps/labs/{locale}/{n}.xml: one locale per file, at most 25,000 URLs each (see
 *  pagedSitemapResponse). Only ar/en files exist: the lab-by-city page declares ar/en + x-default. */
export async function GET(req: Request, { params }: Props) {
  const { locale, page } = await params;
  const pageNum = Number((page || "").replace(/\.xml$/, ""));
  if (!isLocale(locale) || !(CONTENT_LOCALES as readonly string[]).includes(locale) || !Number.isInteger(pageNum) || pageNum < 1) return new NextResponse("not_found", { status: 404 });
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  if (market === "EG") return egFamilyClosedResponse(); // EG-9: catalogue list feed not market-parameterised yet
  return sitemapRoute(async () => pagedSitemapResponse(locale, await labSitemapEntries(), pageNum));
}
