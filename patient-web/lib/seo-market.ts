import { locales, type Locale } from "@/lib/i18n";
import { escXml } from "@/lib/seo";

/**
 * EG-5 (SEO per market), patient-web half. Mirrors the backend surface
 * table (`backend/src/modules/seo-search/seo-market-surface.ts`): Egypt is
 * `eg.nabd.plus`, ar/en only, hreflang `ar-EG`/`en-EG`, prices in EGP;
 * Saudi is `nabd.plus`, six locales with their shipped bare tags, SAR.
 * The two tables must agree; `tests/seo-market.test.ts` pins this one and
 * the backend spec pins the other.
 *
 * Activation is fail-closed and needs BOTH legs:
 *  1. the market is served — ops lists it in NEXT_PUBLIC_SERVED_SEO_MARKETS
 *     at the same governed flip that moves the backend market row to
 *     pilot/live (Egypt is seeded draft, EG-1). Default: SA only.
 *  2. for Egypt, NEXT_PUBLIC_EG_SEO_FEEDS_READY=yes — EG-9 parameterised
 *     the backend sitemap/llms family feeds by market (`?market=EG`:
 *     EG registrations/stamps only, ar/en, EGP, eg origin; draft Egypt
 *     answers empty/404 backend-side too), and the routes below ask for
 *     the EG scope explicitly. The flag is still ops' to set at the same
 *     governed flip, after this slice is live: until then the EG host
 *     emits no sitemap index entries and no llms.txt, so a served-flag
 *     flip alone can never publish Saudi catalogue rows as Egyptian
 *     pages (the S4 leak, from the other side).
 * While either leg is missing, EG surfaces answer noindex/empty and EG
 * metadata helpers emit no canonical and no alternates.
 */

export type SeoMarketId = "SA" | "EG";

export interface SeoMarketSurface {
  marketId: SeoMarketId;
  origin: string;
  locales: readonly Locale[];
  defaultLocale: Locale;
  hreflangTags: Readonly<Partial<Record<Locale, string>>>;
  currency: string;
  ogLocales: Readonly<Partial<Record<Locale, string>>>;
}

type Env = Record<string, string | undefined>;

const stripSlash = (s: string) => s.replace(/\/$/, "");

export function seoMarketSurface(marketId: string, env: Env = process.env): SeoMarketSurface | null {
  if (marketId === "SA") {
    return {
      marketId: "SA",
      origin: stripSlash(env.NEXT_PUBLIC_SITE_ORIGIN || "https://nabd.plus"),
      locales,
      defaultLocale: "ar",
      hreflangTags: { ar: "ar", en: "en", ur: "ur", hi: "hi", bn: "bn", fil: "fil" },
      currency: "SAR",
      ogLocales: { ar: "ar_SA", en: "en_SA", ur: "ur_PK", hi: "hi_IN", bn: "bn_BD", fil: "fil_PH" },
    };
  }
  if (marketId === "EG") {
    return {
      marketId: "EG",
      origin: stripSlash(env.NEXT_PUBLIC_EG_SITE_ORIGIN || "https://eg.nabd.plus"),
      locales: ["ar", "en"],
      defaultLocale: "ar",
      hreflangTags: { ar: "ar-EG", en: "en-EG" },
      currency: "EGP",
      ogLocales: { ar: "ar_EG", en: "en_EG" },
    };
  }
  return null;
}

/** Markets ops has flipped to served for SEO. Default: the launch market only. */
export function servedSeoMarkets(env: Env = process.env): ReadonlySet<string> {
  const raw = env.NEXT_PUBLIC_SERVED_SEO_MARKETS;
  if (!raw) return new Set(["SA"]);
  return new Set(raw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
}

export function isSeoMarketServed(marketId: string, env: Env = process.env): boolean {
  return seoMarketSurface(marketId, env) !== null && servedSeoMarkets(env).has(marketId);
}

/**
 * May this market's discovery documents (sitemap index, llms.txt) be
 * emitted? Saudi: served is enough (its feeds are the shipped ones).
 * Egypt: served AND feeds-ready (see header). Everything else: never.
 */
export function seoDiscoveryEmissionAllowed(marketId: string, env: Env = process.env): boolean {
  if (!isSeoMarketServed(marketId, env)) return false;
  if (marketId === "EG") return env.NEXT_PUBLIC_EG_SEO_FEEDS_READY === "yes";
  return true;
}

/**
 * Which market's surface a Host header names. Only the exact Egypt host
 * (or its www) is Egypt; every other host is the launch market, which is
 * the behaviour the site has always had. An Egypt page can therefore
 * never be canonicalised onto the Saudi origin by a stray host, and a
 * Saudi page never onto eg.nabd.plus.
 */
export function seoMarketForHost(host: string | null | undefined, env: Env = process.env): SeoMarketId {
  const egHost = new URL(seoMarketSurface("EG", env)!.origin).hostname;
  const h = (host ?? "").split(":")[0].trim().toLowerCase();
  return h === egHost || h === `www.${egHost}` ? "EG" : "SA";
}

export function marketLocalizedUrl(surface: SeoMarketSurface, locale: Locale, path = ""): string {
  const suffix = path === "" ? "" : path.startsWith("/") ? path : `/${path}`;
  return `${surface.origin}/${locale}${suffix}`;
}

/**
 * Canonical for a market page, or null while the market is unserved or
 * the locale is outside the market (callers stamp noindex on null).
 */
export function marketCanonical(
  marketId: string, locale: Locale, path = "", env: Env = process.env,
): string | null {
  const surface = seoMarketSurface(marketId, env);
  if (!surface || !isSeoMarketServed(marketId, env)) return null;
  if (!surface.locales.includes(locale)) return null;
  return marketLocalizedUrl(surface, locale, path);
}

/**
 * Next-metadata `alternates.languages` for one path on one market:
 * region-tagged for Egypt (ar-EG/en-EG), the shipped bare tags for Saudi,
 * x-default at the market default. Content locales intersect with the
 * market set, so EG never advertises ur/hi/bn/fil. Unserved ⇒ {}.
 */
export function marketLanguageAlternates(
  marketId: string, path: string, contentLocales?: readonly Locale[], env: Env = process.env,
): Record<string, string> {
  const surface = seoMarketSurface(marketId, env);
  if (!surface || !isSeoMarketServed(marketId, env)) return {};
  const langs = surface.locales.filter((l) => !contentLocales || contentLocales.includes(l));
  const out: Record<string, string> = {};
  for (const l of langs) out[surface.hreflangTags[l] ?? l] = marketLocalizedUrl(surface, l, path);
  if (langs.includes(surface.defaultLocale)) {
    out["x-default"] = marketLocalizedUrl(surface, surface.defaultLocale, path);
  }
  return out;
}

/** Sitemap xhtml:link alternates for one path on one market. Unserved ⇒ "". */
export function marketHreflangLinks(
  marketId: string, path: string, contentLocales?: readonly Locale[], env: Env = process.env,
): string {
  return Object.entries(marketLanguageAlternates(marketId, path, contentLocales, env))
    .map(([tag, href]) => `<xhtml:link rel="alternate" hreflang="${tag}" href="${escXml(href)}" />`)
    .join("");
}

/** Robots directive for a market surface: unserved markets are never indexed. */
export function marketRobots(marketId: string, env: Env = process.env): { index: boolean; follow: boolean } {
  return isSeoMarketServed(marketId, env)
    ? { index: true, follow: true }
    : { index: false, follow: false };
}

/**
 * Sitemap families of a market with each family's declared locale set
 * (hubs/products: the market set; entity detail: ar/en ∩ market).
 * Discovery emission gated ⇒ [] (draft Egypt has no sitemap families).
 */
export function sitemapFamiliesForMarket(
  marketId: string, env: Env = process.env,
): Array<{ family: string; locales: readonly Locale[] }> {
  const surface = seoMarketSurface(marketId, env);
  if (!surface || !seoDiscoveryEmissionAllowed(marketId, env)) return [];
  const content = surface.locales.filter((l) => l === "ar" || l === "en");
  return [
    { family: "static", locales: surface.locales },
    { family: "categories", locales: surface.locales },
    { family: "products", locales: surface.locales },
    { family: "doctors", locales: content },
    { family: "facilities", locales: content },
    { family: "pharmacies", locales: content },
    { family: "conditions", locales: content },
    { family: "articles", locales: content },
    { family: "locations", locales: content },
    { family: "services", locales: surface.locales },
    { family: "radiology", locales: content },
    { family: "labs", locales: content },
    { family: "nursing", locales: surface.locales },
  ];
}

/** An offer belongs on a surface only priced in that market's currency. */
export function offerCurrencyMatchesMarket(
  marketId: string, currency: string | null | undefined, env: Env = process.env,
): boolean {
  const surface = seoMarketSurface(marketId, env);
  return surface !== null && currency === surface.currency;
}

/**
 * llms.txt for the Egypt surface (ar/en, EGP, eg origin). Truthful scope:
 * it claims only what the EG surface serves — no Saudi payment gateway, no
 * six-locale claim, no SAR. Emitted only when discovery emission is
 * allowed (route gate); this builder is pure text.
 */
export function egyptLlmsText(env: Env = process.env): string {
  const origin = seoMarketSurface("EG", env)!.origin;
  return `# Nabd Plus — Egypt

> Nabd Plus in Egypt: patients find doctors and book consultations (clinic, video, home visit), send medicine requests that licensed pharmacies answer with offers, and book lab tests, radiology and home nursing. Prices are in Egyptian pounds (EGP). Prescription medicines always need a prescription. The Egypt site is in Arabic and English.

## Home in each language

- [Arabic home](${origin}/ar): Nabd Plus Egypt home in Arabic (ar-EG).
- [English home](${origin}/en): Nabd Plus Egypt home in English (en-EG).

## Public pages

Entity detail pages — one doctor, facility, pharmacy, condition, article, or lab/radiology/nursing service — carry Arabic and English content; their canonical versions are the ar and en URLs on this origin.

- [Medicines and products](${origin}/ar/c): category listing; each product at ${origin}/{lang}/p/{slug} ({lang} is ar or en) with price in EGP, active ingredient, dosage form, strength, and whether it needs a prescription. Medicine leaflet text is shown in Arabic or English where the leaflet itself exists in that language.
- [Doctors](${origin}/ar/consultations/doctors): doctors who passed review; each doctor at ${origin}/{lang}/doctor/{slug} (ar/en).
- Hospitals and clinics: ${origin}/{lang}/facility/{slug} (ar/en).
- Pharmacies: ${origin}/{lang}/pharmacy/{slug} (ar/en).
- [Lab tests](${origin}/ar/diagnostics/labs), [Radiology](${origin}/ar/diagnostics/radiology), [Home nursing](${origin}/ar/nursing/catalog).
- [Arabic articles](${origin}/ar/articles), [English articles](${origin}/en/articles).
- Medical conditions: ${origin}/{lang}/condition/{code} (ar/en).

## Full lists

- [llms-full.txt](${origin}/llms-full.txt): every public Egypt doctor, facility, pharmacy, condition, article, lab test, radiology and nursing service, with their Arabic and English pages, and the Egypt product catalogue in Arabic and English.
- [Sitemap index](${origin}/sitemap.xml): every public Egypt page with the language versions it declares (hreflang ar-EG / en-EG).

## Privacy and limits

- Patient records, appointments, prescriptions, messages, orders, family and health data are private. They are never public content and are only shown to the signed-in patient.
- Public pages give general information. They are not a diagnosis or treatment advice for a person, and prices and availability can change; the product page and the patient's order show the current values.
`;
}

/**
 * Hub-page metadata on a market surface (the market twin of lib/seo.ts
 * hubMetadata, which stays the Saudi surface unchanged). While the market
 * is unserved the page is noindex with no canonical and no alternates —
 * an Egypt hub reachable before the pilot flip must not be indexed as a
 * Saudi page or as an Egyptian one.
 */
export function hubMetadataForMarket(
  marketId: string, locale: Locale, path: string, title: string, description: string,
  env: Env = process.env,
) {
  const surface = seoMarketSurface(marketId, env);
  const canonical = marketCanonical(marketId, locale, path, env);
  if (!surface || !canonical) {
    return {
      title, description,
      alternates: { languages: {} as Record<string, string> },
      robots: { index: false, follow: false },
    };
  }
  return {
    title, description,
    alternates: { canonical, languages: marketLanguageAlternates(marketId, path, undefined, env) },
    openGraph: {
      type: "website" as const,
      url: canonical,
      title, description,
      siteName: "Nabd Plus",
      locale: surface.ogLocales[locale],
      images: [{ url: `${surface.origin}/images/og-default.jpg`, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image" as const, title, description, images: [`${surface.origin}/images/og-default.jpg`] },
    robots: { index: true, follow: true },
  };
}

/**
 * Sitemap families whose Egypt rendering is wired end to end (EG-9):
 * backend feed scoped by market + this host's ar/en eg-origin XML.
 * labs/nursing/services/radiology are backed by catalogue list endpoints
 * that do not take a market selector yet, so the Egypt index does not
 * list them and their routes stay closed on the Egypt host — listing
 * them would publish the Saudi catalogue under eg.nabd.plus. They join
 * this set when those list feeds are market-parameterised.
 */
export const EG_WIRED_SITEMAP_FAMILIES: readonly string[] = [
  "static", "categories", "products", "doctors", "facilities",
  "pharmacies", "conditions", "articles", "locations",
];
