import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ call: vi.fn(), cookies: { get: vi.fn() } }));
vi.mock("@/lib/api/upstream", () => ({ callPatientApi: state.call }));
vi.mock("next/headers", () => ({ cookies: async () => state.cookies }));

import { POST } from "./cancel/route";
import { PATCH } from "./reschedule/route";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const ctx = { params: Promise.resolve({ bookingId: ID }) };
const post = (body: unknown, key?: string) => new Request(`https://web.test/api/nursing/bookings/${ID}/cancel`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) });
const patch = (body: unknown, key?: string) => new Request(`https://web.test/api/nursing/bookings/${ID}/reschedule`, { method: "PATCH", headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) });

describe("nursing visit cancel/reschedule BFF (audit5 F-06)", () => {
  beforeEach(() => {
    state.call.mockReset();
    state.cookies.get.mockImplementation((name: string) => (name === "nabd_access" ? { value: "server-access" } : undefined));
  });

  it("cancel proxies to the unified nursing cancel with the reason and the caller's key", async () => {
    state.call.mockResolvedValue(new Response(JSON.stringify({ id: ID }), { status: 200 }));
    const res = await POST(post({ reason: "ارتباط طارئ" }, "k".repeat(20)), ctx);
    expect(res.status).toBe(200);
    expect(state.call.mock.calls[0][0]).toBe(`/unified-bookings/nursing/${ID}/cancel`);
    expect(state.call.mock.calls[0][1].headers["idempotency-key"]).toBe("k".repeat(20));
    expect(JSON.parse(state.call.mock.calls[0][1].body)).toEqual({ reason: "ارتباط طارئ" });
  });

  it("cancel without an idempotency key is refused before anything is sent", async () => {
    expect((await POST(post({ reason: "x" }), ctx)).status).toBe(400);
    expect(state.call).not.toHaveBeenCalled();
  });

  it("reschedule proxies the new time to the unified nursing reschedule", async () => {
    state.call.mockResolvedValue(new Response(JSON.stringify({ id: ID }), { status: 200 }));
    const at = new Date(Date.now() + 2 * 24 * 3600_000).toISOString();
    const res = await PATCH(patch({ scheduled_at: at }, "k".repeat(20)), ctx);
    expect(res.status).toBe(200);
    expect(state.call.mock.calls[0][0]).toBe(`/unified-bookings/nursing/${ID}/reschedule`);
    expect(JSON.parse(state.call.mock.calls[0][1].body)).toEqual({ scheduled_at: at });
  });

  it("reschedule without a valid scheduled_at is refused before anything is sent", async () => {
    expect((await PATCH(patch({ scheduled_at: "not-a-date" }, "k".repeat(20)), ctx)).status).toBe(400);
    expect(state.call).not.toHaveBeenCalled();
  });

  it("a non-uuid booking id is a 404 on both routes", async () => {
    const bad = { params: Promise.resolve({ bookingId: "not-an-id" }) };
    expect((await POST(post({}, "k".repeat(20)), bad)).status).toBe(404);
    expect((await PATCH(patch({ scheduled_at: new Date().toISOString() }, "k".repeat(20)), bad)).status).toBe(404);
    expect(state.call).not.toHaveBeenCalled();
  });
});
