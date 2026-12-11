import { describe, expect, it } from "vitest";
import { currencyFromMarketPayload } from "./market-context";
import { formatPrice } from "@/lib/format-price";

/** Web market-context wiring: an Egypt-resolved market must price in EGP, never the launch SAR. */
describe("currencyFromMarketPayload", () => {
  it("reads EGP from an Egypt market answer and prices with it", () => {
    const code = currencyFromMarketPayload({ market_id: "EG", currency: { code: "EGP", exponent: 2 } });
    expect(code).toBe("EGP");
    expect(formatPrice("en", 24.5, code ?? undefined).text).toMatch(/EGP/);
    expect(formatPrice("en", 24.5, code ?? undefined).text).not.toMatch(/SAR/);
  });
  it("reads SAR from the launch market answer (unchanged)", () => {
    expect(currencyFromMarketPayload({ market_id: "SA", currency: { code: "SAR", exponent: 2 } })).toBe("SAR");
  });
  it("rejects malformed answers so the launch default stands", () => {
    for (const raw of [null, undefined, {}, { currency: {} }, { currency: { code: "egp" } }, { currency: { code: "EG" } }, { currency: { code: 42 } }]) {
      expect(currencyFromMarketPayload(raw)).toBeNull();
    }
    expect(formatPrice("en", 24.5, undefined).text).toMatch(/SAR/);
  });
});
