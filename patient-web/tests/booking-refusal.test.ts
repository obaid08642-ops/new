import { describe, expect, it } from "vitest";
import { bookingRefusalMessage } from "@/components-next/booking-flow";

const t = (key: string) => key;

describe("bookingRefusalMessage (audit6 W-22)", () => {
  it("maps the backend refusal vocabulary to locale keys", () => {
    expect(bookingRefusalMessage(t, { message: "slot_already_booked" })).toBe("slotTaken");
    expect(bookingRefusalMessage(t, { message: "slot_already_booked_or_conflicts_with_buffer" })).toBe("slotTaken");
    expect(bookingRefusalMessage(t, { message: "slot_taken" })).toBe("slotTaken");
    expect(bookingRefusalMessage(t, { message: "NO_INSURANCE_POLICY" })).toBe("insuranceNotReady");
    expect(bookingRefusalMessage(t, { message: "doctor_license_expired" })).toBe("doctorUnavailable");
    expect(bookingRefusalMessage(t, { message: "booking_declined_by_provider" })).toBe("bookingDeclined");
    expect(bookingRefusalMessage(t, { message: "kill_switch_off:appointments" })).toBe("serviceUnavailable");
    expect(bookingRefusalMessage(t, { code: "kill_switch_off", message: "kill_switch_off:appointments" })).toBe("serviceUnavailable");
    expect(bookingRefusalMessage(t, { message: "payment_method_insurance_not_allowed_for_online_consultation" })).toBe("paymentMethodNotAllowed");
    expect(bookingRefusalMessage(t, { message: "slot_start must be in the future" })).toBe("slotInPast");
  });

  it("returns null for an unrecognised refusal so the caller uses the generic text", () => {
    expect(bookingRefusalMessage(t, { message: "some_unmapped_reason" })).toBeNull();
    expect(bookingRefusalMessage(t, null)).toBeNull();
    expect(bookingRefusalMessage(t, undefined)).toBeNull();
    expect(bookingRefusalMessage(t, {})).toBeNull();
  });
});
