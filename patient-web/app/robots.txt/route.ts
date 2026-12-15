import robots, { CONTENT_SIGNAL, type RobotsRule } from "@/lib/seo/robots-policy";
import { seoDiscoveryEmissionAllowed, seoMarketForHost, seoMarketSurface, type SeoMarketId } from "@/lib/seo-market";

/**
 * robots.txt is ours (owner decision 2026-10-29: search engines and AI crawlers may read every public page).
 * Cloudflare's managed robots.txt must stay off (tools/ops/cf/50-ai-crawlers-*.sh), otherwise it prepends its
 * own groups that block GPTBot, ClaudeBot, Google-Extended and others. Signed-in areas and /api stay disallowed.
 *
 * Market scope (the llms.txt/sitemap host gate, applied here): the Egypt
 * host must never serve the Saudi document. While Egypt is unserved (or
 * its feeds are not ready) its robots.txt disallows everything and names
 * no sitemap — a 404 would mean "no restrictions" to crawlers, so the
 * closed answer is a 200 disallow-all, never an error. Once both legs
 * hold, Egypt gets the same policy narrowed to its ar/en trees and its
 * own sitemap. The Saudi document is unchanged byte-for-byte.
 */
export function renderRobots(market: SeoMarketId = "SA", env: Record<string, string | undefined> = process.env): string {
  if (market !== "SA" && !seoDiscoveryEmissionAllowed(market, env)) {
    return [
      "# Nabd Plus. This market is not served yet; nothing here is public.",
      "",
      "User-agent: *",
      "Disallow: /",
      "",
    ].join("\n");
  }
  const surface = market === "SA" ? undefined : seoMarketSurface(market, env) ?? undefined;
  const policy = robots(surface);
  const llmsOrigin = surface?.origin ?? "https://nabd.plus";
  const group = (rule: RobotsRule) => [
    ...([] as string[]).concat(rule.userAgent).map((ua) => `User-agent: ${ua}`),
    `Content-Signal: ${CONTENT_SIGNAL}`,
    ...(rule.allow ?? []).map((p) => `Allow: ${p}`),
    ...(rule.disallow ?? []).map((p) => `Disallow: ${p}`),
  ].join("\n");
  return [
    "# Nabd Plus. Public pages may be crawled, indexed, quoted by AI assistants and used for AI training.",
    "# Content-Signal (contentsignals.org): search=yes, ai-input=yes, ai-train=yes. Signed-in areas and /api are not public.",
    `# AI assistants can also order through our MCP server: ${llmsOrigin}/llms.txt`,
    "",
    policy.rules.map(group).join("\n\n"),
    "",
    `Sitemap: ${policy.sitemap}`,
    "",
  ].join("\n");
}

export function GET(req?: Request) {
  return new Response(renderRobots(seoMarketForHost(req?.headers.get("host"))), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
