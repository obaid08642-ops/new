import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/lib/api/csrf";

/**
 * Tombstone (owner decision 2026-12-11): this route existed only for the patient
 * two-factor switch, which was persisted but read by no auth path and has been
 * removed entirely. Biometric sign-in is a device setting shown read-only; there
 * is nothing left for a browser to PATCH here.
 */
export async function PATCH(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  return NextResponse.json({ message: "security_switch_removed" }, { status: 410, headers: { "cache-control": "no-store" } });
}
