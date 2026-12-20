import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { cancelRefund } from "@/lib/consult/cancel-refund";
import { assertSameOrigin } from "@/lib/api/csrf";

type Context = { params: Promise<{ appointmentId: string }> };
const idSchema = z.string().uuid();
const bodySchema = z.object({ reason: z.string().trim().max(500).optional() });

export async function POST(request: Request, context: Context) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const { appointmentId } = await context.params;
  if (!idSchema.safeParse(appointmentId).success) return NextResponse.json({ message: "resource_not_found" }, { status: 404 });
  const key = request.headers.get("idempotency-key")?.trim() || "";
  if (key.length < 16 || key.length > 128) return NextResponse.json({ message: "idempotency_key_required" }, { status: 400 });
  const input = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!input.success) return NextResponse.json({ message: "invalid_cancel_payload" }, { status: 400 });
  const store = await cookies(); const token = store.get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const upstream = await callPatientApi(`/unified-bookings/consultation/${appointmentId}/cancel`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(input.data) }, token);
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) return boundedUpstreamError(data, "cancel_failed", upstream.status);
  // journeys#44: the refund the cancellation computed, only when the server sent one
  const refund = cancelRefund(data);
  return NextResponse.json(refund ? { ok: true, refund } : { ok: true }, { status: upstream.status, headers: { "cache-control": "no-store" } });
}

