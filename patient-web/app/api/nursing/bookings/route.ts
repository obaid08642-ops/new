import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authCookieNames } from "@/lib/auth/cookies";
import { callPatientApi } from "@/lib/api/upstream";
import { getPatientAddresses } from "@/lib/api/addresses-server";
import { boundedUpstreamError } from "@/lib/api/error-response";
import { hasLocation, parseDeliveryAddresses } from "@/lib/pharmacy/delivery-address";
import { assertSameOrigin } from "@/lib/api/csrf";

/**
 * journeys#60 (issue 1069): a home nursing visit booked on the website, as the app books it (POST /nursing/bookings):
 * the chosen nurse (provider account id), the service, a free slot, the patient's own saved address with its location
 * (read here from the patient's addresses, never taken from the browser) and card or insurance.
 */
const schema = z.object({
  provider_id: z.string().min(1).max(128),
  service_id: z.string().min(1).max(128),
  scheduled_at: z.string().min(1).max(64),
  /** A saved address (read here with its location), or the browser's current position when the patient chose "use my location". */
  address_id: z.string().min(1).max(128).optional(),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().optional(),
  notes: z.string().max(2000).optional(),
  payment_method: z.enum(["card", "insurance"]),
  /** The choice of the service's booking mode (lib/nursing/booking-options); the server checks it against the service's options and prices it. */
  recurrence: z.enum(["once", "daily", "weekly", "monthly"]).optional(),
  sessions_count: z.number().int().min(1).max(30).optional(),
  hours: z.number().int().min(1).max(24).optional(),
  shift: z.enum(["day", "night"]).optional(),
  period: z.enum(["day", "days", "week", "month", "open"]).optional(),
  days: z.number().int().min(1).max(30).optional(),
  // the patient agreed to the refund policy before booking (the backend refuses without it; an explicit false is never accepted)
  refund_policy_accepted: z.literal(true),
  // the hash of the policy text the screen showed: the server refuses a table that changed since (409 refund_policy_changed)
  refund_policy_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().superRefine((value, ctx) => {
  const trio = [value.hours, value.shift, value.period].filter((v) => v !== undefined).length;
  if (trio !== 0 && trio !== 3) ctx.addIssue({ code: "custom", message: "booking_options_required" });
  if (value.days !== undefined && value.period !== "days") ctx.addIssue({ code: "custom", message: "days_need_period_days" });
  if (value.recurrence === "once" && value.sessions_count !== undefined && value.sessions_count !== 1) ctx.addIssue({ code: "custom", message: "booking_times_need_recurrence" });
});

export async function POST(request: Request) {
  const blocked = assertSameOrigin(request);
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "invalid_booking_payload" }, { status: 400 });
  const scheduled = new Date(parsed.data.scheduled_at);
  if (Number.isNaN(scheduled.getTime()) || scheduled.getTime() < Date.now()) return NextResponse.json({ message: "slot_expired" }, { status: 400 });
  const key = request.headers.get("idempotency-key")?.trim() || "";
  if (key.length < 16 || key.length > 128) return NextResponse.json({ message: "idempotency_key_required" }, { status: 400 });
  const store = await cookies();
  const accessToken = store.get(authCookieNames.access)?.value;
  if (!accessToken) return NextResponse.json({ message: "authentication_required" }, { status: 401 });

  let place: { address?: string; city?: string; district?: string; lat: number; lng: number };
  if (parsed.data.location && !parsed.data.address_id) {
    place = { lat: parsed.data.location.lat, lng: parsed.data.location.lng };
  } else {
    const addressResponse = await getPatientAddresses(accessToken);
    if (!addressResponse.ok) return boundedUpstreamError(await addressResponse.json().catch(() => null), "addresses_unavailable", addressResponse.status);
    const address = parseDeliveryAddresses(await addressResponse.json().catch(() => null)).find((a) => a.id === parsed.data.address_id);
    if (!address || !hasLocation(address)) return NextResponse.json({ message: "address_location_required" }, { status: 400 });
    place = { address: [address.street, address.district, address.city].filter(Boolean).join("، ") || undefined, city: address.city ?? undefined, district: address.district ?? undefined, lat: address.lat, lng: address.lng };
  }

  const upstream = await callPatientApi("/nursing/bookings", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({
      provider_id: parsed.data.provider_id,
      service_id: parsed.data.service_id,
      scheduled_at: scheduled.toISOString(),
      address: place,
      ...(parsed.data.notes?.trim() ? { notes: parsed.data.notes.trim() } : {}),
      payment_method: parsed.data.payment_method,
      refund_policy_accepted: true,
      ...(parsed.data.refund_policy_hash ? { refund_policy_hash: parsed.data.refund_policy_hash } : {}),
      ...(parsed.data.recurrence !== undefined ? { recurrence: parsed.data.recurrence } : {}),
      ...(parsed.data.sessions_count !== undefined ? { sessions_count: parsed.data.sessions_count } : {}),
      ...(parsed.data.hours !== undefined ? { hours: parsed.data.hours, shift: parsed.data.shift, period: parsed.data.period } : {}),
      ...(parsed.data.days !== undefined ? { days: parsed.data.days } : {}),
    }),
  }, accessToken);
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) return boundedUpstreamError(data, "nursing_booking_failed", upstream.status);
  const booking = ((data as { data?: unknown } | null)?.data ?? data) as { id?: unknown; booking_id?: unknown } | null;
  const id = typeof booking?.id === "string" ? booking.id : typeof booking?.booking_id === "string" ? booking.booking_id : null;
  if (!id) return NextResponse.json({ message: "unexpected_booking_response" }, { status: 502 });
  return NextResponse.json({ id }, { status: 201, headers: { "cache-control": "no-store" } });
}
