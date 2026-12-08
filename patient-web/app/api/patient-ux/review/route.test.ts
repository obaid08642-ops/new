import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ jar: new Map<string, string>(), callPatientApi: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (state.jar.has(name) ? { value: state.jar.get(name) } : undefined) }),
}));
vi.mock("@/lib/api/upstream", () => ({ callPatientApi: state.callPatientApi }));

import { POST } from "./route";

const req = () => new Request("http://x/api/patient-ux/review", { method: "POST", body: JSON.stringify({ stars: 5 }) });

describe("POST /api/patient-ux/review token selection (W-11)", () => {
  beforeEach(() => { state.jar.clear(); state.callPatientApi.mockReset(); });

  it("forwards the access cookie as the Bearer token", async () => {
    state.jar.set("nabd_access", "access-1");
    state.jar.set("nabd_refresh", "refresh-1");
    state.callPatientApi.mockResolvedValue(new Response("{}", { status: 200 }));
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(state.callPatientApi).toHaveBeenCalledWith("/patient-ux/review", expect.anything(), "access-1");
  });

  it("refreshes when the access cookie has lapsed — never sends the refresh token or device id as Bearer", async () => {
    state.jar.set("nabd_refresh", "refresh-1");
    state.jar.set("nabd_device", "device-1");
    state.callPatientApi.mockImplementation(async (path: string, _init: unknown, token?: string) => {
      if (path === "/auth/refresh") return new Response(JSON.stringify({ accessToken: "fresh", refreshToken: "fresh-r" }), { status: 200 });
      return token === "fresh" ? new Response("{}", { status: 200 }) : new Response("{}", { status: 401 });
    });
    const res = await POST(req());
    expect(res.status).toBe(200);
    const bearers = state.callPatientApi.mock.calls.filter((c) => c[0] === "/patient-ux/review").map((c) => c[2]);
    expect(bearers).toEqual(["fresh"]);
    expect(res.headers.get("set-cookie")).toContain("nabd_access=fresh");
  });

  it("answers 401 with no session at all and calls nothing upstream", async () => {
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect(state.callPatientApi).not.toHaveBeenCalled();
  });
});
