import { describe, expect, it } from "vitest";
import { capabilitiesFrom } from "./payment-state";

const orderId = "91047ef2-ad36-422a-a184-629693e7c729";
const ok = (currency: string) => ({
  booking_id: orderId,
  amount: 42.5,
  currency,
  methods: [{ id: "card" }, { id: "card" }, { id: "cash" }],
});

describe("FP-B-11 payment capabilities currency", () => {
  it("accepts a non-SAR market currency and keeps it for display", () => {
    expect(capabilitiesFrom(200, ok("EGP"), orderId)).toEqual({
      status: "ok",
      amount: 42.5,
      currency: "EGP",
      methods: ["card"],
    });
  });

  it("rejects a currency outside the market table instead of guessing a label", () => {
    expect(capabilitiesFrom(200, ok("XXX"), orderId)).toEqual({ status: "error" });
    expect(capabilitiesFrom(200, ok("sar"), orderId)).toEqual({ status: "error" });
  });

  it("still rejects a mismatched booking and a non-positive amount", () => {
    expect(capabilitiesFrom(200, ok("SAR"), "other-order")).toEqual({ status: "error" });
    expect(capabilitiesFrom(200, { ...ok("SAR"), amount: 0 }, orderId)).toEqual({ status: "error" });
  });
});
