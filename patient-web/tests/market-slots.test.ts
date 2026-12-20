import { describe, expect, it } from "vitest";
import { formatNextSlot } from "../lib/format-slot";
import { marketDayKey, marketNoon, riyadhDayKey, riyadhNoon } from "../lib/time/riyadh";
import { dayKey, slotText } from "../lib/ordering/schedule";

// A-46 (finding F-7, client half): slot text and picker days take the market zone the server resolved
// (getMarketConfig), not a fixed +3. Africa/Cairo is the fixture: UTC+2 in winter, UTC+3 in summer.
describe("market zone slot rendering (A-46)", () => {
  it("formatNextSlot renders the same instant differently per market zone", () => {
    // 00:30 on 15 Jan in winter Cairo (UTC+2); 01:30 in Riyadh — the same calendar day in both.
    const now = new Date("2026-01-14T22:30:00Z");
    // 06:30 UTC is 08:30 in Cairo and 09:30 in Riyadh.
    expect(formatNextSlot("2026-01-15T06:30:00Z", "en", now, "Africa/Cairo")).toBe("today 8:30 AM");
    expect(formatNextSlot("2026-01-15T06:30:00Z", "en", now)).toBe("today 9:30 AM");
    expect(formatNextSlot("2026-01-15T06:30:00Z", "en", now, "Asia/Riyadh")).toBe("today 9:30 AM");
  });

  it("the picker day key follows the market zone (winter Cairo turns at 22:00 UTC)", () => {
    expect(dayKey("2026-01-15T21:30:00Z", "Africa/Cairo")).toBe("2026-01-15");
    expect(dayKey("2026-01-15T21:30:00Z")).toBe("2026-01-16");
    expect(marketDayKey("2026-01-15T22:00:00Z", "Africa/Cairo")).toBe("2026-01-16");
    expect(marketDayKey("2026-07-15T21:00:00Z", "Africa/Cairo")).toBe("2026-07-16");
  });

  it("slotText shows the provider hour in the market zone", () => {
    expect(slotText("en", "2026-01-15T06:30:00Z", "Africa/Cairo")).toBe("8:30 AM");
    expect(slotText("en", "2026-01-15T06:30:00Z")).toBe("9:30 AM");
  });

  it("the launch instance stays identical to the Riyadh helpers", () => {
    expect(marketDayKey("2026-11-16T21:00:00Z", "Asia/Riyadh")).toBe(riyadhDayKey("2026-11-16T21:00:00Z"));
    expect(marketNoon("2026-11-17", "Asia/Riyadh").toISOString()).toBe(riyadhNoon("2026-11-17").toISOString());
    expect(marketNoon("2026-01-15", "Africa/Cairo").toISOString()).toBe("2026-01-15T10:00:00.000Z");
  });
});
