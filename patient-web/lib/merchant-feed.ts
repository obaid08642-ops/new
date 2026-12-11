import { SA_MARKET_DEFAULTS } from "@/lib/market/market-defaults";
import { seoMarketSurface, type SeoMarketId } from "@/lib/seo-market";
import { escXml, localizedUrl } from "@/lib/seo";
import type { Locale } from "@/lib/i18n";
import { cdnImage } from "@/lib/api/public-products-server";

/** One row of GET /public/feeds/merchant/:locale/:page (over-the-counter products only; the backend never sends a prescription item). */
export type MerchantFeedItem = {
  id: string; slug: string; title: string; description: string | null; price: number; currency: string;
  available: boolean; image: string | null; brand: string | null; gtin: string | null; category: string | null;
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const tag = (name: string, value: string | null | undefined) => (value ? `<g:${name}>${escXml(value)}</g:${name}>` : "");

/**
 * Google Merchant Center product feed item (RSS 2.0 with the g: namespace; Microsoft Merchant Center reads the same format).
 * Required fields are always present; an item without a picture is left out (Merchant refuses it), not given a stock photo.
 * Without a GTIN the item says `identifier_exists=no` rather than inventing one. Price is the site price in SAR.
 */
export function merchantItemXml(locale: Locale, p: MerchantFeedItem, market: SeoMarketId = "SA"): string | null {
  const image = cdnImage(p.image);
  if (!image || !p.title || !(p.price > 0)) return null;
  const surface = market === "SA" ? null : seoMarketSurface(market);
  const link = surface ? `${surface.origin}/${locale}/p/${encodeURIComponent(p.slug)}` : localizedUrl(locale, `/p/${encodeURIComponent(p.slug)}`);
  return [
    "<item>",
    tag("id", p.id),
    `<title>${escXml(clip(p.title, 150))}</title>`,
    `<description>${escXml(clip(p.description || p.title, 5000))}</description>`,
    `<link>${escXml(link)}</link>`,
    tag("image_link", image),
    tag("availability", p.available ? "in_stock" : "out_of_stock"),
    tag("price", `${p.price.toFixed(2)} ${p.currency || surface?.currency || SA_MARKET_DEFAULTS.currency.code}`),
    tag("condition", "new"),
    tag("brand", p.brand),
    p.gtin ? tag("gtin", p.gtin) : tag("identifier_exists", "no"),
    tag("product_type", p.category),
    tag("google_product_category", "491"), // Health & Beauty > Health Care
    "</item>",
  ].join("");
}

export function merchantFeedXml(locale: Locale, items: MerchantFeedItem[], market: SeoMarketId = "SA"): string {
  const body = items.map((i) => merchantItemXml(locale, i, market)).filter(Boolean).join("\n");
  const surface = market === "SA" ? null : seoMarketSurface(market);
  const home = surface ? `${surface.origin}/${locale}` : localizedUrl(locale);
  const title = surface ? "Nabd Plus Egypt" : "Nabd Plus";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${title}</title><link>${escXml(home)}</link><description>${title} products (${locale})</description>\n${body}\n</channel></rss>`;
}

/** RFC 4180 quoting plus CSV formula-injection neutralization (SEC-5, recomposed 2026-12-10 overnight prep). */
const csvField = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const CATALOGUE_CSV_HEADER = [
  "id", "title", "description", "link", "price", "currency", "availability", "brand", "gtin", "category", "image_link",
] as const;

/**
 * One row of the public catalogue CSV extract (seo.md 10.3: the download form of this feed, for
 * directories, researchers and data citations). Same governed item set as the merchant feed; a row
 * needs the product page's own bar (title, slug, a real price). Fields the catalogue does not hold
 * stay empty — no stock image, no invented GTIN, no description copied from the title.
 */
export function catalogueItemCsv(locale: Locale, p: MerchantFeedItem, market: SeoMarketId = "SA"): string | null {
  if (!p.title || !p.slug || !(p.price > 0)) return null;
  const row = [
    p.id,
    p.title,
    p.description || "",
    market === "SA" ? localizedUrl(locale, `/p/${encodeURIComponent(p.slug)}`) : `${seoMarketSurface(market)!.origin}/${locale}/p/${encodeURIComponent(p.slug)}`,
    p.price.toFixed(2),
    p.currency || (market === "SA" ? SA_MARKET_DEFAULTS.currency.code : seoMarketSurface(market)!.currency),
    p.available ? "in_stock" : "out_of_stock",
    p.brand || "",
    p.gtin || "",
    p.category || "",
    cdnImage(p.image) || "",
  ];
  return row.map((v) => csvField(String(v))).join(",");
}

export function catalogueCsv(locale: Locale, items: MerchantFeedItem[], market: SeoMarketId = "SA"): string {
  const body = items.map((i) => catalogueItemCsv(locale, i, market)).filter(Boolean).join("\r\n");
  return body ? `${CATALOGUE_CSV_HEADER.join(",")}\r\n${body}\r\n` : `${CATALOGUE_CSV_HEADER.join(",")}\r\n`;
}
