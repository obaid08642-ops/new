#!/usr/bin/env node
/**
 * count-pull.mjs — Phase 0 production entity-count pull (read-only).
 *
 * Measures the public, sitemap-visible entity counts of the live catalogue by
 * calling the SAME backend endpoints the patient-web sitemap index consumes
 * (backend/src/modules/seo-search/seo-search.module.ts, @Public() routes):
 *
 *   GET /public/sitemaps/products-count          -> { total, per_page, pages }
 *   GET /public/sitemaps/{family}/:locale        -> { locale, total, urls }
 *     families: doctors, facilities, conditions, doctor-cities,
 *               pharmacies, articles, locations
 *
 * Those endpoints apply the sitemap's own filters (public_eligibility +
 * review gates), so the numbers are exactly the counts search engines see —
 * not raw table sizes. The handlers return locale-independent slug sets;
 * patient-web renders each set once per locale, so the report gives both the
 * slug-set total and the rendered-URL estimate (total x locale count), and it
 * cross-checks that every locale reports the same total.
 *
 * Honesty rules (the Phase 0 contract):
 *   - GET only. No writes, no auth, no credentials.
 *   - A failed endpoint is reported as an ERROR entry — never as 0.
 *   - Exit code 0 only when every family answered; 2 otherwise.
 *   - Catalogue-computed sitemap families (labs, nursing, radiology,
 *     services, categories, static) are built web-side from the seed
 *     catalogues and are listed as out of scope, not silently skipped.
 *
 * Usage:
 *   NABD_API_BASE_URL=https://<api-host> node tools/seo/count-pull.mjs [--out report.json]
 *   node tools/seo/count-pull.mjs --base https://<api-host>
 *
 * The base URL is the same NABD_API_BASE_URL patient-web uses
 * (patient-web/lib/api/upstream.ts). There is deliberately no baked-in
 * default: the operator states which environment is being measured.
 */

export const LOCALES = ["ar", "en", "ur", "hi", "bn", "fil"];

/** Endpoint table — every path must exist in seo-search.module.ts (contract-tested). */
export const ENDPOINTS = [
  { family: "products_medicines", kind: "count", path: "/public/sitemaps/products-count" },
  { family: "doctors", kind: "per_locale", path: "/public/sitemaps/doctors/{locale}" },
  { family: "facilities", kind: "per_locale", path: "/public/sitemaps/facilities/{locale}" },
  { family: "conditions", kind: "per_locale", path: "/public/sitemaps/conditions/{locale}" },
  { family: "doctor_grids", kind: "per_locale", path: "/public/sitemaps/doctor-cities/{locale}" },
  { family: "pharmacies", kind: "per_locale", path: "/public/sitemaps/pharmacies/{locale}" },
  { family: "articles", kind: "per_locale", path: "/public/sitemaps/articles/{locale}" },
  { family: "locations", kind: "per_locale", path: "/public/sitemaps/locations/{locale}" },
];

/** Sitemap families computed web-side from seed catalogues — no count endpoint exists. */
export const CATALOGUE_COMPUTED_FAMILIES = [
  { family: "lab_tests", reason: "entries computed in patient-web/lib/sitemap-catalogue.ts from the catalogue API + seed labs.json (65)" },
  { family: "home_nursing", reason: "entries computed in patient-web/lib/sitemap-catalogue.ts from the catalogue API + seed nursing.json (33)" },
  { family: "radiology", reason: "catalogue-driven route in patient-web (seed radiology.json, 34); no public count endpoint" },
  { family: "services", reason: "catalogue-driven route in patient-web (seed specialties.json, 33); no public count endpoint" },
  { family: "medicine_categories", reason: "category tree from the backend catalogue; no public count endpoint" },
  { family: "static_pages", reason: "fixed route set in patient-web/app/sitemap.xml/route.ts" },
];

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

/**
 * Run the pull. Returns { report, ok } — ok=false iff any family errored.
 * fetchImpl is injectable for the contract test.
 */
export async function pullCounts({ baseUrl, fetchImpl = fetch, locales = LOCALES, now = () => new Date() }) {
  if (!baseUrl) throw new Error("baseUrl is required (NABD_API_BASE_URL or --base)");
  const base = baseUrl.replace(/\/+$/, "");
  const families = {};
  const errors = [];

  for (const ep of ENDPOINTS) {
    if (ep.kind === "count") {
      try {
        const data = await getJson(fetchImpl, `${base}${ep.path}`);
        if (typeof data.total !== "number") throw new Error(`malformed count payload from ${ep.path}`);
        families[ep.family] = {
          endpoint: ep.path,
          slug_total: data.total,
          rendered_url_estimate: data.total * locales.length,
          note: "total is locale-independent; patient-web renders one sitemap page-set per locale",
        };
      } catch (err) {
        errors.push({ family: ep.family, endpoint: ep.path, error: String(err && err.message || err) });
      }
      continue;
    }
    const totalsByLocale = {};
    for (const locale of locales) {
      const path = ep.path.replace("{locale}", locale);
      try {
        const data = await getJson(fetchImpl, `${base}${path}`);
        if (typeof data.total !== "number") throw new Error(`malformed payload from ${path}`);
        totalsByLocale[locale] = data.total;
      } catch (err) {
        errors.push({ family: ep.family, locale, endpoint: path, error: String(err && err.message || err) });
      }
    }
    const totals = Object.values(totalsByLocale);
    if (totals.length) {
      const slugTotal = totals[0];
      families[ep.family] = {
        endpoint: ep.path,
        totals_by_locale: totalsByLocale,
        slug_total: slugTotal,
        locales_consistent: totals.every((t) => t === slugTotal),
        rendered_url_estimate: slugTotal * locales.length,
      };
    }
  }

  const report = {
    tool: "tools/seo/count-pull.mjs",
    generated_at: now().toISOString(),
    api_base: base,
    read_only: true,
    market_scope: "the API serves the live market's public catalogue (SA today); per-market rows appear when a second market activates",
    families,
    catalogue_computed_families: CATALOGUE_COMPUTED_FAMILIES,
    errors,
  };
  return { report, ok: errors.length === 0 };
}

async function main(argv) {
  const outIdx = argv.indexOf("--out");
  const baseIdx = argv.indexOf("--base");
  const baseUrl = (baseIdx >= 0 && argv[baseIdx + 1]) || process.env.NABD_API_BASE_URL || "";
  if (!baseUrl) {
    console.error("count-pull: no API base URL. Pass --base https://<api-host> or set NABD_API_BASE_URL (the same variable patient-web uses).");
    return 64;
  }
  const { report, ok } = await pullCounts({ baseUrl });
  const text = JSON.stringify(report, null, 2);
  if (outIdx >= 0 && argv[outIdx + 1]) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(argv[outIdx + 1], text + "\n", "utf8");
    console.error(`count-pull: wrote ${argv[outIdx + 1]} (${ok ? "complete" : "WITH ERRORS — see errors[]"})`);
  } else {
    console.log(text);
  }
  return ok ? 0 : 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
