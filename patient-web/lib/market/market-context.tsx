"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { SA_MARKET_DEFAULTS } from "@/lib/market/market-defaults";

/**
 * The resolved market's currency for client components (Egypt EGP, launch market SAR).
 * The layout cannot read the visitor's market without making every page dynamic (F82-3:
 * the page HTML is the same for everyone and is cached), so the browser asks the BFF
 * once after mount - the same route the country picker reads, resolved by the backend
 * as explicit choice > account > trusted IP > default. Until it answers (and if it
 * never does) prices draw in the launch currency, exactly as they did before; server
 * components pass their own resolved currency as a prop instead of using this.
 */
const MarketCurrencyContext = createContext<string>(SA_MARKET_DEFAULTS.currency.code);

/** The currency code of a GET /config/market answer, or null when it carries none we can trust. */
export function currencyFromMarketPayload(raw: unknown): string | null {
  const code = (raw as { currency?: { code?: unknown } } | null)?.currency?.code;
  return typeof code === "string" && /^[A-Z]{3}$/.test(code) ? code : null;
}

export function MarketProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrency] = useState(SA_MARKET_DEFAULTS.currency.code);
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

/** The resolved market's currency code for formatPrice/moneyText; the launch currency until the market answers. */
export function useMarketCurrency(): string {
  return useContext(MarketCurrencyContext);
}
