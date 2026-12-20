/**
 * What the insurance screens read from the backend, parsed for display only (Batch 7). Every amount, status and text is
 * the server's: nothing here computes a copay, a split or a status. A field the server did not send is left out (never
 * invented), and a row without an id is dropped.
 */
export type Rec = Record<string, unknown>;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function asRecord(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;
}

/** The list of a reply that is an array or wraps one in `data` / `requests` / `items`. */
export function listOf(payload: unknown): Rec[] {
  const root = asRecord(payload);
  const list = Array.isArray(payload) ? payload : [root?.data, root?.requests, root?.items].find(Array.isArray);
  return (Array.isArray(list) ? list : []).map(asRecord).filter((row): row is Rec => !!row);
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export type RequestRow = { id: string; state: string; bookingId?: string; createdAt?: string; bookingKind?: string; price?: number; copayAmount?: number; selfPayAmount?: number };

/** GET /insurance/requests/my: the patient's insurance requests, newest first. */
export function parseRequestRows(payload: unknown): RequestRow[] {
  return listOf(payload)
    .flatMap((row) => {
      const id = text(row.id);
      if (!id || !UUID.test(id)) return [];
      return [{ id, state: text(row.state) ?? "", bookingId: text(row.booking_id), createdAt: text(row.created_at) ?? text(row.createdAt), bookingKind: text(row.booking_kind), price: num(row.price), copayAmount: num(row.copay_amount), selfPayAmount: num(row.self_pay_amount) }];
    })
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/** GET /insurance/requests/:id, the fields the request page shows besides the state (the total and the booking it belongs to). */
export function parseRequestExtras(payload: unknown): { price?: number; bookingId?: string; bookingKind?: string } {
  const root = asRecord(payload);
  const rec = asRecord(root?.data) ?? root;
  const bookingId = text(rec?.booking_id);
  return { price: num(rec?.price) ?? num(rec?.total_amount), bookingId: bookingId && UUID.test(bookingId) ? bookingId : undefined, bookingKind: text(rec?.booking_kind) || undefined };
}

/**
 * Where "view booking" goes for the request's booking, as the app does (InsuranceRequestView): a consultation to its status,
 * a lab or radiology booking to its diagnostics detail, anything else to the orders list. No kind (older answers) keeps the
 * consultation status, as before.
 */
export function insuranceBookingHref(locale: string, bookingKind: string | undefined, bookingId: string): string {
  if (bookingKind === "lab") return `/${locale}/diagnostics/bookings/labs/${encodeURIComponent(bookingId)}`;
  if (bookingKind === "radiology") return `/${locale}/diagnostics/bookings/radiology/${encodeURIComponent(bookingId)}`;
  if (bookingKind && bookingKind !== "consultation") return `/${locale}/orders`;
  return `/${locale}/consultations/booking-status?appointmentId=${encodeURIComponent(bookingId)}`;
}

export type BenefitRow = { key: string; noteCode?: NoteCode };

/** The server sends a note code (never shown as server text); the page translates it. */
export type NoteCode = "coverage_decided_by_provider" | "no_policy_on_file";
const noteCodeOf = (value: unknown): NoteCode | undefined => (value === "coverage_decided_by_provider" || value === "no_policy_on_file" ? value : undefined);

/** GET /insurance/benefits-summary: `{ has_policy, policy, benefits: [{ key, note_code }] }`. */
export function parseBenefits(payload: unknown): BenefitRow[] | null {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.benefits)) return null;
  return root.benefits.map(asRecord).filter((row): row is Rec => !!row).map((row, index) => ({ key: text(row.key) ?? String(index), noteCode: noteCodeOf(row.note_code) }));
}

export type BenefitsUsage = { requests: number; insurerCovered?: number; patientShare?: number };

/** GET /insurance/benefits-summary `usage` (the patient's decided requests, summed by the server) and the policy's expiry; null without a policy. */
export function parseBenefitsUsage(payload: unknown): { usage: BenefitsUsage | null; expiryDate?: string } | null {
  const root = asRecord(payload);
  if (!root || root.has_policy !== true) return null;
  const usage = asRecord(root.usage);
  return { usage: usage ? { requests: num(usage.requests) ?? 0, insurerCovered: num(usage.insurer_covered), patientShare: num(usage.patient_share) } : null, expiryDate: text(root.expiry_date) };
}

/** The kinds a request row can be (the app's KIND_LOOK): anything else is "other". */
export const REQUEST_KINDS = ["consultation", "lab", "radiology", "nursing", "pharmacy"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number] | "other";
export const requestKindOf = (value: string | undefined): RequestKind => ((REQUEST_KINDS as readonly string[]).includes(value ?? "") ? (value as RequestKind) : "other");

export type CoverageResult = {
  eligible: boolean; serviceType?: string; noteCode?: NoteCode;
  /** Sent when the stored coverage rules answer (the app shows them the same way); absent otherwise, never invented. */
  copayPercent?: number; copayFlat?: number; requiresPreauth: boolean; reason?: string; sub?: string;
};

/** GET /insurance/coverage-check: `{ eligible, policy, service_type, note_code }`. */
export function parseCoverage(payload: unknown): CoverageResult | null {
  const root = asRecord(payload);
  if (!root || typeof root.eligible !== "boolean") return null;
  const covered = typeof root.covered === "boolean" ? root.covered : root.eligible;
  const flat = num(root.copay_flat);
  const sub = [text(root.provider_name), text(root.network_name_ar), text(root.company_name_ar)].filter(Boolean).join(" · ");
  return {
    eligible: covered, serviceType: text(root.service_type), noteCode: noteCodeOf(root.note_code),
    copayPercent: num(root.copay_percent), copayFlat: flat !== undefined && flat > 0 ? flat : undefined,
    requiresPreauth: root.requires_preauth === true || root.preAuthRequired === true, reason: text(root.reason), sub: sub || undefined,
  };
}

/** The name in the page's language: Arabic on the Arabic page, the English (brand) name elsewhere, the other one when it is missing. */
function nameFor(row: Record<string, unknown>, locale: string): string | undefined {
  const ar = text(row.name_ar);
  const en = text(row.name_en);
  return (locale === "ar" ? ar ?? en : en ?? ar) ?? text(row.name);
}

export type ProviderRow = { id: string; name: string; type?: string; specialties: string[]; city?: string; phone?: string };

/** GET /providers?insurance_company=…: the network providers of the patient's insurer. */
export function parseProviders(payload: unknown, locale = "ar"): ProviderRow[] {
  return listOf(payload).flatMap((row) => {
    const id = text(row.id) ?? text(row._id);
    const name = nameFor(row, locale);
    const specialties = (Array.isArray(row.specialties) ? row.specialties : row.specialty ? [row.specialty] : []).filter((item): item is string => typeof item === "string" && !!item.trim());
    return id && name ? [{ id, name, type: text(row.type), specialties: specialties.slice(0, 3), city: text(row.city), phone: text(row.phone) }] : [];
  });
}

export type CompanyRow = { id: string; name: string };

/** GET /insurance/companies: the insurers a policy can be added with. */
export function parseCompanies(payload: unknown, locale = "ar"): CompanyRow[] {
  return listOf(payload).flatMap((row) => {
    const id = text(row.id) ?? text(row._id) ?? text(row.code);
    if (!id) return [];
    return [{ id, name: nameFor(row, locale) ?? text(row.code) ?? id }];
  });
}

/** An insurer's class (the backend calls it a network): its name in the page's language and, when the catalogue has them, the usual copay figures. */
export type NetworkRow = { code: string; name: string; copayPercent?: number; copayCapSar?: number };

const figure = (value: unknown, max: number): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max ? value : undefined);

/** GET /insurance/companies/:id/networks: the class choices of one insurer (the app's class chips), named in the page's language. */
export function parseNetworks(payload: unknown, locale = "ar"): NetworkRow[] {
  return listOf(payload).flatMap((row) => {
    const code = text(row.code) ?? text(row.id) ?? text(row._id);
    if (!code) return [];
    const copayPercent = figure(row.copay_percent, 100);
    const copayCapSar = figure(row.copay_cap_sar, 1_000_000);
    return [{ code, name: nameFor(row, locale) ?? code, ...(copayPercent !== undefined ? { copayPercent } : {}), ...(copayCapSar !== undefined ? { copayCapSar } : {}) }];
  });
}

export type RequestTone = "good" | "wait" | "bad" | "plain";

export const REQUEST_STATES = ["PENDING_PROVIDER_REVIEW", "APPROVED_FULL", "COPAY_PENDING", "COPAY_PAID", "REJECTED", "SELF_PAY_PENDING", "SELF_PAY_PAID", "CANCELLED", "APPEAL_PENDING"] as const;
export type RequestState = (typeof REQUEST_STATES)[number];
export const isRequestState = (value: string): value is RequestState => (REQUEST_STATES as readonly string[]).includes(value);

export function requestTone(state: string): RequestTone {
  if (state === "APPROVED_FULL" || state === "COPAY_PAID" || state === "SELF_PAY_PAID") return "good";
  if (state === "PENDING_PROVIDER_REVIEW" || state === "COPAY_PENDING" || state === "SELF_PAY_PENDING" || state === "APPEAL_PENDING") return "wait";
  if (state === "REJECTED" || state === "CANCELLED") return "bad";
  return "plain";
}

export const TABS = ["policy", "benefits", "network"] as const;
export type InsuranceTab = (typeof TABS)[number];
export const tabOf = (value: string | undefined): InsuranceTab => ((TABS as readonly string[]).includes(value ?? "") ? (value as InsuranceTab) : "policy");
