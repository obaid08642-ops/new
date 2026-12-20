import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ forwardedFor: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(state.forwardedFor ? { "x-forwarded-for": state.forwardedFor } : {}),
}));

import { callPatientApi } from "./upstream";

describe("callPatientApi forwards the proven client IP (SEC-5 F6)", () => {
  afterEach(() => { vi.unstubAllGlobals(); state.forwardedFor = null; });

  it("sends only the trusted-hop client address, dropping a caller-supplied forwarding header", async () => {
    state.forwardedFor = "1.2.3.4, 203.0.113.7, 198.51.100.9";
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await callPatientApi("/auth/otp/request", { method: "POST", headers: { "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6" }, body: "{}" });
    const sent = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(sent.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(sent.get("x-real-ip")).toBeNull();
  });

  it("sends no forwarding header when the chain cannot prove the client", async () => {
    state.forwardedFor = "203.0.113.7";
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await callPatientApi("/auth/login", { method: "POST", body: "{}" });
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("x-forwarded-for")).toBeNull();
  });
});
