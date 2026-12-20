import { NextResponse } from "next/server";
import { z } from "zod";
import { callPatientApi } from "@/lib/api/upstream";

const querySchema = z.object({
  provider: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  kind: z.enum(["lab", "radiology"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const slotsSchema = z.object({
  slots: z.array(z.object({
    start: z.string(),
    end: z.string(),
    label: z.string(),
    available: z.boolean(),
  }).passthrough()),
  reason: z.string().optional(),
}).passthrough();

/** Briefly shared, like the doctor slots route: the same provider day is asked by many visitors; a booked slot disappears within the minute. */
const SLOTS_CACHE = "public, max-age=0, s-maxage=20, stale-while-revalidate=20";

/**
 * The diagnostics checkout's real appointment times (W-18): the backend labs/radiology services own the
 * provider's schedule and capacity (GET /labs|radiology/providers/:id/slots, @Public). Free slots are
 * public (no patient data), so no cookie is read or sent — booking stays signed-in.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    provider: url.searchParams.get("provider"),
    kind: url.searchParams.get("kind"),
    date: url.searchParams.get("date"),
  });
  if (!parsed.success) return NextResponse.json({ message: "invalid_slots_query" }, { status: 400 });
  const base = parsed.data.kind === "radiology" ? "radiology" : "labs";
  const upstream = await callPatientApi(`/${base}/providers/${encodeURIComponent(parsed.data.provider)}/slots?date=${parsed.data.date}`, { method: "GET" });
  if (!upstream.ok) return NextResponse.json({ message: "slots_unavailable" }, { status: upstream.status });
  const data = await upstream.json().catch(() => null);
  const result = slotsSchema.safeParse(data);
  if (!result.success) return NextResponse.json({ message: "unexpected_slots_response" }, { status: 502 });
  return NextResponse.json(result.data, { headers: { "cache-control": SLOTS_CACHE } });
}
