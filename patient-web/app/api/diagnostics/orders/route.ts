import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames, setSessionCookies } from "@/lib/auth/cookies";
import { refreshSession } from "@/lib/auth/refresh-session";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { assertSameOrigin } from "@/lib/api/csrf";

// R63: the diagnostics checkout posts here (F74 parent order). The route did not exist, so no lab/radiology
// order could be placed from the website. Shape mirrors the backend CreateDiagnosticOrderDto.
const bodySchema = z.object({
  lines: z.array(z.object({
    kind: z.enum(["lab", "radiology"]),
    service_id: z.string().min(1).max(128),
    provider_account_id: z.string().min(1).max(128).optional(),
  }).strict()).min(1).max(50),
  scheduled_at: z.string().datetime().optional(),
  location_type: z.enum(["home", "facility"]).optional(),
  payment_method: z.enum(["cash", "card", "insurance"]).optional(),
  // the patient agreed to the refund policy before the order (the backend refuses without it; an explicit false is never accepted)
  refund_policy_accepted: z.literal(true),
  // the hash of the policy text the screen showed: the server refuses a table that changed since (409 refund_policy_changed)
  refund_policy_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const key = request.headers.get("idempotency-key")?.trim() || "";
  if (key.length < 16 || key.length > 128) return NextResponse.json({ message: "idempotency_key_required" }, { status: 400 });
  const input = bodySchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "invalid_diagnostics_order" }, { status: 400 });
  const store = await cookies();
  const token = store.get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const attempt = (bearer: string) => callPatientApi("/unified-bookings/diagnostics/orders", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify(input.data),
  }, bearer);
  let upstream = await attempt(token);
  // A lapsed access cookie mid-flow is not a failed order (W-47): refresh once and retry with the
  // rotated pair — the same idempotency key makes the retry safe — like the /api/patient proxy does.
  let rotated: Awaited<ReturnType<typeof refreshSession>> = null;
  if (upstream.status === 401) {
    rotated = await refreshSession();
    if (rotated) upstream = await attempt(rotated.tokens.accessToken);
  }
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const error = boundedUpstreamError(data, "diagnostics_order_failed", upstream.status);
    if (rotated) setSessionCookies(error, rotated.tokens, rotated.deviceId);
    return error;
  }
  const response = NextResponse.json(data ?? {}, { status: upstream.status, headers: { "cache-control": "no-store" } });
  if (rotated) setSessionCookies(response, rotated.tokens, rotated.deviceId);
  return response;
}
