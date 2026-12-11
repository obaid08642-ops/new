import { beforeEach, describe, expect, it, vi } from "vitest";

const callPatientApi = vi.fn();
vi.mock("@/lib/api/upstream", () => ({ callPatientApi: (...a: unknown[]) => callPatientApi(...a) }));

import { POST } from "./route";

const jsonRequest = (body: unknown) => new Request("https://web.test/api/auth/send-otp", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const upstream = (body: unknown, status = 201) => new Response(JSON.stringify(body), { status });

describe("POST /api/auth/send-otp (SEC-3b convert-guest code request)", () => {
  beforeEach(() => { callPatientApi.mockReset(); });

  it("forwards a phone claim with purpose register and returns only the bounded success", async () => {
    callPatientApi.mockResolvedValueOnce(upstream({ ok: true, channel: "email" }));
    const response = await POST(jsonRequest({ phone: "+966509999999", purpose: "register" }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true });
    expect(callPatientApi).toHaveBeenCalledWith("/auth/send-otp", expect.objectContaining({
      body: JSON.stringify({ phone: "+966509999999", purpose: "register" }),
    }));
  });

  it("still forwards the email claim it always accepted", async () => {
    callPatientApi.mockResolvedValueOnce(upstream({ ok: true }));
    const response = await POST(jsonRequest({ email: "Patient@Example.com", purpose: "register" }));
    expect(response.status).toBe(201);
    expect(callPatientApi).toHaveBeenCalledWith("/auth/send-otp", expect.objectContaining({
      body: JSON.stringify({ email: "patient@example.com", purpose: "register" }),
    }));
  });

  it("refuses both identifiers at once, a missing purpose, and any other purpose", async () => {
    expect((await POST(jsonRequest({ phone: "+966509999999", email: "a@b.co", purpose: "register" }))).status).toBe(400);
    expect((await POST(jsonRequest({ phone: "+966509999999" }))).status).toBe(400);
    expect((await POST(jsonRequest({ phone: "+966509999999", purpose: "login" }))).status).toBe(400);
    expect((await POST(jsonRequest({ phone: "not-a-phone", purpose: "register" }))).status).toBe(400);
    expect(callPatientApi).not.toHaveBeenCalled();
  });

  it("names otp_no_channel and identifier_already_registered for the form, nothing else", async () => {
    callPatientApi.mockResolvedValueOnce(upstream({ message: "otp_no_channel", code: "otp_no_channel" }, 503));
    const noChannel = await POST(jsonRequest({ phone: "+966509999999", purpose: "register" }));
    expect(noChannel.status).toBe(503);
    expect(await noChannel.json()).toEqual({ message: "otp_no_channel", code: "otp_no_channel" });

    callPatientApi.mockResolvedValueOnce(upstream({ message: "identifier_already_registered", code: "identifier_already_registered" }, 409));
    const conflict = await POST(jsonRequest({ phone: "+966509999999", purpose: "register" }));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ message: "identifier_already_registered", code: "identifier_already_registered" });

    callPatientApi.mockResolvedValueOnce(upstream({ message: "internal detail" }, 500));
    const generic = await POST(jsonRequest({ phone: "+966509999999", purpose: "register" }));
    expect(generic.status).toBe(500);
    expect(await generic.json()).toEqual({ message: "registration_otp_failed" });
  });
});
