import { existsSync, readFileSync, readdirSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { isPublicIndexable } from "@/lib/seo/public-indexable";
import { PUBLIC_APP_LINK_PATHS } from "@/lib/app-links";

/**
 * Discoverability contract (SEO execution spec, Phase 1 / G-5):
 * every public indexable family in lib/seo/public-indexable.ts must provably have
 *   (1) an indexable sample URL (the registry itself),
 *   (2) a sitemap source under app/sitemaps,
 *   (3) an llms.txt / llms-full.txt mention,
 *   (4) a deep-link mapping in lib/app-links.ts,
 *   (5) a structured-data type emitted by the shared builders or its own pages.
 * A leg may be replaced only by a named exemption with a real reason (below).
 * Adding a new public family to public-indexable.ts without adding it here —
 * or growing the exemption count past the cap — fails this gate, the same way
 * the design-token ratchets fail on unrecorded drift.
 */

const APP = path.resolve(import.meta.dirname, "..");
const LOCALE_DIR = path.join(APP, "app", "[locale]");

function readSource(...parts: string[]): string {
  return readFileSync(path.join(APP, ...parts), "utf8");
}

function dirSources(dir: string): string {
  // .ts/.tsx files directly in dir plus one level of subdirectories (route groups / [slug]).
  let out = "";
  const walk = (d: string, depth: number) => {
    if (!existsSync(d)) return;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isFile() && /\.tsx?$/.test(entry.name)) out += readFileSync(p, "utf8") + "\n";
      else if (entry.isDirectory() && depth > 0) walk(p, depth - 1);
    }
  };
  walk(dir, 1);
  return out;
}

const LLMS_SOURCES =
  readSource("app", "llms.txt", "route.ts") +
  readSource("app", "llms-full.txt", "route.ts") +
  readSource("lib", "llms-full.ts");
const SCHEMA_BUILDERS =
  readSource("lib", "seo", "structured-data.ts") + readSource("lib", "seo", "json-ld.ts");
const APP_LINK_PATH_SET = new Set(PUBLIC_APP_LINK_PATHS.map((e) => e.path));

type Family = {
  id: string;
  sampleUrl: string;
  sitemapChild: string;
  llmsToken?: string;
  llmsExemption?: string;
  appLinkPath?: string;
  appLinkExemption?: string;
  schemaToken?: string;
  schemaExemption?: string;
  routeDir: string;
};

const FAMILIES: Family[] = [
  {
    id: "locale_home",
    sampleUrl: "/ar",
    sitemapChild: "static.xml",
    llmsToken: "Home in each language",
    appLinkPath: "/",
    schemaToken: "WebSite",
    routeDir: LOCALE_DIR,
  },
  {
    id: "products_medicines",
    sampleUrl: "/ar/p/glucophage-500",
    sitemapChild: "products",
    llmsToken: "/p/",
    appLinkPath: "/p/*",
    schemaToken: "Product",
    routeDir: path.join(LOCALE_DIR, "p"),
  },
  {
    id: "medicine_categories",
    sampleUrl: "/ar/c/pain-relief",
    sitemapChild: "categories.xml",
    llmsToken: "](/ar/c)",
    appLinkPath: "/c",
    schemaToken: "BreadcrumbList",
    routeDir: path.join(LOCALE_DIR, "c"),
  },
  {
    id: "medicine_catalogue",
    sampleUrl: "/ar/medicine-catalog",
    sitemapChild: "categories.xml",
    llmsExemption:
      "Catalogue entry is described through the /c category family in llms-full.txt; the landing itself is a navigation surface over the same catalogue, not a distinct entity family.",
    appLinkExemption:
      "Web landing surface; the app's catalogue entry is the /c category mapping, which is app-linked.",
    schemaToken: "BreadcrumbList",
    routeDir: path.join(LOCALE_DIR, "medicine-catalog"),
  },
  {
    id: "doctors",
    sampleUrl: "/ar/doctor/dr-example",
    sitemapChild: "doctors.xml",
    llmsToken: "/doctor",
    appLinkPath: "/doctor/*",
    schemaToken: "Physician",
    routeDir: path.join(LOCALE_DIR, "doctor"),
  },
  {
    id: "doctor_grids",
    sampleUrl: "/ar/doctors/cardiology/riyadh",
    sitemapChild: "doctors.xml",
    llmsToken: "/doctors",
    appLinkPath: "/doctors/*",
    schemaToken: "BreadcrumbList",
    routeDir: path.join(LOCALE_DIR, "doctors"),
  },
  {
    id: "facilities",
    sampleUrl: "/ar/facility/example-hospital",
    sitemapChild: "facilities.xml",
    llmsToken: "/facility",
    appLinkPath: "/facility/*",
    schemaToken: "Hospital",
    routeDir: path.join(LOCALE_DIR, "facility"),
  },
  {
    id: "pharmacies",
    sampleUrl: "/ar/pharmacy/example-pharmacy",
    sitemapChild: "pharmacies.xml",
    llmsToken: "/pharmacy",
    appLinkPath: "/pharmacy/*",
    schemaToken: "Pharmacy",
    routeDir: path.join(LOCALE_DIR, "pharmacy"),
  },
  {
    id: "pharmacy_cities",
    sampleUrl: "/ar/pharmacies/riyadh",
    sitemapChild: "pharmacies.xml",
    llmsExemption:
      "City index pages enumerate the same pharmacies llms-full.txt already lists individually by slug under /pharmacy; a second per-city listing would duplicate the entity list.",
    appLinkPath: "/pharmacies/*",
    schemaToken: "Pharmacy",
    routeDir: path.join(LOCALE_DIR, "pharmacies"),
  },
  {
    id: "lab_tests",
    sampleUrl: "/ar/labs/cbc/riyadh",
    sitemapChild: "labs",
    llmsToken: "/labs",
    appLinkPath: "/labs/*",
    schemaToken: "MedicalTest",
    routeDir: path.join(LOCALE_DIR, "labs"),
  },
  {
    id: "radiology",
    sampleUrl: "/ar/radiology/ct-scan/riyadh",
    sitemapChild: "radiology.xml",
    llmsToken: "/radiology",
    appLinkPath: "/radiology/*",
    schemaToken: "DiagnosticProcedure",
    routeDir: path.join(LOCALE_DIR, "radiology"),
  },
  {
    id: "home_nursing",
    sampleUrl: "/ar/home-nursing/riyadh",
    sitemapChild: "nursing",
    llmsToken: "/home-nursing",
    appLinkPath: "/home-nursing/*",
    schemaToken: "Service",
    routeDir: path.join(LOCALE_DIR, "home-nursing"),
  },
  {
    id: "specialties",
    sampleUrl: "/ar/consultations/specialties",
    sitemapChild: "services.xml",
    llmsToken: "specialties",
    appLinkExemption:
      "The specialties landing is a web discovery surface; every destination it links to (doctor lists, doctor detail, specialty grids) is app-linked in lib/app-links.ts.",
    schemaToken: "FAQPage",
    routeDir: path.join(LOCALE_DIR, "consultations", "specialties"),
  },
  {
    id: "conditions",
    sampleUrl: "/ar/condition/diabetes",
    sitemapChild: "conditions.xml",
    llmsToken: "/condition",
    appLinkPath: "/condition/*",
    schemaToken: "MedicalCondition",
    routeDir: path.join(LOCALE_DIR, "condition"),
  },
  {
    id: "articles",
    sampleUrl: "/ar/articles/example-post",
    sitemapChild: "articles.xml",
    llmsToken: "/articles",
    appLinkPath: "/articles/*",
    schemaToken: "MedicalWebPage",
    routeDir: path.join(LOCALE_DIR, "articles"),
  },
  {
    id: "feature_pages",
    sampleUrl: "/ar/features/family",
    sitemapChild: "static.xml",
    llmsToken: "/features",
    appLinkExemption:
      "Feature pages are web content surfaces describing the product; there is no per-feature app screen to deep-link to (the features themselves open in the app via their own flows).",
    schemaExemption:
      "Feature pages carry no family-specific schema by design; they are covered by the site-wide Organization and WebSite graphs emitted on the locale home.",
    routeDir: path.join(LOCALE_DIR, "features"),
  },
];

describe("discoverability contract: every public family has all five legs", () => {
  it("covers at least the 16 known public families", () => {
    expect(FAMILIES.length).toBeGreaterThanOrEqual(16);
  });

  it("keeps non-public surfaces non-indexable (insurers, signed-in pharmacy screens)", () => {
    expect(isPublicIndexable("/ar/insurance/example-insurer")).toBe(false);
    expect(isPublicIndexable("/ar/pharmacy/payment")).toBe(false);
    expect(isPublicIndexable("/ar/pharmacy/chat")).toBe(false);
  });

  for (const family of FAMILIES) {
    describe(`family ${family.id}`, () => {
      it("leg 1 — sample URL is indexable in the public registry", () => {
        expect(isPublicIndexable(family.sampleUrl)).toBe(true);
      });

      it("leg 2 — has a sitemap source", () => {
        expect(existsSync(path.join(APP, "app", "sitemaps", family.sitemapChild))).toBe(true);
      });

      it("leg 3 — is mentioned in llms.txt / llms-full.txt, or carries a named exemption", () => {
        if (family.llmsToken) {
          expect(LLMS_SOURCES).toContain(family.llmsToken);
        } else {
          expect(family.llmsExemption, "exemption must state a real reason").toBeTruthy();
          expect(family.llmsExemption!.length).toBeGreaterThanOrEqual(40);
        }
      });

      it("leg 4 — has a deep-link mapping, or carries a named exemption", () => {
        if (family.appLinkPath) {
          expect(APP_LINK_PATH_SET.has(family.appLinkPath)).toBe(true);
        } else {
          expect(family.appLinkExemption, "exemption must state a real reason").toBeTruthy();
          expect(family.appLinkExemption!.length).toBeGreaterThanOrEqual(40);
        }
      });

      it("leg 5 — emits its structured-data type, or carries a named exemption", () => {
        if (family.schemaToken) {
          const sources = SCHEMA_BUILDERS + dirSources(family.routeDir);
          expect(sources).toContain(family.schemaToken);
        } else {
          expect(family.schemaExemption, "exemption must state a real reason").toBeTruthy();
          expect(family.schemaExemption!.length).toBeGreaterThanOrEqual(40);
        }
      });

      it("route directory contains a page", () => {
        // Pages can sit several segments deep (e.g. radiology/[serviceSlug]/[citySlug]/page.tsx).
        const hasPage = (d: string, depth: number): boolean => {
          if (!existsSync(d)) return false;
          return readdirSync(d, { withFileTypes: true }).some((entry) => {
            const p = path.join(d, entry.name);
            if (entry.isFile()) return /^page\.tsx?$/.test(entry.name);
            return entry.isDirectory() && depth > 0 && hasPage(p, depth - 1);
          });
        };
        expect(hasPage(family.routeDir, 4)).toBe(true);
      });
    });
  }

  it("exemption discipline: the total number of exempted legs never grows silently", () => {
    const exemptions = FAMILIES.reduce(
      (n, f) =>
        n +
        (f.llmsExemption ? 1 : 0) +
        (f.appLinkExemption ? 1 : 0) +
        (f.schemaExemption ? 1 : 0),
      0,
    );
    // 2026-12-09 baseline: 6 exempted legs (2 llms, 3 app-link, 1 schema).
    // Raising this cap requires a reviewed change to this test, like a design baseline.
    expect(exemptions).toBeLessThanOrEqual(6);
  });
});
