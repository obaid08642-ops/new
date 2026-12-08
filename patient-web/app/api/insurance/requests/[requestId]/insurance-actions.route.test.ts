import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = new Map<string, { value: string }>();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => cookieStore.get(name) }) }));
const callPatientApi = vi.fn();
vi.mock("@/lib/api/upstream", () => ({ callPatientApi: (...args: unknown[]) => callPatientApi(...args) }));

import { POST as appeal } from "./appeal/route";
import { POST as resubmit } from "./resubmit/route";
import { POST as cancel } from "./cancel/route";
import { authCookieNames } from "@/lib/auth/cookies";

const ID = "33333333-3333-4333-8333-333333333333";
const ctx = { params: Promise.resolve({ requestId: ID }) };
const post = (body?: unknown) => new Request(`http://localhost/api/insurance/requests/${ID}/x`, { method: "POST", headers: { "idempotency-key": "web-insurance-action-0001", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const upstreamJson = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe("insurance action BFF routes (audit5 F-01)", () => {
  beforeEach(() => {
    callPatientApi.mockReset();
    cookieStore.clear();
    cookieStore.set(authCookieNames.access, { value: "token-1" });
  });

  it("appeal: a missing reason is refused before any upstream call", async () => {
    const res = await appeal(post({ reason: "  " }), ctx);
    expect(res.status).toBe(400);
    expect(callPatientApi).not.toHaveBeenCalled();
  });

  it("appeal: forwards the trimmed reason and returns the appeal-pending request", async () => {
    callPatientApi.mockResolvedValue(upstreamJson(201, { id: ID, state: "APPEAL_PENDING", appeal: { reason: "Necessary" } }));
    const res = await appeal(post({ reason: "  Necessary " }), ctx);
    expect(res.status).toBe(200);
    const [path, init] = callPatientApi.mock.calls[0];
    expect(path).toBe(`/insurance/requests/${ID}/appeal`);
    expect(JSON.parse(init.body)).toEqual({ reason: "Necessary" });
    expect((await res.json()).state).toBe("APPEAL_PENDING");
  });

  it("resubmit: returns the request back in provider review", async () => {
    callPatientApi.mockResolvedValue(upstreamJson(201, { id: ID, state: "PENDING_PROVIDER_REVIEW", resubmission_count: 1 }));
    const res = await resubmit(post(), ctx);
    expect(res.status).toBe(200);
    expect(callPatientApi.mock.calls[0][0]).toBe(`/insurance/requests/${ID}/resubmit`);
    expect((await res.json()).state).toBe("PENDING_PROVIDER_REVIEW");
  });

  it("cancel: an upstream refusal stays bounded; a success answers ok", async () => {
    callPatientApi.mockResolvedValue(upstreamJson(400, { message: "cannot cancel after payment" }));
    expect((await cancel(post(), ctx)).status).toBe(400);
    callPatientApi.mockResolvedValue(upstreamJson(201, { ok: true }));
    const res = await cancel(post(), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("no session cookie: 401 and no upstream call", async () => {
    cookieStore.clear();
    const res = await appeal(post({ reason: "Necessary" }), ctx);
    expect(res.status).toBe(401);
    expect(callPatientApi).not.toHaveBeenCalled();
  });
});
