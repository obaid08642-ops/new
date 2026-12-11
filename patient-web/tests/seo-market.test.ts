import { describe, expect, it } from "vitest";
import {
  egyptLlmsText, hubMetadataForMarket, isSeoMarketServed, marketCanonical,
  marketHreflangLinks, marketLanguageAlternates, marketRobots,
  offerCurrencyMatchesMarket, seoDiscoveryEmissionAllowed, seoMarketForHost,
  seoMarketSurface, sitemapFamiliesForMarket,
} from "@/lib/seo-market";

/**
 * EG-5 guard (patient-web): Egypt ar/en only on eg.nabd.plus, EGP, and
 * fail-closed while unserved (default env: SA only). Saudi unchanged.
 */
const EG_LIVE = { NEXT_PUBLIC_SERVED_SEO_MARKETS: "SA,EG", NEXT_PUBLIC_EG_SEO_FEEDS_READY: "yes" };
const EG_SERVED_ONLY = { NEXT_PUBLIC_SERVED_SEO_MARKETS: "SA,EG" };

describe("seo market surface (EG-5)", () => {
  it("surfaces: EG eg.nabd.plus ar/en EGP ar-EG/en-EG; SA six locales SAR", () => {
    const eg = seoMarketSurface("EG", {})!;
    expect(eg.origin).toBe("https://eg.nabd.plus");
    expect(eg.locales).toEqual(["ar", "en"]);
    expect(eg.currency).toBe("EGP");
    expect(eg.hreflangTags).toEqual({ ar: "ar-EG", en: "en-EG" });
    const sa = seoMarketSurface("SA", {})!;
    expect(sa.locales).toEqual(["ar", "en", "ur", "hi", "bn", "fil"]);
    expect(sa.currency).toBe("SAR");
    expect(seoMarketSurface("BH", {})).toBeNull();
  });

  it("negative control: default env serves SA only — EG emits nothing indexable", () => {
    expect(isSeoMarketServed("SA", {})).toBe(true);
    expect(isSeoMarketServed("EG", {})).toBe(false);
    expect(marketCanonical("EG", "ar", "/p/x", {})).toBeNull();
    expect(marketLanguageAlternates("EG", "/p/x", undefined, {})).toEqual({});
    expect(marketHreflangLinks("EG", "/p/x", undefined, {})).toBe("");
    expect(marketRobots("EG", {})).toEqual({ index: false, follow: false });
    expect(sitemapFamiliesForMarket("EG", {})).toEqual([]);
    expect(seoDiscoveryEmissionAllowed("EG", {})).toBe(false);
    const meta = hubMetadataForMarket("EG", "ar", "/c", "t", "d", {});
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect("canonical" in meta.alternates).toBe(false);
  });

  it("served flag alone does not open EG discovery (feeds leg required)", () => {
    expect(isSeoMarketServed("EG", EG_SERVED_ONLY)).toBe(true);
    expect(seoDiscoveryEmissionAllowed("EG", EG_SERVED_ONLY)).toBe(false);
    expect(sitemapFamiliesForMarket("EG", EG_SERVED_ONLY)).toEqual([]);
    expect(seoDiscoveryEmissionAllowed("EG", EG_LIVE)).toBe(true);
    expect(seoDiscoveryEmissionAllowed("SA", {})).toBe(true);
  });

  it("EG live: canonicals/alternates ar-EG/en-EG on eg origin, never ur/hi/bn/fil", () => {
    expect(marketCanonical("EG", "ar", "/p/x", EG_LIVE)).toBe("https://eg.nabd.plus/ar/p/x");
    expect(marketCanonical("EG", "ur", "/p/x", EG_LIVE)).toBeNull();
    expect(marketLanguageAlternates("EG", "/doctor/x", ["ar", "en"], EG_LIVE)).toEqual({
      "ar-EG": "https://eg.nabd.plus/ar/doctor/x",
      "en-EG": "https://eg.nabd.plus/en/doctor/x",
      "x-default": "https://eg.nabd.plus/ar/doctor/x",
    });
    const hub = marketHreflangLinks("EG", "/c", undefined, EG_LIVE);
    expect(hub).toContain('hreflang="ar-EG"');
    for (const tag of ["ur", "hi", "bn", "fil"]) expect(hub).not.toContain(`hreflang="${tag}"`);
    expect(hub).not.toContain("https://nabd.plus/");
    const families = sitemapFamiliesForMarket("EG", EG_LIVE);
    expect(families.length).toBeGreaterThan(0);
    for (const f of families) expect(f.locales).toEqual(["ar", "en"]);
  });

  it("SA unchanged: six-locale hub alternates on nabd.plus, ar/en entity set", () => {
    const hub = marketLanguageAlternates("SA", "/c", undefined, {});
    expect(Object.keys(hub)).toEqual(["ar", "en", "ur", "hi", "bn", "fil", "x-default"]);
    expect(hub.ur).toBe("https://nabd.plus/ur/c");
    expect(Object.keys(marketLanguageAlternates("SA", "/doctor/x", ["ar", "en"], {})))
      .toEqual(["ar", "en", "x-default"]);
    expect(marketRobots("SA", {})).toEqual({ index: true, follow: true });
  });

  it("host resolution: only the Egypt host is Egypt", () => {
    expect(seoMarketForHost("eg.nabd.plus", {})).toBe("EG");
    expect(seoMarketForHost("www.eg.nabd.plus:443", {})).toBe("EG");
    expect(seoMarketForHost("nabd.plus", {})).toBe("SA");
    expect(seoMarketForHost("api.nabd.plus", {})).toBe("SA");
    expect(seoMarketForHost(null, {})).toBe("SA");
    expect(seoMarketForHost("eg.nabd.plus.evil.example", {})).toBe("SA");
  });

  it("currency never crosses markets; EG llms claims ar/en + EGP only", () => {
    expect(offerCurrencyMatchesMarket("EG", "EGP", {})).toBe(true);
    expect(offerCurrencyMatchesMarket("EG", "SAR", {})).toBe(false);
    expect(offerCurrencyMatchesMarket("SA", "EGP", {})).toBe(false);
    const llms = egyptLlmsText({});
    expect(llms).toContain("EGP");
    expect(llms).toContain("https://eg.nabd.plus/ar");
    expect(llms).not.toContain("SAR");
    expect(llms).not.toContain("Moyasar");
    expect(llms).not.toMatch(/Urdu|Hindi|Bengali|Filipino/);
  });

  it("route gate: EG host llms/sitemap 404 noindex by default; SA host unchanged", async () => {
    const egReq = new Request("https://eg.nabd.plus/llms.txt", { headers: { host: "eg.nabd.plus" } });
    const llms = await (await import("@/app/llms.txt/route")).GET(egReq);
    expect(llms.status).toBe(404);
    expect(llms.headers.get("x-robots-tag")).toBe("noindex");
    const sm = await (await import("@/app/sitemap.xml/route")).GET(
      new Request("https://eg.nabd.plus/sitemap.xml", { headers: { host: "eg.nabd.plus" } }));
    expect(sm.status).toBe(404);
    expect(sm.headers.get("x-robots-tag")).toBe("noindex");
    const saLlms = await (await import("@/app/llms.txt/route")).GET(
      new Request("https://nabd.plus/llms.txt", { headers: { host: "nabd.plus" } }));
    expect(saLlms.status).toBe(200);
    expect(await saLlms.text()).toContain("Saudi healthcare platform");
  });
});
