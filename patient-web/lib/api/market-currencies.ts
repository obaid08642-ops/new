/**
 * The currencies a market can be configured with — a mirror of the backend's
 * ONE currency table (`backend/src/common/currency.ts`, `CURRENCY_EXPONENTS`):
 * the market-configuration validator refuses any code outside that table, so
 * the currency of a payment-capabilities response is always one of these.
 * Kept zod-free so client components can validate a capabilities answer
 * against the same table the BFF schemas use (FP-B-11).
 */
export const MARKET_CURRENCIES = ["SAR", "EGP", "AED", "USD", "EUR", "JOD", "BHD", "KWD", "OMR", "JPY"] as const;
export type MarketCurrency = (typeof MARKET_CURRENCIES)[number];
export const isMarketCurrency = (value: unknown): value is MarketCurrency =>
  typeof value === "string" && (MARKET_CURRENCIES as readonly string[]).includes(value);
