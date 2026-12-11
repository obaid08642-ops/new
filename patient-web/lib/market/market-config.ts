import { cookies } from "next/headers";
import { patientApiUrl } from "@/lib/api/upstream";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { authCookieNames } from "@/lib/auth/cookies";
import { MARKET_CHOICE_COOKIE, parseMarketChoice } from "@/lib/market/market-choice";
import { parseMarketConfig, SA_MARKET_DEFAULTS, type MarketClientConfig } from "@/lib/market/market-defaults";

export type { MarketClientConfig };

/**
 * Server-side read of the market resolved for THIS visitor (EG-4): the explicit
 * country choice rides as the x-market hint and a signed-in visitor's token rides
 * along so the backend can apply choice > account > trusted IP > Egypt default.
 * With neither, the answer is the shared launch-market read cached for 60 s; with
 * either, the answer is personal and never enters the shared data cache.
 * Any failure returns the launch-market defaults, so rendering never depends on it.
 */
export async function getMarketConfig(): Promise<MarketClientConfig> {
  try {
    let choice: string | null = null;
    let token: string | undefined;
    try {
      const store = await cookies();
      choice = parseMarketChoice(store.get(MARKET_CHOICE_COOKIE)?.value);
      token = store.get(authCookieNames.access)?.value;
    } catch {
      // Outside a request scope (tests, static generation): the shared read.
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (choice) headers["x-market"] = choice;
    if (token) headers.Authorization = `Bearer ${token}`;
    const personal = Boolean(choice || token);
    const res = await fetch(patientApiUrl("/config/market"), {
      headers,
      ...(personal ? { cache: "no-store" as const } : { next: { revalidate: 60 } }),
      signal: publicReadSignal(),
    });
    if (!res.ok) return SA_MARKET_DEFAULTS;
    return parseMarketConfig(await res.json().catch(() => null)) ?? SA_MARKET_DEFAULTS;
  } catch {
    return SA_MARKET_DEFAULTS;
  }
}
