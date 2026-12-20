import { NextResponse } from "next/server";
import { setSessionCookies } from "@/lib/auth/cookies";
import { refreshSession } from "@/lib/auth/refresh-session";
import { safeNextPath } from "@/lib/auth/safe-next";

const LOCALES = ["ar", "en", "ur", "hi", "bn", "fil"];

/**
 * SSR session resume (W-07): server-rendered pages cannot set cookies, so when the access cookie has
 * lapsed (1h) but the refresh session (14d) is still live, requirePatientAccess sends the browser here.
 * This route performs the same rotation the /api/patient proxy and the session probe do, sets the new
 * cookies on the redirect response, and returns the browser to the page it asked for. A refused refresh
 * means the session is really over: on to the login page, carrying the same return path.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNextPath(url.searchParams.get("next")) ?? "/ar/dashboard";
  const first = next.split("/")[1] ?? "ar";
  const locale = LOCALES.includes(first) ? first : "ar";
  const rotated = await refreshSession();
  if (!rotated) {
    const login = new URL(`/${locale}/login`, url.origin);
    login.searchParams.set("next", next);
    return NextResponse.redirect(login);
  }
  const response = NextResponse.redirect(new URL(next, url.origin));
  setSessionCookies(response, rotated.tokens, rotated.deviceId);
  return response;
}
