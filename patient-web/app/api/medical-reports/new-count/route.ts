import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authCookieNames } from "@/lib/auth/cookies";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { getOutcomesBadge } from "@/lib/api/outcomes-server";
import { readBadgeCount } from "@/lib/consult/outcomes";

/** The new visit results of the patient (GET /care/appointments/outcomes/badge, `unseen_total`): the badge of "My appointments". */
export async function GET() {
  const token = (await cookies()).get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401, headers: { "cache-control": "no-store" } });
  const upstream = await getOutcomesBadge(token);
  if (!upstream.ok) {
    // W-23: the backend's real status (and bounded message/code) reaches the client — a 429 or 500 is
    // not a 502, and only a 401 means the session is over.
    const failure = boundedUpstreamError(await upstream.json().catch(() => null), "reports_unavailable", upstream.status);
    failure.headers.set("cache-control", "no-store");
    return failure;
  }
  const count = readBadgeCount(await upstream.json().catch(() => null));
  return NextResponse.json({ count }, { headers: { "cache-control": "no-store" } });
}
