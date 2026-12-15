import { locales, type Locale } from "@/lib/i18n";
import { siteOrigin } from "@/lib/seo";

export type RobotsRule = { userAgent: string | string[]; allow?: string[]; disallow?: string[] };
export type RobotsPolicy = { rules: RobotsRule[]; sitemap: string };

/** Owner decision 2026-10-29: every search and AI crawler may read the public pages (search, answers and training). */
export const AI_CRAWLERS = [
  "GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-SearchBot", "Claude-User", "anthropic-ai", "PerplexityBot", "Perplexity-User",
  "Google-Extended", "Googlebot", "Amazonbot", "Applebot", "Applebot-Extended", "Bingbot", "CCBot", "meta-externalagent", "meta-externalfetcher",
  "FacebookBot", "Bytespider", "Diffbot", "cohere-ai", "MistralAI-User", "DuckAssistBot", "YouBot", "omgili",
];

/** Content Signals (contentsignals.org): the site grants search, AI answers (ai-input) and AI training. */
export const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=yes";

/**
 * The crawl policy for one market surface. No argument is the shipped
 * Saudi surface (six locales, nabd.plus sitemap) byte-for-byte; a market
 * surface (lib/seo-market.ts) narrows the locale trees and the sitemap
 * origin to that market, so the Egypt host never advertises the Saudi
 * sitemap or invites crawling of locale trees Egypt does not serve.
 */
export default function robots(surface?: { locales: readonly Locale[]; origin: string }): RobotsPolicy {
  const surfaceLocales = surface?.locales ?? locales;
  // Auth-gated trees (whole families) — patient areas must never be indexed.
  const privateTreeFamilies = [
    "login", "register", "forgot-password", "password-reset", "otp",
    "dashboard", "orders", "appointments", "chat", "notifications", "health",
    "prescriptions", "reminders", "profile", "wishlist", "wallet", "reports",
    "programs", "returns", "support", "family", "offers",
    "emergency", "cart", "settings", "home-care", "insurance",
  ];
  // Private leaf paths under otherwise public trees (a prefix disallow would
  // also block their public siblings, so they are listed exactly).
  const privateLeafSuffixes = [
    "/diagnostics", // index requires auth; labs/radiology/packages below stay crawlable
    "/nursing/visits", // bookings require auth; /nursing/catalog stays crawlable
    "/consultations/share-report",
    "/consultations/video-call",
  ];
  // Public children below the auth-gated /diagnostics index must stay crawlable.
  const publicExplicitAllows = surfaceLocales.flatMap((locale) =>
    // the public home-care service pages sit under the private /home-care tree
    ["/diagnostics/labs", "/diagnostics/radiology", "/diagnostics/packages", "/home-care/services/"].map((path) => `/${locale}${path}`),
  );

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", ...publicExplicitAllows],
        disallow: [
          "/api/",
          ...surfaceLocales.flatMap((locale) => [
            ...privateTreeFamilies.map((route) => `/${locale}/${route}`),
            ...privateLeafSuffixes.map((suffix) => `/${locale}${suffix}`),
          ]),
        ],
      },
      // R56 AI discovery: known AI assistants/crawlers get the SAME public
      // surface (never the private trees). Explicit entry so AI bots do not
      // have to infer permissions from the wildcard rule.
      {
        userAgent: AI_CRAWLERS,
        allow: ["/", "/llms.txt", ...publicExplicitAllows],
        disallow: [
          "/api/",
          ...surfaceLocales.flatMap((locale) => [
            ...privateTreeFamilies.map((route) => `/${locale}/${route}`),
            ...privateLeafSuffixes.map((suffix) => `/${locale}${suffix}`),
          ]),
        ],
      },
    ],
    sitemap: `${surface?.origin ?? siteOrigin()}/sitemap.xml`,
  };
}
