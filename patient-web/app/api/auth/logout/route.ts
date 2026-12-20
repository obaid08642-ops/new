import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authCookieNames, clearSessionCookies } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";
import { assertSameOrigin } from "@/lib/api/csrf";

/** Sign out: the backend revokes this browser's refresh session (issue 440), then the session cookies are cleared. */
export async function POST(request?: Request) {
  const blocked = request ? assertSameOrigin(request) : null;
  if (blocked) return blocked;
  const store = await cookies();
  const token = store.get(authCookieNames.access)?.value;
  const refresh = store.get(authCookieNames.refresh)?.value;
  if (token || refresh) {
    await callPatientApi(
      "/auth/logout",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(refresh ? { refresh_token: refresh } : {}) },
      token,
    ).catch(() => undefined);
  }
  const response = NextResponse.json({ success: true });
  clearSessionCookies(response);
  return response;
}
