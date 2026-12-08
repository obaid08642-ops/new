import { describe, expect, it } from "vitest";
import {
  isAllowedPatientApiPath,
  isAllowedPatientApiRequest,
} from "./patient-allowlist";

describe("patient API allowlist", () => {
  it("allows only the documented order reads needed by the browser BFF", () => {
    expect(isAllowedPatientApiPath("/orders/mine")).toBe(true);
    expect(isAllowedPatientApiPath("/prescriptions/mine")).toBe(true);
    expect(isAllowedPatientApiPath("/prescriptions/active")).toBe(true);
    expect(isAllowedPatientApiPath("/prescriptions/91047ef2-ad36-422a-a184-629693e7c729")).toBe(true);
    expect(
      isAllowedPatientApiPath("/orders/91047ef2-ad36-422a-a184-629693e7c729")
    ).toBe(true);
    expect(isAllowedPatientApiPath("/patient/pharmacy/orders")).toBe(true);
    expect(isAllowedPatientApiPath(`/patient/pharmacy/orders/${"91047ef2-ad36-422a-a184-629693e7c729"}`)).toBe(true);
    expect(isAllowedPatientApiPath(`/orders/${"91047ef2-ad36-422a-a184-629693e7c729"}/tracking`)).toBe(true);
    expect(isAllowedPatientApiPath("/cart")).toBe(true);
    // issue 554: the server cart checkout is not a web call any more (the cart is local-first; only sending the order needs the backend)
    expect(isAllowedPatientApiPath("/cart/checkout")).toBe(false);
    expect(isAllowedPatientApiPath("/care/appointments/123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(isAllowedPatientApiPath("/cart/prescription")).toBe(true);
    expect(isAllowedPatientApiPath("/nursing/visits")).toBe(true);
    expect(isAllowedPatientApiPath("/nursing/visits/91047ef2-ad36-422a-a184-629693e7c729")).toBe(true);
    expect(isAllowedPatientApiPath("/nursing/visits/91047ef2-ad36-422a-a184-629693e7c729/tracking")).toBe(true);
    expect(isAllowedPatientApiPath("/health/vitals-log")).toBe(true);
    expect(isAllowedPatientApiPath("/users/me/profile")).toBe(true);
    expect(isAllowedPatientApiPath("/users/me/notification-settings")).toBe(true);
    expect(isAllowedPatientApiPath("/notifications/unread-count")).toBe(true);
    expect(isAllowedPatientApiPath("/users/me/wishlist")).toBe(true);
    expect(isAllowedPatientApiPath("/payments/pharmacy/91047ef2-ad36-422a-a184-629693e7c729/capabilities")).toBe(true);
    expect(isAllowedPatientApiPath("/pharmacy/chat/threads?order_id=91047ef2-ad36-422a-a184-629693e7c729")).toBe(true);
    expect(isAllowedPatientApiPath("/pharmacy/chat/threads/91047ef2-ad36-422a-a184-629693e7c729/messages")).toBe(true);
    expect(isAllowedPatientApiPath("/chat/threads/91047ef2-ad36-422a-a184-629693e7c729/permissions")).toBe(true);
    expect(isAllowedPatientApiPath("/chat/threads/not-a-uuid/permissions")).toBe(false);
    expect(isAllowedPatientApiRequest("/chat/threads/91047ef2-ad36-422a-a184-629693e7c729/permissions", "POST")).toBe(false);
    expect(isAllowedPatientApiPath("/medical-profile")).toBe(false);
  });

  it("allows only governed pharmacy writes and rejects administrative, provider, or unlisted writes", () => {
    expect(isAllowedPatientApiPath("/admin/users")).toBe(false);
    expect(isAllowedPatientApiPath("/provider/queue")).toBe(false);
    // Q59: my medicine suggestions — read own change requests, propose a new medicine, answer a clarification request
    expect(isAllowedPatientApiPath("/medicines/my-change-requests")).toBe(true);
    expect(isAllowedPatientApiRequest("/medicines/suggest-new-item", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/medicines/change-requests/91047ef2-ad36-422a-a184-629693e7c729/respond", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/medicines/change-requests/91047ef2-ad36-422a-a184-629693e7c729/respond", "GET")).toBe(false);
    expect(isAllowedPatientApiRequest("/medicines/admin/change-requests/x/needs-info", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/orders/mine", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/orders/mine", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/patient/pharmacy/orders", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/prescriptions/upload", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/ai/prescription-ocr", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/patient/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729", "PATCH")).toBe(true);
    expect(isAllowedPatientApiRequest("/patient/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729/submit", "POST")).toBe(true);
    // the web checkout broadcast must use the /patient/pharmacy prefix; the bare path is not served
    expect(isAllowedPatientApiRequest("/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729/submit", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/labs/bookings/91047ef2-ad36-422a-a184-629693e7c729/items/svc_cbc-1/opt-in-cash", "PATCH")).toBe(true);
    expect(isAllowedPatientApiRequest("/labs/bookings/91047ef2-ad36-422a-a184-629693e7c729/cancel", "POST")).toBe(true);
    // the doctor did not come
    expect(isAllowedPatientApiRequest("/care/appointments/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90/provider-no-show", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/care/appointments/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90/provider-no-show", "GET")).toBe(false);
    expect(isAllowedPatientApiRequest("/care/appointments/not-an-id/provider-no-show", "POST")).toBe(false);
    // PT-08: the patient's medical reports (list, one, PDF), read only; the doctor's routes are not reachable from here
    expect(isAllowedPatientApiRequest("/care/sick-leaves", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/care/sick-leaves/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/care/sick-leaves/MED-2026-000001/pdf", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/care/sick-leaves/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90", "DELETE")).toBe(false);
    expect(isAllowedPatientApiRequest("/provider/sick-leaves", "GET")).toBe(false);
    // PT-54: hide / show again a finished visit
    expect(isAllowedPatientApiRequest("/unified-bookings/consultation/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90/hide", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/unified-bookings/lab/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90/unhide", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/unified-bookings/consultation/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90/hide", "GET")).toBe(false);
    expect(isAllowedPatientApiRequest("/unified-bookings/other/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90/hide", "POST")).toBe(false);
    // PT-03: a guardian lists, adds and removes a dependant
    expect(isAllowedPatientApiRequest("/family/dependants", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/family/dependants", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/family/dependants/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90", "DELETE")).toBe(true);
    expect(isAllowedPatientApiRequest("/family/dependants/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90", "PATCH")).toBe(false);
    expect(isAllowedPatientApiRequest("/family/dependants/../my-group", "DELETE")).toBe(false);
    // PT-09: the lab report file of a booking is read through the BFF (the results tab's PDF link), and only read
    expect(isAllowedPatientApiRequest("/labs/bookings/91047ef2-ad36-422a-a184-629693e7c729/reports/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/labs/bookings/91047ef2-ad36-422a-a184-629693e7c729/reports/5b1f3a2c-1d4e-4c7a-9a55-0e2f6d7c8b90", "DELETE")).toBe(false);
    expect(isAllowedPatientApiRequest("/labs/bookings/91047ef2-ad36-422a-a184-629693e7c729/reports/../cancel", "GET")).toBe(false);
    expect(isAllowedPatientApiRequest("/radiology/bookings/91047ef2-ad36-422a-a184-629693e7c729/cancel", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/radiology/bookings/91047ef2-ad36-422a-a184-629693e7c729/state", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/patient/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729/offers/91047ef2-ad36-422a-a184-629693e7c729/select", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/patient/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729/insurance/co-pay/accept", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/patient/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729/payment", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/payments/intent/pharmacy/91047ef2-ad36-422a-a184-629693e7c729", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/payments/refund/91047ef2-ad36-422a-a184-629693e7c729", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/pharmacy/chat/threads/91047ef2-ad36-422a-a184-629693e7c729/accept-substitute/81047ef2-ad36-422a-a184-629693e7c729", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/pharmacy/chat/threads/91047ef2-ad36-422a-a184-629693e7c729/archive", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/orders/91047ef2-ad36-422a-a184-629693e7c729/tracking", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/cart", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/cart/lines/line-1", "PATCH")).toBe(false);
    expect(isAllowedPatientApiRequest("/cart/clear", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/nursing/visits", "POST")).toBe(false);
    expect(isAllowedPatientApiRequest("/health/vitals-log", "POST")).toBe(false);
    expect(isAllowedPatientApiPath("/health/vitals-log?limit=10")).toBe(false);
    expect(isAllowedPatientApiRequest("/users/me/profile", "PATCH")).toBe(true);
    // audit6 W-15: the display profile (PATCH /users/me) is proxiable — the language sync writes there
    expect(isAllowedPatientApiRequest("/users/me", "PATCH")).toBe(true);
    expect(isAllowedPatientApiRequest("/users/me", "DELETE")).toBe(false);
    expect(isAllowedPatientApiRequest("/users/me/notification-settings", "POST")).toBe(false);
    expect(isAllowedPatientApiPath("/nursing/visits?limit=10")).toBe(false);
    expect(isAllowedPatientApiRequest("/users/me/wishlist", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/users/me/wishlist/med-1", "POST")).toBe(true);
    expect(isAllowedPatientApiRequest("/users/me/wishlist/med-1", "GET")).toBe(false);
    expect(isAllowedPatientApiRequest("/users/me/wishlist/med-1", "DELETE")).toBe(false);
  });

  it("fails closed for malformed or nested order identifiers", () => {
    expect(isAllowedPatientApiPath("/orders/not-an-id")).toBe(false);
    expect(
      isAllowedPatientApiPath(
        "/orders/91047ef2-ad36-422a-a184-629693e7c729/items"
      )
    ).toBe(false);
    expect(isAllowedPatientApiPath("/orders/../admin/users")).toBe(false);
    expect(isAllowedPatientApiPath("/orders/%2e%2e/admin/users")).toBe(false);
    expect(isAllowedPatientApiPath("/patient/pharmacy/orders/not-an-id")).toBe(false);
    expect(isAllowedPatientApiPath("/patient/pharmacy/orders/91047ef2-ad36-422a-a184-629693e7c729/items")).toBe(false);
    expect(isAllowedPatientApiPath("/orders/91047ef2-ad36-422a-a184-629693e7c729/tracking/messages")).toBe(false);
    expect(isAllowedPatientApiPath("/cart/lines")).toBe(false);
    expect(isAllowedPatientApiPath("/users/me/wishlist/../admin")).toBe(false);
    expect(isAllowedPatientApiPath("/cart/checkout/payment")).toBe(false);
  });

  it("does not widen the browser surface through method casing or writes", () => {
    expect(isAllowedPatientApiRequest("/orders/mine", "get")).toBe(false);
    expect(isAllowedPatientApiRequest("/orders/mine", "PUT")).toBe(false);
    expect(
      isAllowedPatientApiRequest(
        "/orders/91047ef2-ad36-422a-a184-629693e7c729",
        "DELETE"
      )
    ).toBe(false);
  });
});

describe("patient allowlist: the delivery address picker", () => {
  const address = "91047ef2-ad36-422a-a184-629693e7c729";
  it("lets the patient change one of their own saved addresses (to make it the default), and nothing wider", () => {
    expect(isAllowedPatientApiRequest(`/users/me/addresses/${address}`, "PATCH")).toBe(true);
    expect(isAllowedPatientApiRequest("/users/me/addresses", "PATCH")).toBe(false);
    expect(isAllowedPatientApiRequest(`/users/me/addresses/${address}/x`, "PATCH")).toBe(false);
    expect(isAllowedPatientApiRequest(`/users/me/addresses/${address}`, "PUT")).toBe(false);
    expect(isAllowedPatientApiRequest("/users/me/profile/addresses", "PATCH")).toBe(false);
  });
});

describe("patient allowlist: providers map (render test finding)", () => {
  it("allows the map page to read nearby providers, read-only", async () => {
    const { isAllowedPatientApiRequest } = await import("./patient-allowlist");
    expect(isAllowedPatientApiRequest("/providers/map", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/providers/map", "POST")).toBe(false);
  });
});

describe("patient allowlist: refund policy summary", () => {
  it("allows only the per-service summary read", async () => {
    const { isAllowedPatientApiRequest } = await import("./patient-allowlist");
    expect(isAllowedPatientApiRequest("/refund-policy/summary?service=lab", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/refund-policy/summary?service=other", "GET")).toBe(false);
    expect(isAllowedPatientApiRequest("/refund-policy/summary?service=lab", "POST")).toBe(false);
  });
});

describe("patient allowlist: national ID for the medical report", () => {
  it("allows reading the status and saving the number, nothing else on that path", async () => {
    const { isAllowedPatientApiRequest } = await import("./patient-allowlist");
    expect(isAllowedPatientApiRequest("/care/sick-leaves/national-id", "GET")).toBe(true);
    expect(isAllowedPatientApiRequest("/care/sick-leaves/national-id", "PUT")).toBe(true);
    expect(isAllowedPatientApiRequest("/care/sick-leaves/national-id", "DELETE")).toBe(false);
    expect(isAllowedPatientApiRequest("/care/sick-leaves/abc12345/national-id", "PUT")).toBe(false);
  });
});
