import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ callPatientApi: vi.fn(), access: "guest-access-token" as string | undefined }));
vi.mock("@/lib/api/upstream", () => ({ callPatientApi: (...a: unknown[]) => state.callPatientApi(...a) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => name === "nabd_access" && state.access ? { value: state.access }
      : name === "nabd_device" ? { value: "device-0001" } : undefined,
  }),
}));

import { POST } from "./route";

const jsonRequest = (body: unknown) => new Request("https://web.test/api/auth/convert-guest", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const claim = { full_name: "Patient Example", phone: "+966509999999", password: "StrongPass123!" };

describe("POST /api/auth/convert-guest (SEC-3b OTP proof)", () => {
  beforeEach(() => { state.callPatientApi.mockReset(); state.access = "guest-access-token"; });

  it("forwards the inline code with the guest session and sets the new session cookies", async () => {
    state.callPatientApi.mockResolvedValueOnce(new Response(
      JSON.stringify({ user: { id: "u1", is_guest: false }, token: { accessToken: "a", refreshToken: "r" } }), { status: 201 }));
    const response = await POST(jsonRequest({ ...claim, otp: "482913" }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ authenticated: true, guest: false });
    expect(state.callPatientApi).toHaveBeenCalledWith("/auth/convert-guest", expect.objectContaining({
      body: JSON.stringify({ ...claim, otp: "482913" }),
    }), "guest-access-token");
    expect(response.headers.getSetCookie().join("\n")).toMatch(/HttpOnly/i);
  });

  it("names otp_required when the backend refuses the proof, so the form asks for a new code", async () => {
    state.callPatientApi.mockResolvedValueOnce(new Response(
      JSON.stringify({ message: "otp_required", code: "otp_required", statusCode: 400 }), { status: 400 }));
    const response = await POST(jsonRequest({ ...claim, otp: "000000" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "otp_required", code: "otp_required" });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("refuses a malformed code before it reaches the backend", async () => {
    expect((await POST(jsonRequest({ ...claim, otp: "12345" }))).status).toBe(400);
    expect((await POST(jsonRequest({ ...claim, otp: "abcdef" }))).status).toBe(400);
    expect(state.callPatientApi).not.toHaveBeenCalled();
  });

  it("still requires the guest session", async () => {
    state.access = undefined;
    expect((await POST(jsonRequest({ ...claim, otp: "482913" }))).status).toBe(401);
    expect(state.callPatientApi).not.toHaveBeenCalled();
  });
});
