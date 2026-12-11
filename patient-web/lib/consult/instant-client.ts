import { parseAvailableDoctors, parseEarliestSlot, parseInstant, type AvailableDoctor, type Instant } from "./instant";

export class InstantApiError extends Error {
  constructor(public readonly code: string, public readonly status: number, public readonly earliestSlot: { doctorId: string | null; startsAt: string } | null = null) { super(code); }
}

async function call(url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new InstantApiError("network", 0);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 429) throw new InstantApiError("too_many_requests", 429);
  if (!res.ok) {
    const o = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    throw new InstantApiError(typeof o.message === "string" ? o.message : "request_failed", res.status, parseEarliestSlot(o.earliest_slot));
  }
  return data;
}

async function instant(url: string, init?: RequestInit): Promise<Instant> {
  const i = parseInstant(await call(url, init));
  if (!i) throw new InstantApiError("bad_answer", 502);
  return i;
}

/** GET /consultations/instant/available: licensed/approved doctors online now in the patient's market. */
export async function fetchAvailableDoctors(specialty: string, mode: "video" | "audio", signal?: AbortSignal): Promise<AvailableDoctor[]> {
  const q = new URLSearchParams({ specialty, mode });
  return parseAvailableDoctors(await call(`/api/consultations/instant/available?${q}`, { signal }));
}

/** POST /consultations/instant with the doctor the patient chose. With a booking, the result is attached first. */
export async function startInstant(body: { specialty: string; mode: "video" | "audio"; doctor_id?: string; refund_policy_accepted: true; refund_policy_hash?: string }, bookingId?: string | null): Promise<Instant> {
  if (bookingId) await call(`/api/ordering/bookings/${encodeURIComponent(bookingId)}/discuss`, { method: "POST", body: "{}" });
  return instant("/api/consultations/instant", { method: "POST", body: JSON.stringify(body) });
}
export const readInstant = (id: string, signal?: AbortSignal) => instant(`/api/consultations/instant/${encodeURIComponent(id)}`, { signal });
export const cancelInstant = (id: string) => instant(`/api/consultations/instant/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" });
/** Answer an expired request's fallback offer: book the offered earliest slot, or choose the refund path. */
export const chooseFallback = (id: string, choice: "earliest_slot" | "refund") => instant(`/api/consultations/instant/${encodeURIComponent(id)}/fallback`, { method: "POST", body: JSON.stringify({ choice }) });
