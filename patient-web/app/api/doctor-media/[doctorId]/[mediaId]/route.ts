import { NextResponse } from "next/server";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { allowedImageUrl } from "@/lib/image-hosts";
import { clientIpHeaders } from "@/lib/api/client-ip";
import { marketChoiceFromCookieHeader } from "@/lib/market/market-choice";

type Context = { params: Promise<{ doctorId: string; mediaId: string }> };
const ID = /^[A-Za-z0-9_-]{1,80}$/;
/** SEC-5 (F4): never buffer more than the media upload limit (15 MB) for one doctor photo. */
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

async function readCapped(response: Response): Promise<ArrayBuffer | null> {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_MEDIA_BYTES) { await response.body?.cancel().catch(() => undefined); return null; }
  if (!response.body) return response.arrayBuffer();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MEDIA_BYTES) { await reader.cancel().catch(() => undefined); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out.buffer;
}

/**
 * 2-web#3: a public doctor's photo or clinic photo, from GET /care/doctors/:id/media/:mediaId (the server serves only that
 * doctor's own images while the doctor is public). Image bytes are passed on; a stored file's short link is followed here
 * and its bytes passed on. Anything else is a 404.
 *
 * SEC-5 (F4): the redirect target is followed only when it is an https URL on an allowed image host
 * (lib/image-hosts: the CDN / Cloudinary) — never an arbitrary http(s) address a stored URL could
 * aim at an internal service — with the public-read timeout, no further redirects, and a byte cap.
 */
export async function GET(request: Request, context: Context) {
  const { doctorId, mediaId } = await context.params;
  if (!ID.test(doctorId) || !ID.test(mediaId)) return NextResponse.json({ message: "media_not_found" }, { status: 404 });
  let upstream: Response;
  try {
    upstream = await fetch(patientApiUrl(`/care/doctors/${encodeURIComponent(doctorId)}/media/${encodeURIComponent(mediaId)}`), {
      signal: publicReadSignal(), redirect: "manual", cache: "no-store",
      // The doctor row is market-scoped: carry the visitor's explicit market choice
      // (cookie) as the x-market hint, like callPatientApi does, or a doctor public
      // in the chosen market 404s here while the direct backend address serves.
      headers: { ...clientIpHeaders(request.headers.get("x-forwarded-for")), ...(marketChoiceFromCookieHeader(request.headers.get("cookie")) ? { "x-market": marketChoiceFromCookieHeader(request.headers.get("cookie")) as string } : {}) },
    });
  } catch {
    return NextResponse.json({ message: "upstream_unavailable" }, { status: 503 });
  }
  const location = upstream.headers.get("location");
  if (upstream.status >= 300 && upstream.status < 400) {
    const target = location ? allowedImageUrl(location) : null;
    if (!target) return NextResponse.json({ message: "media_not_found" }, { status: 404 });
    try {
      upstream = await fetch(target, { cache: "no-store", redirect: "manual", signal: publicReadSignal() });
    } catch {
      return NextResponse.json({ message: "upstream_unavailable" }, { status: 503 });
    }
  }
  const type = upstream.headers.get("content-type") || "";
  // W-23: a backend failure keeps its own status (a 503 is "unavailable", not "photo does not exist");
  // only a successful non-image answer is a genuine not-found.
  if (!upstream.ok) return NextResponse.json({ message: upstream.status === 404 ? "media_not_found" : "media_unavailable" }, { status: upstream.status });
  if (!type.startsWith("image/")) return NextResponse.json({ message: "media_not_found" }, { status: 404 });
  const bytes = await readCapped(upstream).catch(() => null);
  if (!bytes) return NextResponse.json({ message: "media_unavailable" }, { status: 502 });
  return new NextResponse(bytes, {
    status: 200,
    headers: { "content-type": type, "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" },
  });
}
