import { z } from "zod";
import type { MarketClientConfig } from "@/lib/market/market-defaults-data";

/**
 * Server-side validation of a GET /config/market answer. The plain type, the
 * launch-market defaults and the day/hour helpers live in
 * market-defaults-data.ts (no zod there: client screens reach the defaults
 * through format-price/market-currency and zod must never enter a client
 * bundle). They are re-exported here so existing server readers keep one
 * import; anything a browser can reach imports the data module directly.
 */
export { SA_MARKET_DEFAULTS, marketDay, marketHour, type MarketClientConfig } from "@/lib/market/market-defaults-data";

/** What the backend's GET /config/market answers (the client view of the server-resolved market). */
const schema = z.object({
  market_id: z.string().min(2),
  country: z.string().min(2),
  config_version: z.number(),
  currency: z.object({ code: z.string().regex(/^[A-Z]{3}$/), exponent: z.number().int().min(0).max(4) }),
  timezone: z.string().min(1),
  locales: z.object({ default: z.string(), enabled: z.array(z.string()) }),
  weekend: z.array(z.string()),
  phone: z.object({ default_dial: z.string(), national_number_pattern: z.string(), trunk_prefix: z.string(), national_length: z.number() }),
  emergency_numbers: z.object({ ambulance: z.string() }),
  address_template: z.object({ id: z.string(), fields: z.array(z.object({ key: z.string(), required: z.boolean(), pattern: z.string().optional() })), verification: z.string().nullable() }),
  operated_by: z.string().nullable(),
  // EG-4: served markets for the country picker + how the market was resolved.
  // Optional with launch-market defaults so an older backend answer still parses.
  available_markets: z.array(z.object({ market_id: z.string().min(2), country: z.string().min(2) })).default([{ market_id: "SA", country: "SA" }]),
  resolution_source: z.enum(["default", "header", "choice", "account", "ip"]).default("default"),
});

export function parseMarketConfig(raw: unknown): MarketClientConfig | null {
  const r = schema.safeParse(raw);
  if (!r.success) return null;
  const data: MarketClientConfig = r.data;
  return data;
}
