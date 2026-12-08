import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookies } from "@/lib/auth/cookies";
import { isNonPatientRole, wrongAppResponse } from "@/lib/auth/wrong-app";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { guestMergeHeaders } from "@/lib/auth/guest-merge";
import { assertSameOrigin } from "@/lib/api/csrf";

const loginSchema = z.object({ identifier: z.string().trim().min(3).max(320), password: z.string().min(1).max(1024) });
function tokenPair(data: unknown) { const parsed = z.object({ token: z.object({ accessToken: z.string().min(1), refreshToken: z.string().min(1) }) }).passthrough().safeParse(data); return parsed.success ? parsed.data.token : null; }
export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const input = loginSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "invalid_login_payload" }, { status: 400 });
  const upstream = await callPatientApi("/auth/login", { method: "POST", headers: await guestMergeHeaders({ "content-type": "application/json" }), body: JSON.stringify(input.data) });
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) return boundedUpstreamError(data, "login_failed", upstream.status);
  // The backend issues a second-factor challenge ONLY for admin/super_admin accounts (auth.service login:
  // requires_2fa is the passkey-bootstrap OTP, requires_passkey the enrolled path) — patients receive a token
  // directly. Those accounts belong to the admin console, and this app can never complete their challenge
  // (verify-2fa refuses the resulting admin session as wrong_app), so refuse honestly HERE, before the code
  // step, with the same wrong_app answer every other non-patient sign-in gets.
  if (z.object({ requires_2fa: z.literal(true) }).safeParse(data).success) return wrongAppResponse();
  if (z.object({ requires_passkey: z.literal(true) }).safeParse(data).success) return wrongAppResponse();
  if (isNonPatientRole(data)) return wrongAppResponse();
  const tokens = tokenPair(data);
  if (!tokens) return NextResponse.json({ message: "unexpected_auth_response" }, { status: 502 });
  const response = NextResponse.json({ authenticated: true });
  setSessionCookies(response, tokens, request.headers.get("x-nabd-device-id") || crypto.randomUUID());
  return response;
}
