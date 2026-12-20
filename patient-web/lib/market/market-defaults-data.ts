/**
 * The market config's plain data and type, with NO zod in this module.
 *
 * Client screens reach the launch-market defaults through lib/format-price.ts
 * and lib/market/market-currency.tsx, and zod must never enter a client
 * bundle: it probes for eval, which the page's CSP reports as a violation on
 * every page that loads it (pinned by tests/pharmacy-rx.test.tsx, "client
 * bundles of the Batch 1b screens"). The zod schema that validates a backend
 * answer lives in market-defaults.ts, which re-exports everything here for
 * the server-side readers; anything a browser can reach imports this file.
 */

/** What the backend's GET /config/market answers (the client view of the server-resolved market). */
export type MarketClientConfig = {
  market_id: string;
  country: string;
  config_version: number;
  currency: { code: string; exponent: number };
  timezone: string;
  locales: { default: string; enabled: string[] };
  weekend: string[];
  phone: { default_dial: string; national_number_pattern: string; trunk_prefix: string; national_length: number };
  emergency_numbers: { ambulance: string };
  address_template: {
    id: string;
    fields: { key: string; required: boolean; pattern?: string }[];
    verification: string | null;
  };
  operated_by: string | null;
  // EG-4: served markets for the country picker + how the market was resolved.
  // Optional with launch-market defaults so an older backend answer still parses
  // (the schema in market-defaults.ts fills both in).
  available_markets: { market_id: string; country: string }[];
  resolution_source: "default" | "header" | "choice" | "account" | "ip";
};

/**
 * The launch market, used when the backend cannot answer (the same behaviour the site always had: no outage turns a page into an error because of a time zone).
 * `market-config.test.ts` pins every value against what the Saudi site hard-wired before this file existed.
 */
export const SA_MARKET_DEFAULTS: MarketClientConfig = {
  market_id: "SA",
  country: "SA",
  config_version: 1,
  currency: { code: "SAR", exponent: 2 },
  timezone: "Asia/Riyadh",
  locales: { default: "ar", enabled: ["ar", "en", "ur", "hi", "bn", "fil"] },
  weekend: ["friday", "saturday"],
  phone: { default_dial: "+966", national_number_pattern: "^5\\d{8}$", trunk_prefix: "0", national_length: 9 },
  emergency_numbers: { ambulance: "997" },
  address_template: {
    id: "sa-short-address",
    fields: [
      { key: "short_address", required: false, pattern: "^[A-Za-z]{4}\\d{4}$" },
      { key: "city", required: true },
      { key: "district", required: true },
      { key: "street", required: true },
      { key: "building_number", required: false },
      { key: "postal_code", required: false },
      { key: "landmark", required: false },
    ],
    verification: "sa-national-address",
  },
  operated_by: null,
  available_markets: [{ market_id: "SA", country: "SA" }],
  resolution_source: "default",
};

/** The calendar day (YYYY-MM-DD) of an instant in the market's own time zone. */
export function marketDay(timeZone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** The hour 0-23 of an instant in the market's own time zone. */
export function marketHour(timeZone: string, at: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(at));
}
