/**
 * Ord11 (app): "Discuss with a doctor" on a result = the M8 instant consultation. Backend:
 * POST /ordering/bookings/:id/results/discuss (a draft with the result attached), then POST /consultations/instant,
 * GET /consultations/instant/:id (poll), POST /consultations/instant/:id/cancel,
 * POST /consultations/instant/:id/fallback (answer an expired request's earliest-slot / refund offer)
 * (backend/src/modules/instant-consultation/instant-consultation.controller.ts, service.ts). Nothing is invented: a field
 * the server did not send is null and the screen shows nothing for it.
 */
import { apiFetch } from './api';

export type InstantMode = 'video' | 'audio';
export type InstantStatus = 'broadcasting' | 'accepted' | 'expired' | 'cancelled';
export type FallbackOption = 'earliest_slot' | 'refund';

export interface Draft { draftId: string; attachedResultId: string }
/** The fallback's offered slot, in the wire shape the backend sends ({ doctor_id, starts_at }). */
export interface EarliestSlot { doctorId: string; startsAt: string }
export interface InstantRequest {
  id: string;
  status: InstantStatus;
  expiresAt: string | null;
  secondsLeft: number | null;
  acceptedBy: string | null;
  appointmentId: string | null;
  paymentStatus: string | null;
  doctorsNotified: number | null;
  fallback: { options: FallbackOption[]; earliestSlot: EarliestSlot | null; choice: FallbackOption | null } | null;
}

/** The earliest-slot object of a fallback (or of the no-online-doctors conflict), or null when absent/malformed. */
export function parseEarliestSlot(v: unknown): EarliestSlot | null {
  const o = obj(v);
  const doctorId = o ? str(o.doctor_id) : null;
  const startsAt = o ? str(o.starts_at) : null;
  return doctorId && startsAt ? { doctorId, startsAt } : null;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const STATUSES: InstantStatus[] = ['broadcasting', 'accepted', 'expired', 'cancelled'];

export function parseDraft(payload: unknown): Draft | null {
  const r = obj(payload);
  const draftId = r ? str(r.draft_id) : null;
  const attached = r ? str(r.attached_result_id) : null;
  return r && r.consultation_draft === true && draftId && attached ? { draftId, attachedResultId: attached } : null;
}

export function parseInstant(payload: unknown): InstantRequest | null {
  const r = obj(payload);
  const id = r ? str(r.id) : null;
  const status = r ? STATUSES.find((s) => s === r.status) : undefined;
  if (!r || !id || !status) return null;
  const fb = obj(r.fallback);
  const options = fb && Array.isArray(fb.options) ? fb.options.filter((o): o is FallbackOption => o === 'earliest_slot' || o === 'refund') : [];
  const choice = fb && (fb.choice === 'earliest_slot' || fb.choice === 'refund') ? fb.choice : null;
  return {
    id, status, expiresAt: str(r.expires_at), secondsLeft: num(r.seconds_left), acceptedBy: str(r.accepted_by), appointmentId: str(r.appointment_id),
    paymentStatus: str(r.payment_status), doctorsNotified: num(r.doctors_notified), fallback: fb ? { options, earliestSlot: parseEarliestSlot(fb.earliest_slot), choice } : null,
  };
}

/** Seconds left from the server's `expires_at` at `now` (never negative); falls back to the server's `seconds_left`. */
export function secondsLeft(req: Pick<InstantRequest, 'expiresAt' | 'secondsLeft'>, now: number = Date.now()): number {
  if (req.expiresAt) {
    const t = Date.parse(req.expiresAt);
    if (Number.isFinite(t)) return Math.max(0, Math.ceil((t - now) / 1000));
  }
  return req.secondsLeft ?? 0;
}

/** m:ss of a number of seconds. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const openDraft = async (bookingId: string): Promise<Draft> => {
  const d = parseDraft(await apiFetch<unknown>(`/ordering/bookings/${encodeURIComponent(bookingId)}/results/discuss`, { method: 'POST', body: JSON.stringify({}) }));
  if (!d) throw new Error('invalid_draft');
  return d;
};

export async function startInstant(body: { specialty: string; mode: InstantMode; family_member_id?: string; /** the doctor the patient chose from the available-now list; only that doctor is notified (absent = legacy broadcast) */ doctor_id?: string; /** the patient agreed to the refund policy before the request (the backend refuses without it) */ refund_policy_accepted: true }): Promise<InstantRequest> {
  const r = parseInstant(await apiFetch<unknown>('/consultations/instant', { method: 'POST', body: JSON.stringify(body) }));
  if (!r) throw new Error('invalid_instant');
  return r;
}

export async function getInstant(id: string): Promise<InstantRequest> {
  const r = parseInstant(await apiFetch<unknown>(`/consultations/instant/${encodeURIComponent(id)}`));
  if (!r) throw new Error('invalid_instant');
  return r;
}

export async function cancelInstant(id: string): Promise<InstantRequest> {
  const r = parseInstant(await apiFetch<unknown>(`/consultations/instant/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({}) }));
  if (!r) throw new Error('invalid_instant');
  return r;
}

/** Answer an expired request's fallback offer: book the offered earliest slot, or choose the refund path. */
export async function chooseFallback(id: string, choice: FallbackOption): Promise<InstantRequest> {
  const r = parseInstant(await apiFetch<unknown>(`/consultations/instant/${encodeURIComponent(id)}/fallback`, { method: 'POST', body: JSON.stringify({ choice }) }));
  if (!r) throw new Error('invalid_instant');
  return r;
}

/** A doctor available now for an instant consultation (GET /consultations/instant/available). */
export interface AvailableDoctor {
  doctorId: string;
  nameAr: string | null;
  nameEn: string | null;
  degree: string | null;
  yearsExperience: number | null;
  ratingAvg: number | null;
  ratingCount: number | null;
  price: number | null;
  currency: string | null;
}

/** Parses the available-now list; a row without a doctor id is dropped, never half-shown. */
export function parseAvailableDoctors(payload: unknown): AvailableDoctor[] {
  const r = obj(payload);
  const rows = r && Array.isArray(r.doctors) ? r.doctors : [];
  const out: AvailableDoctor[] = [];
  for (const row of rows) {
    const d = obj(row);
    const doctorId = d ? str(d.doctor_id) : null;
    if (!d || !doctorId) continue;
    out.push({
      doctorId, nameAr: str(d.name_ar), nameEn: str(d.name_en), degree: str(d.degree),
      yearsExperience: num(d.years_experience), ratingAvg: num(d.rating_avg), ratingCount: num(d.rating_count),
      price: num(d.price), currency: str(d.currency),
    });
  }
  return out;
}

/** Doctors available now in the patient's own market for a specialty + mode (honest empty list when none). */
export async function fetchAvailableDoctors(specialty: string, mode: InstantMode): Promise<AvailableDoctor[]> {
  const q = `specialty=${encodeURIComponent(specialty)}&mode=${encodeURIComponent(mode)}`;
  return parseAvailableDoctors(await apiFetch<unknown>(`/consultations/instant/available?${q}`));
}

const CODES: Array<[string, string]> = [
  ['instant_no_online_doctors', 'ordering.res.errNoDoctors'],
  ['instant_doctor_unavailable', 'instant.errDoctorGone'],
  ['instant_request_open', 'ordering.res.errOpen'],
  ['instant_specialty_required', 'ordering.res.errSpecialty'],
  ['instant_mode_invalid', 'ordering.res.errMode'],
  ['instant_already_accepted', 'ordering.res.errAccepted'],
  ['instant_fallback_already_chosen', 'ordering.res.errAccepted'],
  ['instant_fallback_unavailable', 'ordering.res.errFallbackGone'],
  ['instant_request_not_found', 'ordering.res.errGone'],
  ['family_member_not_found', 'ordering.err.memberNotFound'],
  ['results_not_ready', 'ordering.res.errNotReady'],
  ['booking_not_found', 'ordering.err.bookingGone'],
];
export function discussErrorKey(error: unknown): string {
  const text = String((error as { message?: unknown } | null)?.message ?? error ?? '');
  const hit = CODES.find(([code]) => text.includes(code));
  return hit ? hit[1] : 'ordering.res.errGeneric';
}
