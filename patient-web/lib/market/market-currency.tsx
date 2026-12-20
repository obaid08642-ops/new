"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { SA_MARKET_DEFAULTS } from "@/lib/market/market-defaults-data";

/**
 * The resolved market's currency code for client components (EGP in Egypt, SAR in the
 * launch market), so a price drawn in the browser follows the visitor's market instead
 * of defaulting to the launch currency (the #3045 follow-up).
 *
 * The layout seeds it with the shared, credential-free market read (lib/market/
 * market-shared.ts): the root layout reads no cookie and no header, so cached HTML
 * stays the same for everyone (F82-3). After mount the browser asks the BFF once for
 * THIS visitor's market (explicit choice > account > trusted IP > default, resolved
 * by the backend; the BFF forwards the choice cookie) and the currency follows it.
 * Any failure keeps the seeded value, so rendering never depends on the answer.
 * Server components do not use this: they pass the currency they resolved
 * (getMarketConfig / getSharedMarketConfig) to formatPrice directly.
 */
const MarketCurrencyContext = createContext<string>(SA_MARKET_DEFAULTS.currency.code);

/** The currency code of a GET /config/market answer, or null when it carries none we can trust. */
export function currencyFromMarketPayload(raw: unknown): string | null {
  const code = (raw as { currency?: { code?: unknown } } | null)?.currency?.code;
  return typeof code === "string" && /^[A-Z]{3}$/.test(code) ? code : null;
}

export function MarketCurrencyProvider({ initial, children }: { initial: string; children: ReactNode }) {
  const [currency, setCurrency] = useState(initial);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/patient/config/market", { headers: { Accept: "application/json" }, credentials: "same-origin", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        const code = currencyFromMarketPayload(body);
        if (code) setCurrency(code);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return <MarketCurrencyContext.Provider value={currency}>{children}</MarketCurrencyContext.Provider>;
}

/** The resolved market's currency code, for formatPrice/money/moneyText in client components. */
export function useMarketCurrency(): string {
  return useContext(MarketCurrencyContext);
}
