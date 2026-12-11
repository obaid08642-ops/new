import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authCookieNames } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";

/** GET /consultations/instant/available?specialty=&mode=: doctors available now in the patient's market (owner 2026-12-11, "استشر الآن"). Never cached — availability is live. */
export async function GET(request: Request) {
  const token = (await cookies()).get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const url = new URL(request.url);
  const specialty = (url.searchParams.get("specialty") ?? "").slice(0, 120);
  const mode = url.searchParams.get("mode") === "audio" ? "audio" : "video";
  const q = new URLSearchParams({ mode });
  if (specialty) q.set("specialty", specialty);
  const upstream = await callPatientApi(`/consultations/instant/available?${q}`, { cache: "no-store" }, token);
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
    return NextResponse.json({ message: typeof o.message === "string" ? o.message.slice(0, 160) : "instant_failed" }, { status: upstream.status });
  }
  return NextResponse.json(data, { status: upstream.status, headers: { "cache-control": "no-store" } });
}
