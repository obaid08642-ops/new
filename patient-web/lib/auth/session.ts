import { cookies, headers } from "next/headers";
import { safeNextPath } from "./safe-next";
import { redirect } from "next/navigation";
import { authCookieNames } from "./cookies";

export async function requirePatientAccess(locale: string) {
  const store = await cookies();
  const accessToken = store.get(authCookieNames.access)?.value;
  if (!accessToken) {
    const next = safeNextPath((await headers()).get("x-nabd-path"));
    // A lapsed access cookie (1h) with a live refresh session (14d) is not "signed out" (W-07): hand over to
    // the resume route, which performs the same rotation the /api/patient proxy and the session probe do and
    // sets the new cookies on its redirect response (a page render cannot set cookies), then returns here.
    if (store.get(authCookieNames.refresh)?.value) {
      redirect(`/api/auth/resume?next=${encodeURIComponent(next ?? `/${locale}/dashboard`)}`);
    }
    redirect(next ? `/${locale}/login?next=${encodeURIComponent(next)}` : `/${locale}/login`);
  }
  return accessToken;
}

export async function getOptionalPatientAccessToken(): Promise<string | undefined> {
  return (await cookies()).get(authCookieNames.access)?.value;
}
