import { afterEach, describe, expect, it, vi } from "vitest";
import { localizedSitemap, localizedUrlCount, MAX_SITEMAP_URLS, urlsetResponse } from "@/lib/sitemap";
import { CONTENT_LOCALES } from "@/lib/seo";

/**
 * S4 (visibility scale gates) as reconciled with S1 (hreflang surface
 * consistency): fixed sitemap families page instead of 503-ing once they
 * outgrow the 50,000-URL protocol cap, and the silent caps are gone
 * (radiology limit=100, labs 3,000 feed cap, categories slice-truncate,
 * services city-shrink). The cap counts real URLs — one per declared
 * locale — so an ar/en entity family fits 25,000 entries in the legacy
 * file while a six-locale family fits 8,333, and paged files exist only
 * for the locales the family's entries declare.
 */

const LOCALES = ["ar", "en", "ur", "hi", "bn", "fil"];
const CITIES = Array.from({ length: 10 }, (_, i) => ({ code: `sa-city${i}`, name_en: `City ${i}` }));

function backend(opts: {
  doctors?: number;
  radiology?: number;
  labTests?: number;
  services?: number;
  pharmacies?: number;
  articles?: Array<{ slug: string; locales?: string[] }>;
}) {
  const doctors = Array.from({ length: opts.doctors ?? 0 }, (_, i) => ({ slug: `dr-${i}` }));
  const radiology = Array.from({ length: opts.radiology ?? 0 }, (_, i) => ({ id: `rad-${i}` }));
  const labs = Array.from({ length: opts.labTests ?? 0 }, (_, i) => ({ id: `lab${i}`, short_code: `T${i}` }));
  const services = Array.from({ length: opts.services ?? 0 }, (_, i) => ({ id: `svc-${i}` }));
  const pharmacies = Array.from({ length: opts.pharmacies ?? 0 }, (_, i) => ({ slug: `ph-${i}` }));
  const paged = (rows: unknown[], url: URL) => {
    const page = Number(url.searchParams.get("page") || 1);
    const limit = Number(url.searchParams.get("limit") || 100);
    return Response.json({
      data: rows.slice((page - 1) * limit, page * limit),
      total: rows.length, page, limit, total_pages: Math.max(1, Math.ceil(rows.length / limit)),
    });
  };
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    const key = url.pathname.replace(/^\/api\/v1/, "");
    if (key === "/public/sitemaps/doctors/ar") return Response.json({ urls: doctors });
    if (key === "/public/sitemaps/pharmacies/ar") return Response.json({ urls: pharmacies });
    if (key === "/public/sitemaps/articles/ar") return Response.json({ urls: opts.articles ?? [] });
    if (key === "/radiology/services") return paged(radiology, url);
    if (key === "/labs/services") return paged(labs, url);
    if (key === "/public/ai-catalog/services") return Response.json(services);
    if (key === "/locations/cities") return Response.json(CITIES);
    if (key === "/public/sitemaps/products-count") return Response.json({ pages: 0 });
    if (key.startsWith("/public/sitemaps/products")) return Response.json({ pages: 0, urls: [] });
    if (key === "/home-care/services") return Response.json([]);
    return new Response("not found", { status: 404 });
  }));
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); vi.doUnmock("@/lib/api/public-config-server"); });

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

async function pagedFamily(family: string, locale: string, page: string) {
  const { GET } = await import("@/app/sitemaps/[family]/[locale]/[page]/route");
  return GET(new Request("https://nabd.plus"), {
    params: Promise.resolve({ family, locale, page }),
  });
}

describe("fixed sitemap families at scale (S4, S1-reconciled)", { timeout: 90_000 }, () => {
  it("the cap counts declared-locale URLs and urlsetResponse throws instead of truncating", () => {
    const six = Array.from({ length: 8_334 }, (_, i) => ({ path: `/hub/${i}` }));
    const arEn = Array.from({ length: 8_334 }, (_, i) => ({ path: `/doctor/dr-${i}`, locales: CONTENT_LOCALES }));
    expect(localizedUrlCount(six)).toBe(8_334 * LOCALES.length);
    expect(localizedUrlCount(arEn)).toBe(8_334 * CONTENT_LOCALES.length);
    // 8,334 six-locale entries overflow 50,000 URLs; the same count of ar/en entries fits.
    expect(() => localizedSitemap(six)).toThrow(/sitemap_overflow/);
    expect(localizedSitemap(arEn).status).toBe(200);
    // An ar/en family overflows at 25,001 entries (50,002 URLs).
    const arEnOver = Array.from({ length: 25_001 }, (_, i) => ({ path: `/doctor/dr-${i}`, locales: CONTENT_LOCALES }));
    expect(() => localizedSitemap(arEnOver)).toThrow(/sitemap_overflow:50002>50000/);
    expect(() => urlsetResponse(Array.from({ length: MAX_SITEMAP_URLS + 1 }, () => "<url/>")))
      .toThrow(/sitemap_overflow/);
    expect(urlsetResponse(["<url/>"]).status).toBe(200);
  });

  it("radiology reads the whole catalogue, not the first 100, claiming ar/en only", async () => {
    backend({ radiology: 250 });
    const { GET } = await import("@/app/sitemaps/radiology.xml/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("/ar/diagnostics/radiology/rad-249<");
    expect(locs(xml)).toHaveLength(250 * CONTENT_LOCALES.length);
    expect(xml).not.toContain('hreflang="ur"');
    expect(locs(xml).some((l) => l.includes("/ur/"))).toBe(false);
  });

  it("services list every service in every city (no city-shrink), six locales", async () => {
    backend({ services: 3 });
    const { GET } = await import("@/app/sitemaps/services.xml/route");
    const xml = await (await GET()).text();
    // 10 home-nursing cities + 3 services × 10 cities, × 6 locales.
    expect(locs(xml)).toHaveLength((10 + 30) * LOCALES.length);
    expect(xml).toContain("/ar/services/svc-2/city9<");
  });

  it("labs feed reads past the old 3,000-test cap, entries declaring ar/en", async () => {
    backend({ labTests: 3_100 });
    const { labSitemapEntries } = await import("@/lib/sitemap-catalogue");
    const entries = await labSitemapEntries();
    expect(entries).toHaveLength(3_100 * CITIES.length);
    expect(entries.some((e) => e.path === "/labs/T3099/city0")).toBe(true);
    expect(entries.every((e) => e.locales?.join(",") === CONTENT_LOCALES.join(","))).toBe(true);
  });

  it("an ar/en family past the URL cap pages per declared locale and the index lists only those files", async () => {
    backend({ doctors: 25_001 });
    const legacy = await (await import("@/app/sitemaps/doctors.xml/route")).GET();
    expect(legacy.status).toBe(503); // W-29: honest failure, no truncation

    const page1 = await pagedFamily("doctors", "ar", "1.xml");
    expect(page1.status).toBe(200);
    const xml = await page1.text();
    expect(locs(xml)).toHaveLength(25_000);
    expect(xml).toContain("/ar/doctor/dr-24999<");
    expect(xml).not.toContain('hreflang="ur"');
    const page2 = await pagedFamily("doctors", "ar", "2.xml");
    expect(page2.status).toBe(200);
    expect(locs(await page2.text())).toEqual(["https://nabd.plus/ar/doctor/dr-25000"]);
    // A locale the family does not declare has no file (labs precedent).
    expect((await pagedFamily("doctors", "ur", "1.xml")).status).toBe(404);
    expect((await pagedFamily("nope", "ar", "1.xml")).status).toBe(404);

    vi.doMock("@/lib/api/public-config-server", () => ({ getDisabledModules: async () => new Set() }));
    const index = await (await import("@/app/sitemap.xml/route")).GET();
    const indexXml = await index.text();
    for (const l of CONTENT_LOCALES) {
      expect(indexXml).toContain(`/sitemaps/doctors/${l}/1.xml`);
      expect(indexXml).toContain(`/sitemaps/doctors/${l}/2.xml`);
    }
    for (const l of LOCALES.slice(2)) expect(indexXml).not.toContain(`/sitemaps/doctors/${l}/`);
    expect(indexXml).not.toContain("/sitemaps/doctors.xml");
    // Families under the cap (or with a failing feed) keep their legacy file.
    expect(indexXml).toContain("/sitemaps/facilities.xml");
  });

  it("an ar/en family past the old 8,333-entity threshold but under the URL cap keeps the legacy file", async () => {
    backend({ doctors: 8_334 });
    vi.doMock("@/lib/api/public-config-server", () => ({ getDisabledModules: async () => new Set() }));
    const indexXml = await (await (await import("@/app/sitemap.xml/route")).GET()).text();
    expect(indexXml).toContain("/sitemaps/doctors.xml");
    expect(indexXml).not.toContain("/sitemaps/doctors/ar/");
    const xml = await (await (await import("@/app/sitemaps/doctors.xml/route")).GET()).text();
    expect(locs(xml)).toHaveLength(8_334 * CONTENT_LOCALES.length);
    expect(xml).toContain("/ar/doctor/dr-0<");
  });

  it("pharmacies paged files hold only the entries declaring that locale (detail ar/en, by-city six)", async () => {
    backend({ pharmacies: 2 });
    const legacyXml = await (await (await import("@/app/sitemaps/pharmacies.xml/route")).GET()).text();
    expect(locs(legacyXml)).toHaveLength(2 * CONTENT_LOCALES.length + CITIES.length * LOCALES.length);

    const arXml = await (await pagedFamily("pharmacies", "ar", "1.xml")).text();
    expect(locs(arXml)).toHaveLength(2 + CITIES.length);
    const urRes = await pagedFamily("pharmacies", "ur", "1.xml");
    expect(urRes.status).toBe(200);
    const urXml = await urRes.text();
    // Only the by-city hubs declare ur; no pharmacy detail URL is claimed in ur.
    expect(locs(urXml)).toHaveLength(CITIES.length);
    expect(locs(urXml).every((l) => l.includes("/ur/pharmacies/"))).toBe(true);
    expect(urXml).not.toContain("/pharmacy/ph-");
  });

  it("articles claim their title languages in the legacy and paged shapes alike", async () => {
    backend({
      articles: [
        { slug: "both-a1", locales: ["ar", "en"] },
        { slug: "arabic-a2", locales: ["ar"] },
        { slug: "legacy-a3" },
      ],
    });
    const legacyXml = await (await (await import("@/app/sitemaps/articles.xml/route")).GET()).text();
    expect(locs(legacyXml).sort()).toEqual([
      "https://nabd.plus/ar/articles/arabic-a2",
      "https://nabd.plus/ar/articles/both-a1",
      "https://nabd.plus/ar/articles/legacy-a3",
      "https://nabd.plus/en/articles/both-a1",
    ]);
    const enXml = await (await pagedFamily("articles", "en", "1.xml")).text();
    expect(locs(enXml)).toEqual(["https://nabd.plus/en/articles/both-a1"]);
    const arXml = await (await pagedFamily("articles", "ar", "1.xml")).text();
    expect(locs(arXml)).toHaveLength(3);
    expect((await pagedFamily("articles", "ur", "1.xml")).status).toBe(404);
  });
});
