import { describe, expect, it } from "vitest";
import { marketChoiceFromCookieHeader, parseMarketChoice } from "./market-choice";
import { chooseLocaleForMarket } from "@/lib/i18n/device-locale";
import { parseMarketConfig, SA_MARKET_DEFAULTS } from "./market-defaults";

/** EG-4 web negative controls: only an explicit valid choice is ever forwarded. */
describe("market choice parsing", () => {
  it("accepts an ISO2 choice, normalised", () => {
    expect(parseMarketChoice("eg")).toBe("EG");
    expect(parseMarketChoice(" SA ")).toBe("SA");
  });
  it("rejects malformed/absent choices (no hint is sent, server resolves account/IP/default)", () => {
    for (const v of [null, undefined, "", "EGY", "E1", "e g", 42]) expect(parseMarketChoice(v)).toBeNull();
  });
  it("reads the choice cookie and ignores other cookies", () => {
    expect(marketChoiceFromCookieHeader("nabd.theme=dark; nabd.market=EG; x=1")).toBe("EG");
    expect(marketChoiceFromCookieHeader("nabd.theme=dark")).toBeNull();
    expect(marketChoiceFromCookieHeader("nabd.market=EGY")).toBeNull();
    expect(marketChoiceFromCookieHeader(null)).toBeNull();
  });
});

describe("Egypt language: device ar/en, manual choice inside the market", () => {
  it("an Urdu device in Egypt gets English, never Urdu", () => {
    expect(chooseLocaleForMarket("EG", undefined, "ur-PK,ur;q=0.9")).toBe("en");
  });
  it("an Arabic device in Egypt gets Arabic; English device gets English", () => {
    expect(chooseLocaleForMarket("EG", undefined, "ar-EG,ar;q=0.9,en;q=0.8")).toBe("ar");
    expect(chooseLocaleForMarket("EG", undefined, "en-US,en;q=0.9")).toBe("en");
  });
  it("a remembered in-market choice wins; an out-of-market remembered choice does not pin Egypt", () => {
    expect(chooseLocaleForMarket("EG", "en", "ar-EG")).toBe("en");
    expect(chooseLocaleForMarket("EG", "ur", "ar-EG")).toBe("ar");
  });
  it("no market choice: Saudi behaviour unchanged (all six device languages)", () => {
    expect(chooseLocaleForMarket(null, undefined, "ur-PK")).toBe("ur");
    expect(chooseLocaleForMarket("SA", undefined, "ur-PK")).toBe("ur");
    expect(chooseLocaleForMarket(null, undefined, null)).toBe("ar");
  });
});

describe("market config answer (EG-4 fields)", () => {
  it("parses available markets + resolution source; older answers default to SA-only", () => {
    const eg = parseMarketConfig({
      ...SA_MARKET_DEFAULTS, market_id: "EG", country: "EG",
      available_markets: [{ market_id: "SA", country: "SA" }, { market_id: "EG", country: "EG" }],
      resolution_source: "account",
    });
    expect(eg?.available_markets.map((m) => m.market_id)).toEqual(["SA", "EG"]);
    expect(eg?.resolution_source).toBe("account");
    const { available_markets: _a, resolution_source: _r, ...old } = SA_MARKET_DEFAULTS;
    const parsedOld = parseMarketConfig(old);
    expect(parsedOld?.available_markets).toEqual([{ market_id: "SA", country: "SA" }]);
    expect(parsedOld?.resolution_source).toBe("default");
  });
});
