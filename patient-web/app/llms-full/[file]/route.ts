import { SA_MARKET_DEFAULTS } from "@/lib/market/market-defaults";
import { NextResponse } from "next/server";
import { backendList, cell, LLMS_LOCALES, type LlmsLocale, siteOriginForLlms } from "@/lib/llms-full";
import { discoveryMarketForRequest } from "@/lib/sitemap";
import { seoMarketSurface } from "@/lib/seo-market";

// Dynamic: the feeds are cached in the Next data cache (a build without the backend must not freeze a 503).
export const dynamic = "force-dynamic";

type Product = { slug?: string; sku?: string | number; name?: string; price?: number; currency?: string; form?: string; strength?: string; active_ingredient?: string; category?: string; is_rx?: boolean; url?: string };
type Props = { params: Promise<{ file: string }> };

/** /llms-full/{lang}.txt: every public product in one language, with its page in that language. */
export async function GET(req: Request, { params }: Props) {
  const { file } = await params;
  const locale = file.replace(/\.txt$/, "") as LlmsLocale;
  if (!file.endsWith(".txt") || !LLMS_LOCALES.includes(locale)) return new NextResponse("not_found", { status: 404 });
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  const eg = market === "EG";
  if (eg && locale !== "ar" && locale !== "en") return new NextResponse("not_found", { status: 404 });
  const origin = eg ? seoMarketSurface("EG")!.origin : siteOriginForLlms();
  try {
    const all: Product[] = [];
    // Every page until a short one: the old 30-page loop silently dropped
    // every product past 30,000. The sanity bound fails honestly (503)
    // instead of truncating or looping forever on a broken feed.
    for (let page = 1; ; page++) {
      if (page > 200) throw new Error(`llms_full_pages:${locale}`);
      const items = await backendList<Product>(`/public/products/search?limit=1000&page=${page}&locale=${locale}`, 86400, market);
      all.push(...items);
      if (items.length < 1000) break;
    }
    const lines = all.filter((p) => p.slug).map((p) => [
      // EG-9: an Egypt line never prints a SAR price — only a price the
      // backend itself labelled EGP (the registration price home).
      cell(p.name), eg && p.currency !== "EGP" ? "" : (p.price ?? ""), cell(eg ? (p.currency === "EGP" ? "EGP" : "") : (p.currency || SA_MARKET_DEFAULTS.currency.code)), cell(p.form), cell(p.strength), cell(p.active_ingredient), cell(p.category), p.is_rx ? "Rx" : "OTC",
      p.url && p.url.startsWith(`${origin}/${locale}/p/`) ? p.url : `${origin}/${locale}/p/${encodeURIComponent(String(p.slug))}`,
    ].join(" | "));
    const header = `# Nabd Plus${eg ? " Egypt" : ""} products (${locale}): ${lines.length}\n# name | price | currency | form | strength | active ingredient | category | Rx/OTC | page\n# Rx items need a prescription on Nabd Plus. Prices${eg ? " are in Egyptian pounds (EGP) where shown and" : ""} change: the page shows the current one.\n`;
    return new NextResponse(header + lines.join("\n") + "\n", { headers: { "Cache-Control": "public, max-age=86400, stale-while-revalidate=86400", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return new NextResponse(`# products (${locale}) temporarily unavailable\n`, { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "300" } });
  }
}
