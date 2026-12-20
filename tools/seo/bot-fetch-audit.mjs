#!/usr/bin/env node
/**
 * bot-fetch-audit.mjs — Phase 8.7 (GEO/AEO) fetched-evidence loop (read-only).
 *
 * The control named in docs/seo-foundation.md §5: instead of trusting robots.txt, fetch a sample
 * of real public pages AS each named AI/search crawler and report what each bot actually gets.
 * A bot that is blocked (403/401), redirected to a challenge, served a noindex header, or given a
 * non-HTML/empty body on pages that are open to everyone else is a discoverability defect — this
 * tool exists to catch exactly that, per bot and per page family.
 *
 * Sampling is sitemap-driven: the tool reads {base}/sitemap.xml (the index), follows the child
 * sitemaps, and samples up to --per-family URLs from each child (a child sitemap IS one page
 * family on this platform). No URL is invented: every fetched page came out of the live sitemap.
 *
 * Honesty rules (same contract as count-pull.mjs):
 *   - GET only. No writes, no auth, no credentials.
 *   - A failed fetch is reported as an ERROR entry — never as a pass.
 *   - Exit code 0 only when every sampled (bot, URL) check passed; 2 otherwise.
 *   - The tool never runs against a baked-in host: the operator states the base URL.
 *
 * Usage:
 *   node tools/seo/bot-fetch-audit.mjs --base https://nabd.plus [--per-family 3] [--out report.json]
 *   NABD_WEB_BASE_URL=https://nabd.plus node tools/seo/bot-fetch-audit.mjs
 */

/** The named crawlers of the Phase 8 monitored set (patient-web/lib/seo/robots-policy.ts). */
export const BOTS = [
  { name: "GPTBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot" },
  { name: "OAI-SearchBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot" },
  { name: "ChatGPT-User", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot" },
  { name: "ClaudeBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0; +https://www.anthropic.com/claude-bot" },
  { name: "Claude-SearchBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Claude-SearchBot/1.0; +https://www.anthropic.com/claude-search-bot" },
  { name: "Claude-User", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Claude-User/1.0; +https://www.anthropic.com/claude-user" },
  { name: "PerplexityBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot" },
  { name: "Perplexity-User", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user" },
  { name: "Google-Extended", ua: "Mozilla/5.0 (compatible; Google-Extended/1.0)" },
  { name: "Googlebot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
  { name: "Bingbot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)" },
];

const locsOf = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());

/** One sampled page fetched as one bot: pass only on a real, indexable HTML answer. */
export async function checkPage(fetchImpl, bot, url) {
  try {
    const res = await fetchImpl(url, { headers: { "user-agent": bot.ua, accept: "text/html" }, redirect: "follow" });
    const body = await res.text();
    const xRobots = (res.headers.get("x-robots-tag") || "").toLowerCase();
    const problems = [];
    if (res.status !== 200) problems.push(`http_${res.status}`);
    if (xRobots.includes("noindex")) problems.push("x_robots_noindex");
    if (!/<html[\s>]/i.test(body)) problems.push("not_html");
    if (body.length < 512) problems.push("trivial_body");
    return { bot: bot.name, url, status: res.status, ok: problems.length === 0, problems };
  } catch (err) {
    return { bot: bot.name, url, status: 0, ok: false, problems: [`fetch_error:${err instanceof Error ? err.message : String(err)}`] };
  }
}

/**
 * Run the audit. `fetchImpl` is injectable for the contract test.
 * Returns { base, sampled: [{ sitemap, urls }], checks: [...], errors: [...] }.
 */
export async function runBotFetchAudit({ base, perFamily = 3, fetchImpl = fetch }) {
  const errors = [];
  const sampled = [];
  const root = base.replace(/\/+$/, "");
  let indexXml;
  try {
    const res = await fetchImpl(`${root}/sitemap.xml`, { headers: { accept: "application/xml" } });
    if (res.status !== 200) {
      errors.push({ scope: "sitemap_index", problems: [`http_${res.status}`] });
      return { base: root, sampled, checks: [], errors };
    }
    indexXml = await res.text();
  } catch (err) {
    errors.push({ scope: "sitemap_index", problems: [`fetch_error:${err instanceof Error ? err.message : String(err)}`] });
    return { base: root, sampled, checks: [], errors };
  }
  const children = locsOf(indexXml).filter((u) => u !== `${root}/sitemap.xml`);
  // A sitemap that is not an index is itself the single family.
  const families = children.length ? children : [`${root}/sitemap.xml`];
  for (const child of families) {
    try {
      const res = await fetchImpl(child, { headers: { accept: "application/xml" } });
      if (res.status !== 200) {
        errors.push({ scope: child, problems: [`http_${res.status}`] });
        continue;
      }
      const urls = locsOf(await res.text()).slice(0, perFamily);
      if (urls.length === 0) errors.push({ scope: child, problems: ["empty_sitemap"] });
      else sampled.push({ sitemap: child, urls });
    } catch (err) {
      errors.push({ scope: child, problems: [`fetch_error:${err instanceof Error ? err.message : String(err)}`] });
    }
  }
  const checks = [];
  for (const fam of sampled) {
    for (const url of fam.urls) {
      for (const bot of BOTS) {
        checks.push(await checkPage(fetchImpl, bot, url));
      }
    }
  }
  return { base: root, sampled, checks, errors };
}

export function auditPassed(report) {
  return report.errors.length === 0 && report.checks.length > 0 && report.checks.every((c) => c.ok);
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const base = opt("--base") || process.env.NABD_WEB_BASE_URL;
  if (!base) {
    console.error("bot-fetch-audit: no base URL — pass --base https://<host> or set NABD_WEB_BASE_URL (no default is baked in, by design)");
    process.exit(2);
  }
  const perFamily = Number(opt("--per-family") || 3);
  const report = await runBotFetchAudit({ base, perFamily: Number.isFinite(perFamily) && perFamily > 0 ? perFamily : 3 });
  const failed = report.checks.filter((c) => !c.ok);
  const byBot = {};
  for (const c of report.checks) {
    byBot[c.bot] = byBot[c.bot] || { total: 0, failed: 0 };
    byBot[c.bot].total += 1;
    if (!c.ok) byBot[c.bot].failed += 1;
  }
  console.log(`bot-fetch-audit ${report.base}: ${report.sampled.length} sitemap families, ${report.checks.length} bot fetches, ${failed.length} failed, ${report.errors.length} errors`);
  for (const [bot, s] of Object.entries(byBot)) console.log(`  ${bot}: ${s.total - s.failed}/${s.total} ok`);
  for (const f of failed.slice(0, 50)) console.log(`  FAIL ${f.bot} ${f.url} -> ${f.problems.join(",")}`);
  for (const e of report.errors) console.log(`  ERROR ${e.scope} -> ${e.problems.join(",")}`);
  const out = opt("--out");
  if (out) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(out, JSON.stringify(report, null, 2));
    console.log(`report written to ${out}`);
  }
  process.exit(auditPassed(report) ? 0 : 2);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
