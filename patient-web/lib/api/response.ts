import { NextResponse } from "next/server";
import { boundedUpstreamError } from "@/lib/api/error-response";

/**
 * Forward an upstream answer to the browser. Successes pass through untouched. With
 * `boundErrors`, an ERROR answer is re-emitted bounded instead of verbatim (audit6 W-40):
 * only a ≤160-char `message` and a whitelisted `code` survive, so a backend error body can
 * never leak internals (stack text, SQL, upstream URLs) through these public routes.
 */
export async function forwardApiResponse(upstream: Response, options?: { boundErrors?: boolean; fallback?: string }) {
  if (options?.boundErrors && !upstream.ok) {
    const data = await upstream.json().catch(() => null);
    const bounded = boundedUpstreamError(data, options.fallback ?? "request_failed", upstream.status);
    bounded.headers.set("cache-control", "no-store");
    return bounded;
  }
  const contentType = upstream.headers.get("content-type") || "application/json";
  const body = await upstream.arrayBuffer();
  return new NextResponse(body, { status: upstream.status, headers: { "content-type": contentType, "cache-control": "no-store" } });
}
