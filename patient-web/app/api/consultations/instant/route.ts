import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames, setSessionCookies } from "@/lib/auth/cookies";
import { refreshSession } from "@/lib/auth/refresh-session";
import { assertSameOrigin } from "@/lib/api/csrf";
import { callPatientApi } from "@/lib/api/upstream";

// the patient agreed to the refund policy before the request is sent (the backend refuses without it; an explicit false is never accepted)
const schema = z.object({ specialty: z.string().min(1).max(120), mode: z.enum(["video", "audio"]), doctor_id: z.string().min(1).max(128).optional(), refund_policy_accepted: z.literal(true), refund_policy_hash: z.string().regex(/^[a-f0-9]{64}$/).optional() });

/** POST /consultations/instant: sends the request to the doctor the patient chose (doctor_id) or, for old clients, broadcasts it. The 409 no-doctor answer keeps its earliest_slot. */
export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "invalid_instant_payload" }, { status: 400 });
  const token = (await cookies()).get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const attempt = (bearer: string) => callPatientApi("/consultations/instant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input.data) }, bearer);
  let upstream = await attempt(token);
  // A lapsed access cookie mid-flow is not a failed request (W-47): refresh once and retry with the
  // rotated pair, like the /api/patient proxy does.
  let rotated: Awaited<ReturnType<typeof refreshSession>> = null;
  if (upstream.status === 401) {
    rotated = await refreshSession();
    if (rotated) upstream = await attempt(rotated.tokens.accessToken);
  }
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
    const message = typeof o.message === "string" && o.message.length <= 160 ? o.message : "instant_failed";
    const error = NextResponse.json(o.earliest_slot && typeof o.earliest_slot === "object" ? { message, earliest_slot: o.earliest_slot } : { message }, { status: upstream.status });
    if (rotated) setSessionCookies(error, rotated.tokens, rotated.deviceId);
    return error;
  }
  const response = NextResponse.json(data, { status: upstream.status, headers: { "cache-control": "no-store" } });
  if (rotated) setSessionCookies(response, rotated.tokens, rotated.deviceId);
  return response;
}
