import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/auth/refresh-session", () => ({ refreshSession: state.refresh }));

import { GET } from "./route";

const req = (qs: string) => new Request(`http://x/api/auth/resume?${qs}`);

describe("GET /api/auth/resume (W-07)", () => {
  beforeEach(() => state.refresh.mockReset());

  it("rotates the session, sets the new cookies and returns to the requested page", async () => {
    state.refresh.mockResolvedValue({ tokens: { accessToken: "fresh", refreshToken: "fresh-r" }, deviceId: "dev-1" });
    const res = await GET(req("next=%2Far%2Fsettings"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://x/ar/settings");
    expect(res.headers.get("set-cookie")).toContain("nabd_access=fresh");
  });

  it("sends a refused refresh to login with the return path kept", async () => {
    state.refresh.mockResolvedValue(null);
    const res = await GET(req("next=%2Fen%2Ffamily"));
    expect(res.status).toBe(307);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("/en/login");
    expect(location).toContain("next=%2Fen%2Ffamily");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("never honours an off-site or auth-page return path", async () => {
    state.refresh.mockResolvedValue(null);
    const res = await GET(req("next=https%3A%2F%2Fevil.example%2F"));
    expect(res.headers.get("location")).toContain("/ar/login");
    expect(res.headers.get("location")).not.toContain("evil.example");
  });
});
