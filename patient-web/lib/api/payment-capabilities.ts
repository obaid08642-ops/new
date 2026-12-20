import { z } from "zod";
import { MARKET_CURRENCIES } from "./market-currencies";

/**
 * The BFF capability schemas used to pin `z.literal("SAR")`, which made every
 * non-SAR market's capabilities response fail validation with a 502 (re-audit
 * F-10). Validating against the market table (`market-currencies.ts`, the
 * mirror of the backend's ONE currency table) keeps the fail-closed
 * behaviour — a code outside the table is not a market currency and is still
 * rejected — without pinning one market's currency.
 */
export { MARKET_CURRENCIES };
export const marketCurrencySchema = z.enum(MARKET_CURRENCIES);
