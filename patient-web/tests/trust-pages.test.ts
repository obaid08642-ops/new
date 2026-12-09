import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async () => (key: string) => key),
  setRequestLocale: vi.fn(),
}));

import { generateMetadata as aboutMetadata } from "@/app/[locale]/about/page";
import { generateMetadata as contactMetadata } from "@/app/[locale]/contact/page";
import { generateMetadata as dataSourcesMetadata } from "@/app/[locale]/data-sources/page";
import { generateMetadata as methodologyMetadata } from "@/app/[locale]/methodology/page";
import { generateMetadata as editorialMetadata } from "@/app/[locale]/editorial-policy/page";
import { isPublicIndexable } from "@/lib/seo/public-indexable";
import { GET as staticSitemap } from "@/app/sitemaps/static.xml/route";
import { GET as llmsTxt } from "@/app/llms.txt/route";
import ar from "@/messages/ar.json";
import en from "@/messages/en.json";
import ur from "@/messages/ur.json";
import hi from "@/messages/hi.json";
import bn from "@/messages/bn.json";
import fil from "@/messages/fil.json";

/**
 * SEO Phase 4 / G-7 — the trust & transparency pages.
 * What is proved:
 *  (1) each new page publishes the full hub metadata contract (indexable, canonical,
 *      six-locale hreflang + x-default, OG/Twitter) and nothing for a bad locale;
 *  (2) the proxy registry lets every trust/legal page through — the accidental
 *      X-Robots-Tag noindex that terms/privacy/refund-policy/telehealth-consent/
 *      provider-info/medicines-compare carried despite index:true metadata is closed —
 *      while signed-in and non-public surfaces stay non-indexable;
 *  (3) the static sitemap and llms.txt list the trust pages;
 *  (4) the footer links them;
 *  (5) honesty: no trust-page copy, in any locale, states a registration-style value
 *      (a run of 6+ digits) or an email address — the operator is named only as the
 *      platform's own legal texts name it, and no contact value is invented.
 */

const APP = path.resolve(import.meta.dirname, "..");
const LOCALES = ["ar", "en", "ur", "hi", "bn", "fil"] as const;

const PAGES: Array<[string, (args: { params: Promise<{ locale: string }> }) => Promise<any>, string]> = [
  ["about", aboutMetadata, "/about"],
  ["contact", contactMetadata, "/contact"],
  ["data-sources", dataSourcesMetadata, "/data-sources"],
  ["methodology", methodologyMetadata, "/methodology"],
  ["editorial-policy", editorialMetadata, "/editorial-policy"],
];

const TRUST_PATHS = [
  "/about", "/contact", "/data-sources", "/methodology", "/editorial-policy",
  "/terms", "/privacy", "/refund-policy", "/telehealth-consent", "/provider-info", "/medicines/compare",
];

function langsFor(p: string) {
  return {
    ar: `https://nabd.plus/ar${p}`, en: `https://nabd.plus/en${p}`, ur: `https://nabd.plus/ur${p}`,
    hi: `https://nabd.plus/hi${p}`, bn: `https://nabd.plus/bn${p}`, fil: `https://nabd.plus/fil${p}`,
    "x-default": `https://nabd.plus/ar${p}`,
  };
}

describe("trust pages (Phase 4 / G-7)", () => {
  for (const [name, fn, p] of PAGES) {
    it(`publishes indexable, canonical, localized metadata for ${name}`, async () => {
      const meta = await fn({ params: Promise.resolve({ locale: "en" }) });
      expect(meta.robots).toEqual({ index: true, follow: true });
      expect(meta.alternates?.canonical).toBe(`https://nabd.plus/en${p}`);
      expect(meta.alternates?.languages).toMatchObject(langsFor(p));
      expect(meta.openGraph?.url).toBe(`https://nabd.plus/en${p}`);
      expect(["summary", "summary_large_image"]).toContain(meta.twitter?.card);
    });

    it(`returns empty metadata for an unsupported locale (${name})`, async () => {
      expect(await fn({ params: Promise.resolve({ locale: "xx" }) })).toEqual({});
    });
  }

  it("the proxy registry lets every trust/legal page through, in every locale", () => {
    for (const locale of LOCALES) {
      for (const p of TRUST_PATHS) {
        expect([p, isPublicIndexable(`/${locale}${p}`)]).toEqual([p, true]);
      }
    }
  });

  it("the registry still keeps non-public surfaces non-indexable", () => {
    expect(isPublicIndexable("/ar/insurance/example-insurer")).toBe(false);
    expect(isPublicIndexable("/ar/pharmacy/payment")).toBe(false);
    expect(isPublicIndexable("/ar/settings")).toBe(false);
    expect(isPublicIndexable("/ar/aboutus")).toBe(false);
    expect(isPublicIndexable("/ar/contact/book")).toBe(false);
  });

  it("the static sitemap lists every trust page in every locale", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("backend down (fail-open)"); }));
    const xml = await (await staticSitemap()).text();
    for (const locale of LOCALES) {
      for (const p of TRUST_PATHS) {
        expect(xml).toContain(`<loc>https://nabd.plus/${locale}${p}</loc>`);
      }
    }
    vi.unstubAllGlobals();
  });

  it("llms.txt names the trust pages", async () => {
    const body = await (await llmsTxt()).text();
    for (const p of ["/about", "/contact", "/data-sources", "/methodology", "/editorial-policy", "/terms", "/privacy", "/refund-policy"]) {
      expect(body).toContain(p);
    }
  });

  it("the site footer links the five new pages with translated labels", () => {
    const layout = readFileSync(path.join(APP, "app", "[locale]", "layout.tsx"), "utf8");
    for (const p of ["/about", "/contact", "/data-sources", "/methodology", "/editorial-policy"]) {
      expect(layout).toContain(`/${"${typedLocale}"}${p}`);
    }
    for (const key of ["footerAbout", "footerContact", "footerDataSources", "footerMethodology", "footerEditorial"]) {
      expect(layout).toContain(`t("${key}")`);
    }
  });

  it("no trust copy invents a registration value or an email address, in any locale", () => {
    const files = { ar, en, ur, hi, bn, fil } as const;
    for (const [locale, messages] of Object.entries(files)) {
      const landing = (messages as any).PublicLanding;
      const strings: string[] = [];
      for (const group of ["trust", "about", "contact", "dataSources", "methodology", "editorial"]) {
        for (const value of Object.values(landing[group])) strings.push(String(value));
      }
      for (const value of strings) {
        expect([locale, /\d{6,}/.test(value)], `${locale}: ${value}`).toEqual([locale, false]);
        expect([locale, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/.test(value)], `${locale}: ${value}`).toEqual([locale, false]);
      }
    }
  });
});
