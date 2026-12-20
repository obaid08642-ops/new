"use client";
// Browser-only: every importer is a client screen (its fetches go to the patient proxy with the session cookie).

import { noteRefundPolicyChanged, withRefundPolicy } from "@/lib/refund-policy";
import { parseDeliveryAddresses, toBroadcastAddress, type DeliveryAddress } from "./delivery-address";
// no zod here: this module is in the client bundle of every sending screen, and zod probes for `eval`, which the page's CSP reports as a violation
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The created order's id from `{ id }` or `{ data: { id } }`, only when it is a UUID (a name like "cart" is not an order). */
function extractPatientPharmacyOrderId(value: unknown): string | null {
  const root = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const inner = root?.data && typeof root.data === "object" && !Array.isArray(root.data) ? (root.data as Record<string, unknown>) : root;
  return typeof inner?.id === "string" && UUID.test(inner.id) ? inner.id : null;
}

/**
 * Sending a pharmacy request to the nearby pharmacies (handoff §1: the order is broadcast 3 -> 5 -> 8 km and the pharmacies
 * answer with offers). Two real calls, the same ones the mobile app makes: create the draft order, then submit it.
 * Both carry an idempotency key, so a retry after a dropped connection never creates a second order. Nothing here sets
 * a price, a payment or a total: those come from the pharmacy's offer.
 */

export type BroadcastFetch = (input: string, init?: RequestInit) => Promise<Response>;

export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export type AddressesResult =
  | { status: "ok"; addresses: DeliveryAddress[] }
  | { status: "unauthenticated" }
  | { status: "error" };

export async function loadDeliveryAddresses(doFetch: BroadcastFetch = fetch): Promise<AddressesResult> {
  try {
    const response = await doFetch("/api/patient/users/me/addresses", { credentials: "same-origin", cache: "no-store" });
    if (response.status === 401) return { status: "unauthenticated" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", addresses: parseDeliveryAddresses(await response.json().catch(() => null)) };
  } catch {
    return { status: "error" };
  }
}

/** One line of the browser cart as the request carries it: what to find and how many, never a price. */
export type BroadcastCartLine = { name: string; qty: number; sku?: string };

export type BroadcastRequest =
  /** A named medicine the catalogue does not have (backend `manual_request`). */
  | { kind: "manual"; name: string; details: string; qty?: number; photoId?: string }
  /** The medicines of a saved prescription (backend `prescription_id`); quantity is the pharmacy's to confirm. */
  | { kind: "prescription"; prescriptionId: string; names: string[]; fulfillment?: "delivery" | "pickup" }
  /**
   * The cart of this browser (checkout). `paymentMode` and `fulfillment` are the draft's own fields (`payment_mode` and
   * `payment_method`, `fulfillment`): insurance or self-pay is chosen before sending (decision 30) and the offer is selected
   * with it; no price, policy number or identity number is sent here. A prescription medicine is ordered with the saved prescription that covers it.
   * `rxNames`: the medicines of the prescription the patient picked in rx-order (decision 39), sent before the cart's lines.
   */
  | { kind: "cart"; lines: BroadcastCartLine[]; paymentMode: "cash" | "insurance"; fulfillment: "delivery" | "pickup"; prescriptionId?: string; rxNames?: string[]; /** audit5 F-05 (owner decision 1): the family member this order is FOR; unset = the patient themself. */ familyMemberId?: string };

const MAX_LINE_QTY = 99;

export function buildBroadcastBody(request: BroadcastRequest, address: DeliveryAddress & { lat: number; lng: number }) {
  const base = { delivery_address: toBroadcastAddress(address), fulfillment: "delivery", payment_mode: "cash", payment_method: "cash" };
  if (request.kind === "cart") {
    return {
      ...base,
      fulfillment: request.fulfillment,
      payment_mode: request.paymentMode,
      // decision 30: the choice made before sending; the broadcast reads payment_method (D-30 contract)
      payment_method: request.paymentMode === "insurance" ? "insurance" : "cash",
      items: [
        ...(request.rxNames ?? []).map((name) => ({ raw_name: name.slice(0, 240), qty: 1, intake_source: "prescription" })),
        ...request.lines.map((line) => ({
          raw_name: line.name.slice(0, 240),
          qty: Math.min(MAX_LINE_QTY, Math.max(1, Math.trunc(line.qty) || 1)),
          intake_source: "cart",
          ...(line.sku ? { sku: line.sku.slice(0, 120) } : {}),
        })),
      ],
      ...(request.prescriptionId ? { prescription_id: request.prescriptionId, prescription_attachments: [request.prescriptionId] } : {}),
      ...(request.familyMemberId ? { family_member_id: request.familyMemberId } : {}),
    };
  }
  if (request.kind === "manual") {
    const name = request.name.trim().slice(0, 200);
    const details = request.details.trim().slice(0, 500);
    // journeys 74: how many boxes and the photo of the box (decision 12)
    const qty = Math.min(MAX_LINE_QTY, Math.max(1, Math.trunc(request.qty ?? 1) || 1));
    return { ...base, manual_request: { name, details: details || null, qty, ...(request.photoId ? { photo_id: request.photoId } : {}) } };
  }
  return {
    ...base,
    // journeys#23: delivered or picked up at the pharmacy, as the cart checkout asks
    fulfillment: request.fulfillment === "pickup" ? "pickup" : "delivery",
    items: request.names.map((name) => ({ raw_name: name.slice(0, 240), qty: 1, intake_source: "prescription" })),
    prescription_id: request.prescriptionId,
    prescription_attachments: [request.prescriptionId],
  };
}

export type BroadcastFailure = "unauthenticated" | "create_failed" | "no_order_id" | "submit_failed";
export type BroadcastResult = { ok: true; orderId: string } | { ok: false; reason: BroadcastFailure; status?: number };

const post = (doFetch: BroadcastFetch, path: string, key: string, body: unknown) =>
  doFetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify(body),
  });

export async function sendBroadcast(
  request: BroadcastRequest,
  address: DeliveryAddress & { lat: number; lng: number },
  key: string,
  doFetch: BroadcastFetch = fetch,
): Promise<BroadcastResult> {
  try {
    // every send is behind the refund policy tick of its screen (the backend refuses an order without the agreement)
    const created = await post(doFetch, "/api/patient/patient/pharmacy/orders", key, withRefundPolicy(buildBroadcastBody(request, address), "pharmacy"));
    if (created.status === 401) return { ok: false, reason: "unauthenticated", status: 401 };
    if (!created.ok) {
      // 409 refund_policy_changed: the policy card shows the new text and asks for the tick again (any other 409 is left as it was)
      if (created.status === 409) noteRefundPolicyChanged("pharmacy", 409, await created.clone().json().catch(() => null));
      return { ok: false, reason: "create_failed", status: created.status };
    }
    const orderId = extractPatientPharmacyOrderId(await created.json().catch(() => null));
    if (!orderId) return { ok: false, reason: "no_order_id" };
    const submitted = await post(doFetch, `/api/patient/patient/pharmacy/orders/${encodeURIComponent(orderId)}/submit`, `${key}-submit`, {});
    if (submitted.status === 401) return { ok: false, reason: "unauthenticated", status: 401 };
    if (!submitted.ok) return { ok: false, reason: "submit_failed", status: submitted.status };
    return { ok: true, orderId };
  } catch {
    return { ok: false, reason: "create_failed" };
  }
}

type SendFn = (request: BroadcastRequest, address: DeliveryAddress & { lat: number; lng: number }, key: string) => Promise<BroadcastResult>;

/**
 * One sending of a request, made safe to press twice and to retry:
 *  - `run` does nothing (returns null) while a send is in flight, whatever the screen's button looks like;
 *  - the same request (same lines, options and address) keeps the same idempotency key until the server has answered,
 *    so a retry after a dropped connection or a 5xx is the same order, never a second one;
 *  - once the server has refused for good (a 4xx at creation) the key is dropped, so a corrected request is a new one;
 *  - after a success the key is dropped too: the next request is a new order.
 */
export function createBroadcastAttempt(send: SendFn = (request, address, key) => sendBroadcast(request, address, key), makeKey: () => string = newIdempotencyKey) {
  let busy = false;
  let attempt: { signature: string; key: string } | null = null;
  return {
    get busy() {
      return busy;
    },
    async run(request: BroadcastRequest, address: DeliveryAddress & { lat: number; lng: number }): Promise<BroadcastResult | null> {
      if (busy) return null;
      busy = true;
      try {
        const signature = JSON.stringify([request, address.id]);
        if (attempt?.signature !== signature) attempt = { signature, key: makeKey() };
        const result = await send(request, address, attempt.key);
        if (result.ok || (result.reason === "create_failed" && result.status !== undefined && result.status < 500)) attempt = null;
        return result;
      } finally {
        busy = false;
      }
    },
  };
}
