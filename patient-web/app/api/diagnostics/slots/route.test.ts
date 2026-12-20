import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ callPatientApi: vi.fn() }));
vi.mock("@/lib/api/upstream", () => ({ callPatientApi: state.callPatientApi }));

import { GET } from "./route";

const req = (qs: string) => new Request(`http://x/api/diagnostics/slots?${qs}`);
const slotsPayload = { date: "2030-01-06", slots: [{ start: "2030-01-06T06:00:00.000Z", end: "2030-01-06T06:30:00.000Z", label: "09:00", available: true }] };

describe("GET /api/diagnostics/slots (W-18)", () => {
  beforeEach(() => state.callPatientApi.mockReset());

  it("forwards a lab day to the labs service and returns its slots", async () => {
    state.callPatientApi.mockResolvedValue(new Response(JSON.stringify(slotsPayload), { status: 200 }));
    const res = await GET(req("provider=lab-1&kind=lab&date=2030-01-06"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(slotsPayload);
    expect(state.callPatientApi).toHaveBeenCalledWith("/labs/providers/lab-1/slots?date=2030-01-06", { method: "GET" });
  });

  it("forwards a radiology day to the radiology service", async () => {
    state.callPatientApi.mockResolvedValue(new Response(JSON.stringify(slotsPayload), { status: 200 }));
    await GET(req("provider=rad-1&kind=radiology&date=2030-01-06"));
    expect(state.callPatientApi).toHaveBeenCalledWith("/radiology/providers/rad-1/slots?date=2030-01-06", { method: "GET" });
  });

  it("rejects a malformed query without calling upstream", async () => {
    const res = await GET(req("provider=lab-1&kind=lab&date=06-01-2030"));
    expect(res.status).toBe(400);
    expect(state.callPatientApi).not.toHaveBeenCalled();
  });

  it("passes an upstream failure status through as slots_unavailable", async () => {
    state.callPatientApi.mockResolvedValue(new Response("{}", { status: 404 }));
    const res = await GET(req("provider=nope&kind=lab&date=2030-01-06"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ message: "slots_unavailable" });
  });
});
