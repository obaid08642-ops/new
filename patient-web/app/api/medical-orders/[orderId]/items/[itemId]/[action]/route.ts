import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authCookieNames } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";
import { isLocale } from "@/lib/i18n";
import { prefillTarget } from "@/lib/ordering/prefill";
import { assertSameOrigin } from "@/lib/api/csrf";

/**
 * M6 Ord20/21: the Order button (action "order": the backend returns the prefill and the patient goes on to the group's
 * flow) and "later" (action "defer": the item stays unordered). The form posts `next`, a path on this site only.
 */
type Context = { params: Promise<{ orderId: string; itemId: string; action: string }> };
const ID = /^[A-Za-z0-9-]{8,64}$/;

function safeNext(value: FormDataEntryValue | null, request: Request): URL | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  return new URL(value, request.url);
}

export async function POST(request: Request, context: Context) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const { orderId, itemId, action } = await context.params;
  const form = await request.formData().catch(() => null);
  const back = safeNext(form?.get("next") ?? null, request);
  if (!back) return NextResponse.json({ message: "invalid_next" }, { status: 400 });
  if (!ID.test(orderId) || !ID.test(itemId) || (action !== "order" && action !== "defer")) return NextResponse.redirect(back, 303);
  const token = (await cookies()).get(authCookieNames.access)?.value;
  if (!token) return NextResponse.json({ message: "authentication_required" }, { status: 401 });
  const groupAll = form?.get("group_all") === "1";
  const upstream = await callPatientApi(
    `/medical-orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/${action}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action === "order" ? { group_all: groupAll } : {}), cache: "no-store" },
    token,
  );
  if (!upstream.ok) {
    // W-23: an expired session (401) goes to the login page and back, not to the generic error bounce.
    if (upstream.status === 401) {
      const segment = back.pathname.split("/")[1] ?? "";
      if (isLocale(segment)) {
        const login = new URL(`/${segment}/login`, request.url);
        login.searchParams.set("next", back.pathname);
        return NextResponse.redirect(login, 303);
      }
    }
    const failed = new URL(back.pathname, request.url);
    failed.searchParams.set("error", "1");
    return NextResponse.redirect(failed, 303);
  }
  if (action === "defer") return NextResponse.redirect(back, 303);
  // Order: the backend's prefill (the items of the group) goes to the basket in the address, where the doctor's items arrive pre-checked
  // (owner decision 2026-11-08); any other target is left as it is.
  const payload = await upstream.json().catch(() => null);
  return NextResponse.redirect(prefillTarget(back, orderId, payload), 303);
}
