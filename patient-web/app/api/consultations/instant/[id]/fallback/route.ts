import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames } from "@/lib/auth/cookies";
import { assertSameOrigin } from "@/lib/api/csrf";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { callPatientApi } from "@/lib/api/upstream";

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const bodySchema = z.object({ choice: z.enum(["earliest_slot", "refund"]) });

/** POST /consultations/instant/:id/fallback — the patient's answer to an expired request's fallback offer
 *  (book the offered earliest slot, or the refund path; 409s: instant_fallback_unavailable /
 *  instant_fallback_already_chosen / instant_already_accepted). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const { id } = await context.params;
  if (!ID.test(id)) return NextResponse.json({ message: "instant_request_not_found" }, { status: 404 });
  const input = bodySchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "instant_fallback_choice_invalid" }, { status: 400 });
  const token = (await cookies()).get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const upstream = await callPatientApi(`/consultations/instant/${encodeURIComponent(id)}/fallback`, { method: "POST", body: JSON.stringify(input.data) }, token);
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) return boundedUpstreamError(data, "instant_failed", upstream.status);
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
