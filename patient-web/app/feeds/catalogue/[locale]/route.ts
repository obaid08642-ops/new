import { NextResponse } from "next/server";
import { isLocale } from "@/lib/i18n";
import { discoveryMarketForRequest, sitemapFeed, sitemapRoute } from "@/lib/sitemap";
import { catalogueCsv, type MerchantFeedItem } from "@/lib/merchant-feed";

export const revalidate = 21600;

type Page = { page: number; pages: number; items: MerchantFeedItem[] };
const MAX_PAGES = 60;

/**
 * Public CSV extract of the governed product catalogue, one file per language:
 * https://nabd.plus/feeds/catalogue/{locale}.csv — the download form of the merchant feed,
 * for directories, researchers and data citations (seo.md 10.3). Built from the same public
 * catalogue as the product pages, the sitemaps and the merchant feed (over-the-counter
 * products only; the backend feed never sends a prescription item); if the backend fails
 * the route answers 503 (see `sitemapRoute`), never a partial file.
 */
export async function GET(req: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = raw.replace(/\.csv$/, "");
  if (!isLocale(locale)) return new NextResponse("not_found", { status: 404 });
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  if (market === "EG" && locale !== "ar" && locale !== "en") return new NextResponse("not_found", { status: 404 });
  return sitemapRoute(async () => {
    const first = await sitemapFeed<Page>(`/public/feeds/merchant/${locale}/1`, 21600, market);
    const rest = await Promise.all(
      Array.from({ length: Math.max(Math.min(first.pages, MAX_PAGES) - 1, 0) }, (_, i) => sitemapFeed<Page>(`/public/feeds/merchant/${locale}/${i + 2}`, 21600, market)),
    );
    const items = [first, ...rest].flatMap((p) => p.items);
    return new NextResponse(catalogueCsv(locale, items, market), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400",
        "Content-Disposition": `attachment; filename="nabd-plus-catalogue-${locale}.csv"`,
      },
    });
  });
}
