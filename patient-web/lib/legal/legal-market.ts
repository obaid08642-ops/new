import { cookies } from "next/headers";
import { MARKET_CHOICE_COOKIE, parseMarketChoice } from "@/lib/market/market-choice";

/**
 * The market whose legal texts this visitor must see: their explicit country choice, and only that (the same signal
 * the BFF forwards as `x-market`, lib/market/market-choice.ts). Read from the cookie, never from the backend, so the
 * scoping still holds while the legal service is down - that outage is exactly when the embedded launch-market
 * fallback would otherwise leak to another market. No choice: `null`, the shared launch-market read, unchanged.
 * Outside a request scope (tests, static generation) there is no choice to read.
 */
export async function readLegalMarketChoice(): Promise<string | null> {
  try {
    const store = await cookies();
    return parseMarketChoice(store.get(MARKET_CHOICE_COOKIE)?.value);
  } catch {
    return null;
  }
}
