import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames, setSessionCookies } from "@/lib/auth/cookies";
import { refreshSession } from "@/lib/auth/refresh-session";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rule";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { assertSameOrigin } from "@/lib/api/csrf";

const bodySchema = z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(MIN_PASSWORD_LENGTH).max(200) }).strict();
const tokensSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) });

/**
 * POST /users/me/change-password. The backend ends the other sessions and answers with a fresh token pair for this one;
 * the pair replaces the cookies, so the person stays signed in on this browser.
 *
 * A lapsed access cookie is not a wrong password (W-33): the route first trades the refresh cookie for a
 * new pair and retries once, like the session probe. Only when the refresh is refused too is the answer
 * `session_expired`, so the form can say the session ended instead of blaming the current password. A 401
 * on a live (or freshly rotated) session is the backend's password verdict and passes through untouched.
 */
export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const input = bodySchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "invalid_password_payload" }, { status: 400 });
  const store = await cookies();
  const token = store.get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "session_expired" }, { status: 401 });
  const deviceId = store.get(authCookieNames.device)?.value;
  const attempt = (bearer: string) => callPatientApi("/users/me/change-password", {
    method: "POST",
    headers: { "content-type": "application/json", ...(deviceId ? { "x-device-id": deviceId } : {}) },
    body: JSON.stringify(input.data),
    cache: "no-store",
  }, bearer);
  let upstream = await attempt(token);
  let rotated: Awaited<ReturnType<typeof refreshSession>> = null;
  if (upstream.status === 401) {
    rotated = await refreshSession();
    if (!rotated) return NextResponse.json({ message: "session_expired" }, { status: 401 });
    upstream = await attempt(rotated.tokens.accessToken);
  }
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const error = boundedUpstreamError(data, "password_change_failed", upstream.status);
    if (rotated) setSessionCookies(error, rotated.tokens, rotated.deviceId);
    return error;
  }
  const response = NextResponse.json({ changed: true }, { headers: { "cache-control": "no-store" } });
  const tokens = tokensSchema.safeParse(data);
  if (tokens.success) setSessionCookies(response, { accessToken: tokens.data.access_token, refreshToken: tokens.data.refresh_token }, deviceId || crypto.randomUUID());
  else if (rotated) setSessionCookies(response, rotated.tokens, rotated.deviceId);
  return response;
}
