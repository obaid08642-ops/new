import { patientApiUrl } from "@/lib/api/patient-api-url";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { parseMarketConfig, SA_MARKET_DEFAULTS, type MarketClientConfig } from "@/lib/market/market-defaults";


/**
 * The shared, credential-free market read: no cookie, no token, no `x-market` hint, so the
 * backend answers with the default market and the answer is the same for every visitor.
 * That is what lets the static/ISR public pages import it (tests/static-public-pages.test.ts
 * pins that nothing a static page imports reads request data) - the personal resolution
 * (explicit choice > account > trusted IP) lives in lib/market/market-config.ts and is only
 * for dynamic pages. Cached for 60 s, the home page's revalidate window; any failure returns
 * the launch-market defaults, so rendering never depends on it.
 */
export async function getSharedMarketConfig(): Promise<MarketClientConfig> {
  try {
    const res = await fetch(patientApiUrl("/config/market"), {
      headers: { Accept: "application/json" },
      next: { revalidate: 60 },
      signal: publicReadSignal(),
    });
    if (!res.ok) return SA_MARKET_DEFAULTS;
    return parseMarketConfig(await res.json().catch(() => null)) ?? SA_MARKET_DEFAULTS;
  } catch {
    return SA_MARKET_DEFAULTS;
  }
}
