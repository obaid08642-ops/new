import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTENT_LOCALES, contentLanguageAlternates, hubMetadata } from "@/lib/seo";
import { locales } from "@/lib/i18n";

/**
 * Guard (visibility audit D, discrepancy 1): for every sitemap family, the hreflang alternate
 * locale set the sitemap claims must equal the set the page itself declares. The two surfaces
 * diverged once — entity sitemaps claimed six locales while entity pages declared ar/en — and
 * non-reciprocal alternates are ignored by engines. Each family below names the page file and
 * the declaration it must keep using; changing either side without the other fails here.
 */
const APP = path.join(process.cwd(), "app", "[locale]");
const pageSource = (rel: string) => readFileSync(path.join(APP, rel), "utf8");

const SIX = [...locales].sort();
const CONTENT = [...CONTENT_LOCALES].sort();
const withDefault = (set: string[]) => [...set, "x-default"].sort();

// What each declaration helper actually emits (the page side of the contract).
const helperSets = {
  content: Object.keys(contentLanguageAlternates("/x")).sort(),
  hub: Object.keys(hubMetadata("ar", "/x", "t", "d").alternates.languages).sort(),
};

const CATEGORY_TREES: Record<string, unknown> = Object.fromEntries(
  locales.map((l) => [`/public/categories/${l}`, {
    locale: l,
    categories: [{
      name: `cat-${l}`,
      ar_name: "cat-ar",
      count: 3,
      subs: { [`sub-${l}`]: 2 },
      sub_ar_names: { [`sub-${l}`]: "sub-ar" },
    }],
  }]),
);

const FEEDS: Record<string, unknown> = {
  "/public/sitemaps/doctors/ar": { urls: [{ slug: "dr-1" }] },
  "/public/sitemaps/facilities/ar": { urls: [{ slug: "fac-1" }] },
  "/public/sitemaps/pharmacies/ar": { urls: [{ slug: "ph-1" }] },
  "/public/sitemaps/conditions/ar": { urls: [{ slug: "cond-1" }] },
  "/public/sitemaps/articles/ar": { urls: [{ slug: "art-1", locales: ["ar", "en"] }] },
  "/public/sitemaps/doctor-cities/ar": { urls: [{ specialty: "cardiology", city: "Riyadh" }] },
  "/locations/cities": [{ code: "sa-riyadh" }],
  "/labs/services?page=1&limit=100": { data: [{ id: "l1", short_code: "CBC" }], total: 1, total_pages: 1 },
  "/radiology/services?page=1&limit=100": { data: [{ id: "r1" }], total: 1, total_pages: 1 },
  "/public/ai-catalog/services": { items: [{ id: "svc-1" }] },
  "/home-care/services": [{ id: "h1", name_en: "Wound care", slug: "wound-care" }],
  ...CATEGORY_TREES,
};

function stubBackend() {
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    const key = url.pathname.replace(/^\/api\/v1/, "") + url.search;
    return key in FEEDS ? Response.json(FEEDS[key]) : new Response("not found", { status: 404 });
  }));
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const urlsOf = (xml: string) => [...xml.matchAll(/<url><loc>([^<]+)<\/loc>(.*?)<\/url>/g)].map((m) => ({ loc: m[1], rest: m[2] }));
const alternateSet = (rest: string) => [...rest.matchAll(/hreflang="([^"]+)"/g)].map((m) => m[1]).sort();
const alternateHrefs = (rest: string) => Object.fromEntries([...rest.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]));

type Family = {
  name: string;
  /** page file(s) whose metadata declares the set */
  pages: string[];
  /** token the page source must keep using to declare it */
  declaration: string;
  /** the declared set, derived from the real helper where one exists */
  declared: string[];
  sitemap: () => Promise<string>;
  /** loc filter for the family's URLs inside a mixed sitemap */
  locIncludes?: string;
  /** paged families list one locale per file: the file's locale (alternates still claim the full declared set) */
  pagedLocale?: string;
};

const route = (file: string) => async () => {
  const { GET } = await import(`@/app/sitemaps/${file}/route`);
  return (await GET()).text();
};
const paged = (kind: string, locale: string) => async () => {
  const { GET } = await import(`@/app/sitemaps/${kind}/[locale]/[page]/route`);
  const res = await GET(new Request("https://nabd.plus/x"), { params: Promise.resolve({ locale, page: "1.xml" }) });
  return res.text();
};

const FAMILIES: Family[] = [
  { name: "doctors", pages: ["doctor/[slug]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: route("doctors.xml") },
  { name: "facilities", pages: ["facility/[slug]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: route("facilities.xml") },
  { name: "conditions", pages: ["condition/[slug]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: route("conditions.xml") },
  { name: "doctor grids (locations)", pages: ["doctors/[specialty]/[city]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: route("locations.xml") },
  { name: "radiology services", pages: ["diagnostics/radiology/[serviceId]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: route("radiology.xml") },
  { name: "pharmacies", pages: ["pharmacy/[slug]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: route("pharmacies.xml"), locIncludes: "/pharmacy/" },
  { name: "pharmacies by city", pages: ["pharmacies/[citySlug]/page.tsx"], declaration: "locales.map", declared: withDefault(SIX), sitemap: route("pharmacies.xml"), locIncludes: "/pharmacies/" },
  { name: "articles (ar+en title)", pages: ["articles/[slug]/page.tsx"], declaration: "article.titleAr", declared: withDefault(CONTENT), sitemap: route("articles.xml") },
  { name: "home-nursing/service by city (services)", pages: ["home-nursing/[citySlug]/page.tsx", "services/[serviceSlug]/[citySlug]/page.tsx"], declaration: "locales.map", declared: withDefault(SIX), sitemap: route("services.xml") },
  { name: "labs by city (paged ar)", pages: ["labs/[testSlug]/[citySlug]/page.tsx"], declaration: "contentLanguageAlternates", declared: helperSets.content, sitemap: paged("labs", "ar"), pagedLocale: "ar" },
  { name: "nursing by city/service (paged ar)", pages: ["home-nursing/[citySlug]/[serviceSlug]/page.tsx"], declaration: "locales.map", declared: withDefault(SIX), sitemap: paged("nursing", "ar"), pagedLocale: "ar" },
  { name: "categories", pages: ["c/[[...category]]/category-view.tsx"], declaration: "categoryLanguageAlternates", declared: withDefault(SIX), sitemap: route("categories.xml") },
];

describe("hreflang surface consistency: sitemap set == page-declared set, per family", () => {
  it("the declaration helpers emit the sets this guard assumes", () => {
    expect(helperSets.content).toEqual(withDefault(CONTENT));
    expect(helperSets.hub).toEqual(withDefault(SIX));
  });

  it.each(FAMILIES)("$name", async (family) => {
    for (const page of family.pages) {
      expect(pageSource(page), `${page} must keep declaring via ${family.declaration}`).toContain(family.declaration);
    }
    stubBackend();
    const urls = urlsOf(await family.sitemap()).filter((u) => !family.locIncludes || u.loc.includes(family.locIncludes));
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      expect(alternateSet(u.rest), `${family.name} ${u.loc}`).toEqual(family.declared);
      // every claimed alternate is a real URL of the same family, and the loc is one of them
      expect(Object.values(alternateHrefs(u.rest))).toContain(u.loc);
    }
    // the sitemap lists exactly the declared locales' URLs, no more (one file per locale when paged)
    const locLocales = [...new Set(urls.map((u) => u.loc.replace("https://nabd.plus/", "").split("/")[0]))].sort();
    expect(locLocales).toEqual(family.pagedLocale ? [family.pagedLocale] : family.declared.filter((l) => l !== "x-default"));
  });

  it("categories: alternates carry each locale's own category name, not one name under six locales", async () => {
    stubBackend();
    const urls = urlsOf(await route("categories.xml")());
    const main = urls.find((u) => u.loc === "https://nabd.plus/en/c/cat-en");
    expect(main).toBeTruthy();
    const hrefs = alternateHrefs(main!.rest);
    for (const l of locales) expect(hrefs[l]).toBe(`https://nabd.plus/${l}/c/cat-${l}`);
    expect(hrefs["x-default"]).toBe("https://nabd.plus/ar/c/cat-ar");
    const sub = urls.find((u) => u.loc === "https://nabd.plus/ur/c/cat-ur/sub-ur");
    expect(sub).toBeTruthy();
    expect(alternateHrefs(sub!.rest).hi).toBe("https://nabd.plus/hi/c/cat-hi/sub-hi");
  });

  it("labs paged files exist only for the declared locales", async () => {
    stubBackend();
    const { GET } = await import("@/app/sitemaps/labs/[locale]/[page]/route");
    for (const l of CONTENT_LOCALES) {
      const res = await GET(new Request("https://nabd.plus/x"), { params: Promise.resolve({ locale: l, page: "1.xml" }) });
      expect(res.status).toBe(200);
    }
    for (const l of ["ur", "hi", "bn", "fil"]) {
      const res = await GET(new Request("https://nabd.plus/x"), { params: Promise.resolve({ locale: l, page: "1.xml" }) });
      expect(res.status).toBe(404);
    }
  });

  it("static hubs: page declares six (hubMetadata), sitemap claims six", async () => {
    expect(pageSource("about/page.tsx")).toContain("hubMetadata");
    stubBackend();
    vi.doMock("@/lib/api/public-config-server", () => ({ getDisabledModules: async () => new Set() }));
    const urls = urlsOf(await route("static.xml")());
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(alternateSet(u.rest)).toEqual(withDefault(SIX));
  });

  it("products: page declares six with per-locale slugs, sitemap claims six per-locale slugs", async () => {
    expect(pageSource("p/[slug]/page.tsx")).toContain("hreflangMap");
    vi.doMock("@/lib/api/public-products-server", () => ({
      getProductSitemap: async () => ({
        urls: [{ slug: "panadol-ar", alternates: Object.fromEntries(locales.map((l) => [l, `panadol-${l}`])) }],
      }),
    }));
    const { GET } = await import("@/app/sitemaps/products/[locale]/[page]/route");
    const res = await GET(new Request("https://nabd.plus/x"), { params: Promise.resolve({ locale: "ar", page: "1.xml" }) });
    const urls = urlsOf(await res.text());
    expect(urls.length).toBe(1);
    expect(alternateSet(urls[0].rest)).toEqual(withDefault(SIX));
    const hrefs = alternateHrefs(urls[0].rest);
    for (const l of locales) expect(hrefs[l]).toBe(`https://nabd.plus/${l}/p/panadol-${l}`);
  });
});
