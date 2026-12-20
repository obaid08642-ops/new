import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { assertSameOrigin } from "@/lib/api/csrf";

const schema = z.object({
  serviceType: z.string().min(1).max(64),
  reason: z.string().trim().min(1).max(1000),
  orderId: z.string().max(128).optional().default(""),
  details: z.string().max(2000).optional().default(""),
  refundMethod: z.string().max(32).optional().default("original"),
  amount: z.number().min(0).max(1000000).optional(),
  // pharmacy returns (owner decision 4): one of the four defect reasons and the photos as `media:<id>`
  reason_code: z.enum(["wrong_item", "damaged", "expired", "not_as_described"]).optional(),
  attachedDocs: z.array(z.string().regex(/^media:[A-Za-z0-9_-]{1,128}$/)).max(10).optional(),
});

export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ message: "invalid_return_payload" }, { status: 400 });
  const store = await cookies();
  const accessToken = store.get(authCookieNames.access)?.value;
  if (!accessToken) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const upstream = await callPatientApi("/pharmacy/returns", { method: "POST", body: JSON.stringify(parsed.data) }, accessToken);
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) return boundedUpstreamError(data, "return_create_failed", upstream.status);
  return NextResponse.json(data ?? { ok: true }, { headers: { "cache-control": "no-store" } });
}
