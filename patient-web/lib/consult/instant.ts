/**
 * Ord11 (instant consultation, M8): the pure part. Parsers of the patient answers of the instant consultation
 * (GET /consultations/instant/available, POST /consultations/instant, GET .../:id, POST .../cancel) and the stable
 * error codes. Owner 2026-12-11 ("استشر الآن"): the available-now list is the server's — only licensed/approved,
 * online doctors of the patient's market; the patient chooses one, nothing is auto-assigned or estimated here.
 */
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const text = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export type InstantMode = "video" | "audio";
export type InstantStatus = "broadcasting" | "accepted" | "expired" | "cancelled";
export type FallbackOption = "earliest_slot" | "refund";
export type Instant = {
  id: string; status: InstantStatus; specialty: string | null; mode: InstantMode | null; secondsLeft: number; expiresAt: string | null;
  doctorsNotified: number | null; paymentStatus: string; acceptedBy: string | null; appointmentId: string | null;
  chosenDoctorId: string | null;
  fallback: { options: FallbackOption[]; earliestSlot: { doctorId: string | null; startsAt: string } | null } | null;
};

const STATUSES: InstantStatus[] = ["broadcasting", "accepted", "expired", "cancelled"];
const OPTIONS: FallbackOption[] = ["earliest_slot", "refund"];

export function parseEarliestSlot(v: unknown): { doctorId: string | null; startsAt: string } | null {
  const s = obj(v);
  const startsAt = s && text(s.starts_at);
  return s && startsAt ? { doctorId: text(s.doctor_id), startsAt } : null;
}

export function parseInstant(payload: unknown): Instant | null {
  const r = obj(payload);
  const id = r && text(r.id);
  const status = r && STATUSES.find((s) => s === r.status);
  if (!r || !id || !status) return null;
  const fb = obj(r.fallback);
  return {
    id, status, specialty: text(r.specialty), mode: r.mode === "video" || r.mode === "audio" ? r.mode : null,
    secondsLeft: Math.max(0, num(r.seconds_left) ?? 0), expiresAt: text(r.expires_at), doctorsNotified: num(r.doctors_notified),
    paymentStatus: text(r.payment_status) ?? "not_charged", acceptedBy: text(r.accepted_by), appointmentId: text(r.appointment_id),
    chosenDoctorId: text(r.chosen_doctor_id),
    fallback: fb ? { options: (Array.isArray(fb.options) ? fb.options : []).filter((o): o is FallbackOption => OPTIONS.includes(o as FallbackOption)), earliestSlot: parseEarliestSlot(fb.earliest_slot) } : null,
  };
}

export const instantOpen = (i: Pick<Instant, "status">): boolean => i.status === "broadcasting";

/** One doctor available right now, as GET /consultations/instant/available sends it. */
export type AvailableDoctor = {
  doctorId: string; nameAr: string | null; nameEn: string | null; specialty: string | null;
  degree: string | null; yearsExperience: number | null; ratingAvg: number | null; ratingCount: number | null;
  price: number | null; currency: string | null;
};

/** Parse the available-now answer; a malformed answer is an honest empty list, never invented doctors. */
export function parseAvailableDoctors(payload: unknown): AvailableDoctor[] {
  const r = obj(payload);
  const rows = r && Array.isArray(r.doctors) ? r.doctors : [];
  return rows.flatMap((row) => {
    const d = obj(row);
    const doctorId = d && text(d.doctor_id);
    if (!d || !doctorId || d.available !== true) return [];
    return [{
      doctorId, nameAr: text(d.name_ar), nameEn: text(d.name_en), specialty: text(d.specialty),
      degree: text(d.degree), yearsExperience: num(d.years_experience), ratingAvg: num(d.rating_avg),
      ratingCount: num(d.rating_count), price: num(d.price), currency: text(d.currency),
    }];
  });
}

/** Stable backend codes to message keys of the InstantConsult namespace; anything else is the generic error. */
const ERRORS: Record<string, string> = {
  instant_specialty_required: "errSpecialty",
  instant_mode_invalid: "errMode",
  instant_request_open: "errOpen",
  instant_no_online_doctors: "errNoDoctors",
  instant_doctor_unavailable: "errDoctorGone",
  telehealth_consent_required: "errConsent",
  instant_already_accepted: "errAccepted",
  instant_fallback_already_chosen: "errAccepted",
  instant_fallback_unavailable: "errFallbackGone",
  instant_fallback_not_offered: "errGeneric",
  instant_request_not_found: "errNotFound",
  family_member_not_found: "errGeneric",
  results_not_ready: "errResults",
  network: "errNetwork",
  too_many_requests: "errBusy",
};
export const instantErrorKey = (code: string): string => ERRORS[code] ?? "errGeneric";

/** Seconds as m:ss, locale digits. */
export function clockText(locale: string, seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const nf = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false });
  return `${new Intl.NumberFormat(locale, { useGrouping: false }).format(Math.floor(s / 60))}:${nf.format(s % 60)}`;
}
