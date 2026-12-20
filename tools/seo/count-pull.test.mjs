/**
 * Contract tests for tools/seo/count-pull.mjs — run with:
 *   node --test tools/seo/count-pull.test.mjs
 * (REPO_ROOT may point at a repo checkout; default: two levels up.)
 *
 * 1. Route-table contract: every endpoint the pull calls must still be a
 *    declared @Public() @Get route in backend seo-search.module.ts — if the
 *    backend renames a sitemap endpoint, this test fails before the pull
 *    silently reports wrong numbers.
 * 2. Aggregation contract: against a stub server returning payloads shaped
 *    exactly like the real handlers, totals / rendered estimates / locale
 *    consistency come out right.
 * 3. Honesty contract: a failing family is an error entry, never a 0.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { ENDPOINTS, LOCALES, pullCounts } from "./count-pull.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = process.env.REPO_ROOT || resolve(here, "../..");

test("every pulled endpoint is a declared route in seo-search.module.ts", async () => {
  const src = await readFile(resolve(repoRoot, "backend/src/modules/seo-search/seo-search.module.ts"), "utf8");
  for (const ep of ENDPOINTS) {
    const route = ep.path.replace(/^\//, "").replace("{locale}", ":locale");
    assert.ok(
      src.includes(`@Get('${route}')`),
      `endpoint ${ep.path} not found as @Get('${route}') in seo-search.module.ts`,
    );
  }
});

const FIXTURES = {
  "/public/sitemaps/products-count": { total: 21000, per_page: 5000, pages: 5 },
  doctors: 412, facilities: 87, conditions: 132, "doctor-cities": 56,
  pharmacies: 64, articles: 41, locations: 980,
};

function fixtureServer(failFamily) {
  return createServer((req, res) => {
    const url = req.url || "";
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (url === "/public/sitemaps/products-count") return send(200, FIXTURES[url]);
    const m = url.match(/^\/public\/sitemaps\/([a-z-]+)\/([a-z]+)$/);
    if (m && Object.hasOwn(FIXTURES, m[1])) {
      if (m[1] === failFamily) return send(500, { error: "boom" });
      const total = FIXTURES[m[1]];
      return send(200, { locale: m[2], total, urls: Array.from({ length: total }, (_, i) => ({ slug: `s${i}` })) });
    }
    return send(404, { error: "not_found" });
  });
}

async function withServer(failFamily, fn) {
  const server = fixtureServer(failFamily);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test("aggregation: totals, rendered estimates, locale consistency", async () => {
  await withServer(null, async (baseUrl) => {
    const { report, ok } = await pullCounts({ baseUrl, now: () => new Date("2026-12-09T00:00:00Z") });
    assert.equal(ok, true);
    assert.deepEqual(report.errors, []);
    assert.equal(report.families.products_medicines.slug_total, 21000);
    assert.equal(report.families.products_medicines.rendered_url_estimate, 21000 * LOCALES.length);
    assert.equal(report.families.doctors.slug_total, 412);
    assert.equal(report.families.doctors.locales_consistent, true);
    assert.deepEqual(Object.keys(report.families.doctors.totals_by_locale).sort(), [...LOCALES].sort());
    assert.equal(report.read_only, true);
    assert.ok(report.catalogue_computed_families.length >= 5, "out-of-scope families are named, not skipped");
  });
});

test("honesty: a 500 family is an error entry, never a zero count", async () => {
  await withServer("pharmacies", async (baseUrl) => {
    const { report, ok } = await pullCounts({ baseUrl });
    assert.equal(ok, false);
    assert.equal(report.families.pharmacies, undefined, "failed family must not appear with a fabricated count");
    const errs = report.errors.filter((e) => e.family === "pharmacies");
    assert.equal(errs.length, LOCALES.length, "one error entry per failed locale call");
    assert.match(errs[0].error, /HTTP 500/);
    assert.equal(report.families.doctors.slug_total, 412, "other families still measured");
  });
});
