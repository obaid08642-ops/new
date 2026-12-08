import { NextResponse } from "next/server";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";

/** F71: public intent parsing proxy (no auth needed — backend route is @Public). */
export async function POST(req: Request) {
  let query = "";
  let locale = "ar";
  try {
    const body = await req.json().catch(() => null);
    if (body && typeof body.query === "string") query = body.query.slice(0, 200);
    if (body && typeof body.locale === "string") locale = body.locale.slice(0, 8);
  } catch { /* body optional */ }
  if (!query.trim()) return NextResponse.json({ message: "query_required" }, { status: 400 });
  const upstream = await callPatientApi("/search/intent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: query.trim(), locale, client_type: "web" }),
  });
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) return boundedUpstreamError(data, "intent_failed", upstream.status);
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
