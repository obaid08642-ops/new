import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames } from "@/lib/auth/cookies";
import { setSessionCookies } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { assertSameOrigin } from "@/lib/api/csrf";

function tokenPair(data: unknown) {
  const parsed = z.object({ token: z.object({ accessToken: z.string().min(1), refreshToken: z.string().min(1) }) }).passthrough().safeParse(data);
  return parsed.success ? parsed.data.token : null;
}

const bodySchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(20),
  password: z.string().min(6).max(128),
  email: z.string().trim().email().max(320).optional(),
  // SEC-3b: ownership proof for the claimed phone (and email, when claimed) — the 6-digit code
  // POST /api/auth/send-otp issued for that identifier. The backend verifies it inline and
  // answers 400 otp_required without it; never make this optional server-side.
  otp: z.string().trim().regex(/^\d{6}$/).optional(),
}).strict();

/** Converts the current guest session into a full account (zero-loss merge server-side). */
export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const input = bodySchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "invalid_convert_payload" }, { status: 400 });
  const store = await cookies(); const accessToken = store.get(authCookieNames.access)?.value;
  if (!accessToken) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const deviceId = store.get(authCookieNames.device)?.value;
  const upstream = await callPatientApi("/auth/convert-guest", {
    method: "POST",
    headers: { "content-type": "application/json", ...(deviceId ? { "x-device-id": deviceId } : {}) },
    body: JSON.stringify(input.data),
  }, accessToken);
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    // Name the one refusal the form acts on (wrong/expired/missing code: ask for a new one).
    // boundedUpstreamError drops lowercase codes, so map it explicitly instead of widening it.
    const named = data && typeof data === "object" ? (data as { message?: unknown; code?: unknown }) : {};
    if (named.message === "otp_required" || named.code === "otp_required") {
      return NextResponse.json({ message: "otp_required", code: "otp_required" }, { status: 400, headers: { "cache-control": "no-store" } });
    }
    return boundedUpstreamError(data, "guest_convert_failed", upstream.status);
  }
  const tokens = tokenPair(data);
  if (!tokens) return NextResponse.json({ message: "unexpected_auth_response" }, { status: 502 });
  const response = NextResponse.json({ authenticated: true, guest: false }, { status: upstream.status });
  setSessionCookies(response, tokens, deviceId || crypto.randomUUID());
  return response;
}
