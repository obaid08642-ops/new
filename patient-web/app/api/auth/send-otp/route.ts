import { NextResponse } from "next/server";
import { z } from "zod";
import { callPatientApi } from "@/lib/api/upstream";
import { assertSameOrigin } from "@/lib/api/csrf";

// One claimed identifier per request, exactly one of email/phone. `purpose: "register"` is the
// only purpose the backend issues a code for a not-yet-registered identifier under (SEC-3b
// convert-guest and legacy register both prove ownership with this code); any other purpose
// silently sends nothing, so it is not accepted here.
const schema = z.union([
  z.object({
    email: z.string().trim().toLowerCase().email().max(320),
    purpose: z.enum(["register"]),
  }).strict(),
  z.object({
    phone: z.string().trim().regex(/^[+\d][\d\s()-]{6,19}$/),
    purpose: z.enum(["register"]),
  }).strict(),
]);
// The refusals the form acts on by name; everything else stays the generic failure so this
// route never becomes an account-existence oracle beyond what the backend already answers.
const NAMED_FAILURES = new Set(["identifier_already_registered", "otp_no_channel"]);
const successSchema = z.object({ ok: z.literal(true), expires_in: z.number().int().positive().max(600).optional() });

export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "invalid_registration_otp_request" }, { status: 400 });
  const upstream = await callPatientApi("/auth/send-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input.data) });
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const named = data && typeof data === "object" ? (data as { message?: unknown; code?: unknown }) : {};
    const code = typeof named.code === "string" ? named.code : typeof named.message === "string" ? named.message : "";
    if (NAMED_FAILURES.has(code)) {
      return NextResponse.json({ message: code, code }, { status: upstream.status, headers: { "cache-control": "no-store" } });
    }
    return NextResponse.json({ message: "registration_otp_failed" }, { status: upstream.status });
  }
  const hasTokenField = data && typeof data === "object" && !Array.isArray(data)
    && Object.keys(data as Record<string, unknown>).some((key) => /token|secret|password/i.test(key));
  const parsed = successSchema.safeParse(data);
  if (hasTokenField || !parsed.success) return NextResponse.json({ message: "unexpected_registration_otp_response" }, { status: 502 });
  return NextResponse.json(parsed.data, { status: upstream.status, headers: { "cache-control": "no-store" } });
}
