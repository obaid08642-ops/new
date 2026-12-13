import { NextResponse } from "next/server";
import { backendList, LLMS_LOCALES, localeLinks, siteOriginForLlms } from "@/lib/llms-full";
import { allCatalogueRows } from "@/lib/sitemap-catalogue";
import { CONTENT_LOCALES } from "@/lib/seo";
import { discoveryMarketForRequest } from "@/lib/sitemap";
import { seoMarketSurface } from "@/lib/seo-market";

// Dynamic: the feeds are cached in the Next data cache (a build without the backend must not freeze a 503).
export const dynamic = "force-dynamic";

type Slugged = { slug?: string; locales?: string[] };
type Named = { id?: string; slug?: string; short_code?: string; name_ar?: string; name_en?: string; name?: string };

const name = (x: Named) => x.name_en || x.name || x.name_ar || x.short_code || x.slug || x.id || "";

/**
 * llms-full.txt: every public entity with its page in the languages the page declares — entity
 * detail content exists in Arabic and English, articles in the languages their titles exist in —
 * from the same backend feeds as the sitemaps (only public, reviewed entities). Products are
 * listed per language in /llms-full/{lang}.txt because their slug is translated per language and
 * product pages declare all six.
 */
export async function GET(req?: Request) {
  const market = discoveryMarketForRequest(req);
  if (typeof market !== "string") return market;
  const eg = market === "EG";
  const origin = eg ? seoMarketSurface("EG")!.origin : siteOriginForLlms();
  try {
    // EG-9: Egypt reads its own scoped feeds; labs/radiology/nursing list
    // feeds have no market selector yet, so Egypt's document omits those
    // sections instead of listing Saudi services as Egyptian.
    const [doctors, facilities, pharmacies, conditions, articles, labs, radiology, nursing, specialties] = await Promise.all([
      backendList<Slugged>("/public/sitemaps/doctors/ar", 21600, market),
      backendList<Slugged>("/public/sitemaps/facilities/ar", 21600, market),
      backendList<Slugged>("/public/sitemaps/pharmacies/ar", 21600, market),
      backendList<Slugged>("/public/sitemaps/conditions/ar", 21600, market),
      backendList<Slugged>("/public/sitemaps/articles/ar", 3600, market),
      eg ? Promise.resolve([] as Named[]) : allCatalogueRows<Named>("/labs/services"),
      eg ? Promise.resolve([] as Named[]) : allCatalogueRows<Named>("/radiology/services"),
      eg ? Promise.resolve([] as Named[]) : backendList<Named>("/home-care/services"),
      // Specialties: the same public feed the specialties hub reads; Egypt omits it until the feed
      // is market-scoped, rather than listing the Saudi taxonomy as Egyptian.
      eg ? Promise.resolve([] as Named[]) : backendList<Named & { slug?: string }>("/care/specialties"),
    ]);
    const section = (title: string, lines: string[]) => (lines.length ? [`## ${title}`, "", ...lines, ""] : []);
    const bySlug = (rows: Slugged[], prefix: string) => rows.filter((r) => r.slug).map((r) => localeLinks(String(r.slug), `${prefix}/${encodeURIComponent(String(r.slug))}`, CONTENT_LOCALES, origin));
    const byArticle = (rows: Slugged[]) => rows.filter((r) => r.slug).map((r) => {
      const langs = CONTENT_LOCALES.filter((l) => r.locales?.includes(l));
      return localeLinks(String(r.slug), `/articles/${encodeURIComponent(String(r.slug))}`, langs.length ? langs : ["ar"], origin);
    });
    const body = [
      eg ? "# Nabd Plus Egypt: full list of public pages" : "# Nabd Plus: full list of public pages",
      "",
      eg
        ? "> Every public Egypt entity below, with its Arabic (ar-EG) and English (en-EG) pages; articles in the languages their titles exist in; products in Arabic and English in the per-language files. Only reviewed, published Egypt entities are listed. Prices are in Egyptian pounds (EGP) and can change."
        : "> Every public entity below, with its page in the languages that page declares: entity detail content exists in Arabic (ar) and English (en); articles in the languages their titles exist in; products in all six site languages (ar, en, ur, hi, bn, fil) in the per-language files. Only reviewed, published entities are listed. Prices and availability are on each page and can change.",
      "",
      "## Products (one file per language: the product slug is translated)",
      "",
      ...(eg ? (["ar", "en"] as const) : LLMS_LOCALES).map((l) => `- [Products in ${l}](${origin}/llms-full/${l}.txt)`),
      "",
      // Each specialty's doctors list declares all six locales (hub), so its links claim all six.
      ...section("Medical specialties (doctors by specialty)", specialties.filter((s) => s.slug).map((s) => localeLinks(name(s), `/consultations/doctors?specialty=${encodeURIComponent(String(s.slug))}`, LLMS_LOCALES, origin))),
      ...section("Doctors", bySlug(doctors, "/doctor")),
      ...section("Hospitals and clinics", bySlug(facilities, "/facility")),
      ...section("Pharmacies", bySlug(pharmacies, "/pharmacy")),
      ...section("Medical conditions", bySlug(conditions, "/condition")),
      ...section("Health articles", byArticle(articles)),
      ...section("Radiology services", radiology.filter((r) => r.id).map((r) => localeLinks(name(r), `/diagnostics/radiology/${encodeURIComponent(String(r.id))}`, CONTENT_LOCALES, origin))),
      ...section("Home nursing services", nursing.filter((r) => r.id).map((r) => localeLinks(name(r), `/home-care/services/${encodeURIComponent(String(r.id))}`, CONTENT_LOCALES, origin))),
      ...section("Lab tests (each test has a page per city: /{lang}/labs/{test}/{city})", labs.map((r) => r.slug || r.short_code || r.id).filter(Boolean).map((t) => `- ${t}`)),
    ].join("\n");
    return new NextResponse(body, { headers: { "Cache-Control": "public, max-age=21600, stale-while-revalidate=86400", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
  } catch {
    // The route errors so the last good copy keeps being served; a first-ever miss says so.
    return new NextResponse("# llms-full.txt temporarily unavailable\n", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "300" } });
  }
}
