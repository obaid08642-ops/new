import { z } from "zod";

/**
 * The currencies a market can be configured with — a mirror of the backend's
 * ONE currency table (`backend/src/common/currency.ts`, `CURRENCY_EXPONENTS`):
 * the market-configuration validator refuses any code outside that table, so
 * the currency of a payment-capabilities response is always one of these.
 * The BFF capability schemas used to pin `z.literal("SAR")`, which made every
 * non-SAR market's capabilities response fail validation with a 502 (re-audit
 * F-10). Validating against the market table keeps the fail-closed behaviour —
 * a code outside the table is not a market currency and is still rejected —
 * without pinning one market's currency.
 */
export const MARKET_CURRENCIES = ["SAR", "EGP", "AED", "USD", "EUR", "JOD", "BHD", "KWD", "OMR", "JPY"] as const;
export const marketCurrencySchema = z.enum(MARKET_CURRENCIES);
