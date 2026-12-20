import { describe, expect, it } from "vitest";
import { currencyFromMarketPayload } from "./market-currency";
import { formatPrice } from "@/lib/format-price";

describe("currencyFromMarketPayload", () => {
  it("reads the resolved market's currency code", () => {
    expect(currencyFromMarketPayload({ currency: { code: "EGP", exponent: 2 } })).toBe("EGP");
    expect(currencyFromMarketPayload({ currency: { code: "SAR", exponent: 2 } })).toBe("SAR");
  });

  it("rejects anything that is not a currency code", () => {
    for (const raw of [null, undefined, {}, { currency: {} }, { currency: { code: "egp" } }, { currency: { code: "EG" } }, { currency: { code: 42 } }]) {
      expect(currencyFromMarketPayload(raw)).toBeNull();
    }
  });

  it("the code it returns is the one formatPrice draws (Egypt is not SAR)", () => {
    const code = currencyFromMarketPayload({ currency: { code: "EGP", exponent: 2 } });
    expect(formatPrice("en", 24.5, code ?? undefined).text).toMatch(/EGP/);
    expect(formatPrice("en", 24.5, code ?? undefined).text).not.toMatch(/SAR/);
  });
});
