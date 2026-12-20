import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Owner 2026-10-12 (SEO/GEO/AEO), corrected 2026-12-10 (visibility audit D): every public type is
 * in a sitemap and in llms-full.txt, claiming exactly the language set its page declares — hub,
 * category and product pages all six; entity detail pages Arabic/English (their record content
 * exists only in those languages, audit6 W-46), articles the languages their titles exist in.
 * Claiming six in a sitemap while the page declares two made the alternates non-reciprocal.
 * Nothing is invented when the backend is down.
 */
const LOCALES = ["ar", "en", "ur", "hi", "bn", "fil"];
const CONTENT = ["ar", "en"];

const FEEDS: Record<string, unknown> = {
  "/public/sitemaps/doctors/ar": { urls: [{ slug: "dr-sara-1", lastmod: "2026-10-01" }] },
  "/public/sitemaps/facilities/ar": { urls: [{ slug: "kfsh" }] },
  "/public/sitemaps/pharmacies/ar": { urls: [{ slug: "al-dawaa-1" }] },
  "/public/sitemaps/conditions/ar": { urls: [{ slug: "headache" }] },
  "/public/sitemaps/articles/ar": { urls: [{ slug: "vitamin-d-a1", locales: ["ar", "en"] }, { slug: "arabic-only-a2", locales: ["ar"] }] },
  "/public/sitemaps/doctor-cities/ar": { urls: [{ specialty: "cardiology", city: "Riyadh" }] },
  "/locations/cities": [{ code: "sa-riyadh" }, { code: "sa-jeddah" }],
  "/labs/services?page=1&limit=100": { data: [{ id: "l1", short_code: "CBC", name_en: "Complete blood count", updatedAt: "2026-10-01T00:00:00.000Z" }], total: 1, total_pages: 1 },
  "/radiology/services?page=1&limit=100": { data: [{ id: "r1", short_code: "MRI Brain", name_en: "MRI brain" }], total: 1, total_pages: 1 },
  "/public/ai-catalog/services": { items: [{ id: "svc-1" }] },
  "/home-care/services": [{ id: "h1", name_en: "Wound care" }],
  "/care/specialties": { data: [{ slug: "cardiology", name_en: "Cardiology", name_ar: "قلب", count: 7 }] },
};

function stubBackend(up = true) {
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    const key = url.pathname.replace(/^\/api\/v1/, "") + url.search;
    if (!up) return new Response("down", { status: 503 });
    if (key.startsWith("/public/products/search")) {
      const locale = url.searchParams.get("locale");
      return Response.json({ items: [{ slug: `panadol-${locale}`, name: `Panadol ${locale}`, price: 12, is_rx: false }] });
    }
    return key in FEEDS ? Response.json(FEEDS[key]) : new Response("not found", { status: 404 });
  }));
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const urlsOf = (xml: string) => [...xml.matchAll(/<url><loc>([^<]+)<\/loc>(.*?)<\/url>/g)].map((m) => ({ loc: m[1], rest: m[2] }));
const alternateSet = (rest: string) => [...rest.matchAll(/hreflang="([^"]+)"/g)].map((m) => m[1]).sort();

// Entity detail families: the page declares ar/en + x-default, so the sitemap claims ar/en only.
const CONTENT_SITEMAPS: Array<[string, RegExp]> = [
  ["doctors.xml", /\/doctor\/dr-sara-1$/],
  ["facilities.xml", /\/facility\/kfsh$/],
  ["conditions.xml", /\/condition\/headache$/],
  ["locations.xml", /\/doctors\/cardiology\/Riyadh$/],
  ["radiology.xml", /\/diagnostics\/radiology\/r1$/],
];

describe("entity sitemaps: the ar/en set the detail pages declare", () => {
  it.each(CONTENT_SITEMAPS)("%s lists ar/en only, alternates ar/en + x-default", async (file, sample) => {
    stubBackend();
    const { GET } = await import(`@/app/sitemaps/${file}/route`);
    const xml = await (await GET()).text();
    const urls = urlsOf(xml);
    expect(urls.length).toBeGreaterThan(0);
    for (const l of CONTENT) expect(urls.some((u) => u.loc.startsWith(`https://nabd.plus/${l}/`) && sample.test(u.loc))).toBe(true);
    for (const l of LOCALES.slice(2)) expect(urls.some((u) => u.loc.startsWith(`https://nabd.plus/${l}/`))).toBe(false);
    for (const u of urls) expect(alternateSet(u.rest)).toEqual(["ar", "en", "x-default"]);
    expect(xml).not.toMatch(/undefined|\/s\//);
  });

  it("pharmacies.xml: pharmacy detail ar/en, pharmacies-by-city all six (each page's own set)", async () => {
    stubBackend();
    const { GET } = await import("@/app/sitemaps/pharmacies.xml/route");
    const urls = urlsOf(await (await GET()).text());
    const detail = urls.filter((u) => u.loc.includes("/pharmacy/al-dawaa-1"));
    expect(detail.map((u) => u.loc).sort()).toEqual(["https://nabd.plus/ar/pharmacy/al-dawaa-1", "https://nabd.plus/en/pharmacy/al-dawaa-1"]);
    for (const u of detail) expect(alternateSet(u.rest)).toEqual(["ar", "en", "x-default"]);
    const city = urls.filter((u) => u.loc.includes("/pharmacies/riyadh"));
    expect(city.length).toBe(6);
    for (const u of city) expect(alternateSet(u.rest)).toEqual([...LOCALES, "x-default"].sort());
  });

  it("articles.xml: each article claims the languages its titles exist in", async () => {
    stubBackend();
    const { GET } = await import("@/app/sitemaps/articles.xml/route");
    const urls = urlsOf(await (await GET()).text());
    const both = urls.filter((u) => u.loc.includes("/articles/vitamin-d-a1"));
    expect(both.map((u) => u.loc).sort()).toEqual(["https://nabd.plus/ar/articles/vitamin-d-a1", "https://nabd.plus/en/articles/vitamin-d-a1"]);
    for (const u of both) expect(alternateSet(u.rest)).toEqual(["ar", "en", "x-default"]);
    const arOnly = urls.filter((u) => u.loc.includes("/articles/arabic-only-a2"));
    expect(arOnly.map((u) => u.loc)).toEqual(["https://nabd.plus/ar/articles/arabic-only-a2"]);
    expect(alternateSet(arOnly[0].rest)).toEqual(["ar", "x-default"]);
    expect(arOnly[0].rest).toContain('hreflang="x-default" href="https://nabd.plus/ar/articles/arabic-only-a2"');
  });

  it("services.xml: home-nursing and service-by-city hubs declare all six", async () => {
    stubBackend();
    const { GET } = await import("@/app/sitemaps/services.xml/route");
    const urls = urlsOf(await (await GET()).text());
    for (const l of LOCALES) expect(urls.some((u) => u.loc === `https://nabd.plus/${l}/home-nursing/riyadh`)).toBe(true);
    for (const u of urls) expect(alternateSet(u.rest)).toEqual([...LOCALES, "x-default"].sort());
  });

  it.each([...CONTENT_SITEMAPS, ["pharmacies.xml", /x/], ["articles.xml", /x/], ["services.xml", /x/]] as Array<[string, RegExp]>)(
    "%s answers 503 + Retry-After when the backend is down (never an invented or empty list)", async (file) => {
      stubBackend(false);
      const mod = await import(`@/app/sitemaps/${file}/route`);
      const res: Response = await mod.GET();
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBeTruthy();
      expect(await res.text()).not.toContain("<url>");
      // dynamic: a build without the backend neither fails nor freezes an empty file
      expect(mod.dynamic).toBe("force-dynamic");
    });

  it("the doctors sitemap lists each doctor once per declared language, no any-city duplicates", async () => {
    stubBackend();
    const { GET } = await import("@/app/sitemaps/doctors.xml/route");
    const xml = await (await GET()).text();
    expect(urlsOf(xml).length).toBe(2);
  });

  it("the sitemap index lists the article sitemap and only ar/en lab files", async () => {
    stubBackend();
    vi.doMock("@/lib/api/public-config-server", () => ({ getDisabledModules: async () => new Set() }));
    const { GET } = await import("@/app/sitemap.xml/route");
    const xml = await (await GET()).text();
    expect(xml).toContain("/sitemaps/articles.xml");
    expect(xml).toContain("/sitemaps/labs/ar/1.xml");
    expect(xml).toContain("/sitemaps/labs/en/1.xml");
    expect(xml).not.toContain("/sitemaps/labs/ur/");
    expect(xml).toContain("/sitemaps/nursing/ur/1.xml");
  });
});

describe("llms-full: entities in ar/en, products in six languages", () => {
  it("lists each entity with its Arabic and English page only", async () => {
    stubBackend();
    const { GET } = await import("@/app/llms-full.txt/route");
    const text = await (await GET()).text();
    for (const path of ["/doctor/dr-sara-1", "/facility/kfsh", "/pharmacy/al-dawaa-1", "/condition/headache", "/articles/vitamin-d-a1", "/diagnostics/radiology/r1", "/home-care/services/h1"]) {
      for (const l of CONTENT) expect(text).toContain(`https://nabd.plus/${l}${path}`);
      for (const l of LOCALES.slice(2)) expect(text).not.toContain(`https://nabd.plus/${l}${path}`);
    }
    // the Arabic-only article is listed in Arabic only
    expect(text).toContain("https://nabd.plus/ar/articles/arabic-only-a2");
    expect(text).not.toContain("https://nabd.plus/en/articles/arabic-only-a2");
    expect(text).toContain("CBC");
    // specialties are a citable section: the hub declares all six locales, so its links claim all six
    expect(text).toContain("## Medical specialties (doctors by specialty)");
    for (const l of LOCALES) expect(text).toContain(`https://nabd.plus/${l}/consultations/doctors?specialty=cardiology`);
    for (const l of LOCALES) expect(text).toContain(`https://nabd.plus/llms-full/${l}.txt`);
    expect(text).not.toContain("www.nabd.plus");
  });

  it.each(LOCALES)("products in %s link to the page in that language", async (l) => {
    stubBackend();
    const { GET } = await import("@/app/llms-full/[file]/route");
    const res = await GET(new Request(`https://nabd.plus/llms-full/${l}.txt`), { params: Promise.resolve({ file: `${l}.txt` }) });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain(`Panadol ${l}`);
    expect(text).toContain(`https://nabd.plus/${l}/p/panadol-${l}`);
  });

  it("an unknown language file is 404, a backend outage is 503 (never an invented list)", async () => {
    stubBackend(false);
    const { GET } = await import("@/app/llms-full/[file]/route");
    expect((await GET(new Request("https://nabd.plus/llms-full/fr.txt"), { params: Promise.resolve({ file: "fr.txt" }) })).status).toBe(404);
    expect((await GET(new Request("https://nabd.plus/llms-full/ar.txt"), { params: Promise.resolve({ file: "ar.txt" }) })).status).toBe(503);
    const full = await import("@/app/llms-full.txt/route");
    expect((await full.GET()).status).toBe(503);
  });
});

describe("llms.txt names every public type and the ar/en entity rule", () => {
  it("has the six homes and a pattern for every type", async () => {
    const { GET } = await import("@/app/llms.txt/route");
    const text = await GET().text();
    for (const l of LOCALES) expect(text).toContain(`](/${l})`);
    for (const p of ["/{lang}/p/{slug}", "/{lang}/doctor/{slug}", "/{lang}/facility/{slug}", "/{lang}/pharmacy/{slug}", "/{lang}/labs/{test}/{city}", "/{lang}/diagnostics/radiology/{id}", "/{lang}/home-nursing/{city}", "/{lang}/home-nursing/{city}/{service}", "/{lang}/articles/{slug}", "/{lang}/condition/{code}"]) {
      expect(text).toContain(p);
    }
    // the claims match the declared sets: no "every page in all six" over-claim
    expect(text).toContain("Arabic and English content");
    expect(text).not.toContain("six language versions");
    expect(text).toContain("Moyasar");
    expect(text).not.toMatch(/tabby|tamara|x402|usdc|wallet/i);
  });
});
