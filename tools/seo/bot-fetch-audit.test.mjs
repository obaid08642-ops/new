/**
 * Contract tests for tools/seo/bot-fetch-audit.mjs — run with:
 *   node --test tools/seo/bot-fetch-audit.test.mjs
 *
 * 1. Sampling contract: URLs come only from the sitemap index's children (nothing invented).
 * 2. Detection contract: a bot that is blocked (403) on a page open to the others is reported
 *    as a failed check for that bot only — the audit does not pass.
 * 3. Honesty contract: a failing sitemap is an error entry and the audit does not pass;
 *    a noindex header is a failed check, never a pass.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { BOTS, auditPassed, checkPage, runBotFetchAudit } from "./bot-fetch-audit.mjs";

const PAGE = `<html lang="en"><head><title>Page</title></head><body>${"x".repeat(600)}</body></html>`;

function fixtureServer({ blockBot = null, noindexBot = null, failSitemap = false } = {}) {
  const server = createServer((req, res) => {
    const url = req.url || "";
    const ua = req.headers["user-agent"] || "";
    if (url === "/sitemap.xml") {
      if (failSitemap) { res.writeHead(500); return res.end("boom"); }
      const base = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { "content-type": "application/xml" });
      return res.end(`<?xml version="1.0"?><sitemapindex><sitemap><loc>${base}/sitemap-doctors.xml</loc></sitemap></sitemapindex>`);
    }
    if (url === "/sitemap-doctors.xml") {
      const base = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { "content-type": "application/xml" });
      return res.end(`<?xml version="1.0"?><urlset><url><loc>${base}/en/doctor/a</loc></url><url><loc>${base}/en/doctor/b</loc></url></urlset>`);
    }
    if (blockBot && ua.includes(blockBot)) { res.writeHead(403); return res.end("blocked"); }
    if (noindexBot && ua.includes(noindexBot)) { res.writeHead(200, { "content-type": "text/html", "x-robots-tag": "noindex" }); return res.end(PAGE); }
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(PAGE);
  });
  return server;
}

async function withServer(opts, fn) {
  const server = fixtureServer(opts);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

test("sampling comes from the sitemap children only, every bot fetches every sampled page", async () => {
  await withServer({}, async (base) => {
    const report = await runBotFetchAudit({ base, perFamily: 2 });
    assert.equal(report.errors.length, 0);
    assert.equal(report.sampled.length, 1);
    assert.equal(report.sampled[0].urls.length, 2);
    assert.equal(report.checks.length, 2 * BOTS.length);
    assert.ok(auditPassed(report));
  });
});

test("a bot blocked with 403 fails its checks and the audit does not pass", async () => {
  await withServer({ blockBot: "GPTBot" }, async (base) => {
    const report = await runBotFetchAudit({ base, perFamily: 1 });
    const gpt = report.checks.filter((c) => c.bot === "GPTBot");
    assert.ok(gpt.length > 0 && gpt.every((c) => !c.ok && c.problems.includes("http_403")));
    assert.ok(report.checks.filter((c) => c.bot !== "GPTBot").every((c) => c.ok));
    assert.equal(auditPassed(report), false);
  });
});

test("an x-robots-tag noindex answer is a failed check", async () => {
  const bot = BOTS.find((b) => b.name === "ClaudeBot");
  const res = await checkPage(
    async () => new Response(PAGE, { status: 200, headers: { "x-robots-tag": "noindex" } }),
    bot,
    "http://example.test/en/doctor/a",
  );
  assert.equal(res.ok, false);
  assert.ok(res.problems.includes("x_robots_noindex"));
});

test("a failing sitemap index is an error entry, never a pass", async () => {
  await withServer({ failSitemap: true }, async (base) => {
    const report = await runBotFetchAudit({ base });
    assert.equal(report.errors.length, 1);
    assert.equal(report.checks.length, 0);
    assert.equal(auditPassed(report), false);
  });
});

test("a network failure is a failed check with a fetch_error, not a thrown exception", async () => {
  const res = await checkPage(async () => { throw new Error("ECONNRESET"); }, BOTS[0], "http://example.test/x");
  assert.equal(res.ok, false);
  assert.ok(res.problems[0].startsWith("fetch_error:"));
});
