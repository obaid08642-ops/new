/**
 * Prices and numbers for the pharmacy screens, through the locale's own formatter (owner rule 2026-10-06): never a
 * hand-built "24.50 SAR". The currency is the caller's (the resolved market's / the API's); the launch market (SAR) is only the default for a caller with no market context yet.
 * The amount and the currency come apart because the design's cards draw them in two sizes (canvas/PharmacyHub).
 *
 * Urdu (owner, 2026-10-10, issue 1093): Intl writes the riyal as the code "SAR" in Urdu, so Urdu uses the symbol "ر.س"
 * after the amount, like Arabic and like the Urdu strings of the message files. Every other language is unchanged.
 */
import { SA_MARKET_DEFAULTS } from "@/lib/market/market-defaults-data";

export const URDU_RIYAL_SYMBOL = "ر.س";

const isUrdu = (locale: string) => locale === "ur" || locale.startsWith("ur-");

export function formatPrice(locale: string, value: number, currencyCode: string | undefined = SA_MARKET_DEFAULTS.currency.code): { amount: string; currency: string; text: string } {
  const code = currencyCode && /^[A-Z]{3}$/.test(currencyCode) ? currencyCode : SA_MARKET_DEFAULTS.currency.code;
  if (isUrdu(locale) && code === "SAR") {
    const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    return { amount, currency: URDU_RIYAL_SYMBOL, text: `${amount} ${URDU_RIYAL_SYMBOL}` };
  }
  const nf = new Intl.NumberFormat(locale, { style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const parts = nf.formatToParts(value);
  const amount = parts.filter((p) => p.type !== "currency" && p.type !== "literal").map((p) => p.value).join("");
  const currency = parts.filter((p) => p.type === "currency").map((p) => p.value).join("").trim();
  return { amount, currency, text: nf.format(value) };
}

export function formatNumber(locale: string, value: number): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** A calendar year in the locale's digits without a thousands separator (2010, not 2,010). */
export function formatYear(locale: string, value: number): string {
  return new Intl.NumberFormat(locale, { useGrouping: false }).format(value);
}
