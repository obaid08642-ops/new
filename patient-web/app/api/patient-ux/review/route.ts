import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authCookieNames, setSessionCookies } from "@/lib/auth/cookies";
import { refreshSession } from "@/lib/auth/refresh-session";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { assertSameOrigin } from "@/lib/api/csrf";

/**
 * Post a patient-ux review. The Bearer credential is the ACCESS token only (W-11): the previous version
 * forwarded the first non-empty auth cookie — the refresh token, or even the device UUID, once the access
 * cookie had lapsed — and the review silently 401'd for exactly the users in the refresh window. This route
 * now follows the session probe's pattern: refresh first when the access cookie is gone, retry once on a
 * 401 with a rotated pair, and set the rotated cookies on the response.
 */
export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const jar = await cookies();
  let token = jar.get(authCookieNames.access)?.value ?? null;
  let rotated: Awaited<ReturnType<typeof refreshSession>> = null;
  if (!token) {
    rotated = await refreshSession();
    token = rotated?.tokens.accessToken ?? null;
  }
  if (!token) return NextResponse.json({ message: "unauthorized" }, { status: 401 });
  const body = await request.text();
  const idem = request.headers.get("idempotency-key") ?? "";
  const init = {
    method: "POST",
    headers: { "content-type": "application/json", ...(idem ? { "idempotency-key": idem } : {}) },
    body,
  };
  let res = await callPatientApi("/patient-ux/review", init, token);
  if (res.status === 401 && !rotated) {
    rotated = await refreshSession();
    if (rotated) res = await callPatientApi("/patient-ux/review", init, rotated.tokens.accessToken);
  }
  // Errors are re-emitted bounded, not verbatim (audit6 W-40): only a ≤160-char message
  // and a whitelisted code reach the browser. Successes pass through as before.
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const bounded = boundedUpstreamError(data, "review_failed", res.status);
    if (rotated) setSessionCookies(bounded, rotated.tokens, rotated.deviceId);
    return bounded;
  }
  const text = await res.text();
  const response = new NextResponse(text, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
  if (rotated) setSessionCookies(response, rotated.tokens, rotated.deviceId);
  return response;
}
