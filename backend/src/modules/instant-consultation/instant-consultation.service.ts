import { stampAcceptance } from '../../common/refund-policy-stamp';
import { refundPolicyAcceptance } from '../../common/refund-policy-acceptance';
import { moneyShadows } from '../../common/halala-shadow';
import { resolveWriteCurrency } from '../../common/minor-shadow';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Connection } from 'mongoose';
import { recordAudit } from '../../common/audit-record';
import { SlotService } from '../care/slot.service';
import { InstantRequestDto } from './instant-consultation.dto';
import { stampMarketFields } from '../markets/market-scope';
import { currentMarketContext } from '../markets/market-context';
import { isLicenceLapsed } from '../../common/provider-licence';
import { assertTelehealthConsent } from '../legal/telehealth-consent';

// M8 — instant consultation (docs/product/ORDERING_MODEL_2026-10-16.md phase M8). Owner decision 2026-12-11
// ("استشر الآن", Vezeeta-style): a separate entry lists the doctors available NOW and the PATIENT chooses one —
// no auto-assign. The chosen doctor still accepts or declines; only that doctor is notified. The legacy
// broadcast (no doctor_id, e.g. discuss-a-result) stays for old clients. Either way only licensed/approved,
// online doctors of the patient's OWN market are listed or notified. Nothing is charged before a doctor
// accepts. If nobody accepts before the timeout the request expires and the patient is offered the earliest
// slot or a refund. Telehealth consent (D-38) is asserted before the request is created, so no camera/mic/
// call/download surface is ever reached without it (the call-token gate re-checks at join time).

type Mode = 'video' | 'audio';
type Status = 'broadcasting' | 'accepted' | 'expired' | 'cancelled';
interface InstantRequest {
  id: string;
  patient_id: string;
  family_member_id: string | null;
  refund_policy_acceptance?: { accepted: true; at: Date; version: string };
  specialty: string;
  mode: Mode;
  status: Status;
  expires_at: Date;
  created_at: Date;
  notified_doctor_ids: string[];
  chosen_doctor_id?: string;
  market_id?: string;
  operator_id?: string;
  declined_by: string[];
  accepted_by?: string;
  appointment_id?: string;
  fallback_choice?: FallbackChoice;
  fallback_chosen_at?: Date;
}
export type FallbackChoice = 'earliest_slot' | 'refund';
/** One doctor's earliest bookable slot, in the wire shape both clients already parse. */
export interface EarliestSlot { doctor_id: string; starts_at: string }
interface ProfileRow {
  id: string; specialty?: string; status?: string; price_video?: number; price_audio?: number;
  type?: string; public_eligibility?: boolean; medical_review_status?: string; license_verified?: boolean;
  license_expiry_date?: unknown; market_id?: string; name_ar?: string; name_en?: string;
  academic_degree?: string; degree?: string; years_experience?: number; rating_avg?: number; rating_count?: number;
  price_online?: number;
}

const MODES: Mode[] = ['video', 'audio'];
const DEFAULT_TIMEOUT_SECONDS = 180;
const bad = (code: string) => new BadRequestException(code);

@Injectable()
export class InstantConsultationService implements OnModuleInit {
  constructor(
    @InjectConnection() private readonly conn: Connection,
    // The booking path's slot engine (care/slot.service): the fallback's earliest slot is computed from the
    // same source a normal booking lists, never re-derived here. Optional so unit doubles without the care
    // module keep constructing the service (the fallback then honestly reports no slot).
    @Optional() private readonly slots?: SlotService,
  ) {}

  /**
   * One open broadcast per patient is enforced by the database: a partial unique index on patient_id while the status is
   * broadcasting, so two simultaneous requests cannot both be created. One availability row per doctor. Idempotent.
   */
  async onModuleInit() {
    const requests = this.conn.collection('instant_consultations');
    await requests.createIndex({ id: 1 }, { unique: true, name: 'instant_id_unique' });
    await requests.createIndex({ specialty: 1, status: 1, expires_at: 1 }, { name: 'instant_specialty_open' });
    await requests.createIndex(
      { patient_id: 1 },
      { unique: true, partialFilterExpression: { status: 'broadcasting' }, name: 'instant_one_open_per_patient' },
    );
    await this.availability().createIndex({ doctor_id: 1 }, { unique: true, name: 'instant_availability_doctor_unique' });
  }

  private requests() { return this.conn.collection('instant_consultations'); }
  private availability() { return this.conn.collection('doctor_instant_availability'); }
  private profiles() { return this.conn.collection('provider_profiles'); }

  private async timeoutSeconds(): Promise<number> {
    const doc = await this.conn.collection('system_configs').findOne({ key: 'instant_consultation_timeout_seconds' }) as { value?: unknown } | null;
    const v = doc?.value;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : DEFAULT_TIMEOUT_SECONDS;
  }

  private async isOnline(doctorId: string): Promise<boolean> {
    const row = await this.availability().findOne({ doctor_id: doctorId }) as { online?: boolean } | null;
    return row?.online === true;
  }

  private async profileOf(doctorId: string): Promise<ProfileRow | null> {
    return this.profiles().findOne({ id: doctorId }) as unknown as Promise<ProfileRow | null>;
  }

  /**
   * Licensed/approved gate for instant consults — the same public-eligibility rule the doctor lists use
   * (care/care.service.ts publicProviderFilter): active, publicly eligible, medical review approved and a
   * verified, unlapsed licence. A doctor who fails any leg is never listed, notified or able to accept.
   */
  private isEligible(profile: ProfileRow | null | undefined): profile is ProfileRow {
    if (!profile) return false;
    if (profile.type !== undefined && profile.type !== 'doctor') return false;
    if (profile.status !== 'active' || profile.public_eligibility !== true) return false;
    if (profile.medical_review_status !== 'approved' || profile.license_verified !== true) return false;
    return !isLicenceLapsed(profile.license_expiry_date, Date.now(), currentMarketContext()?.timezone);
  }

  /**
   * Market isolation (EG/SA): a doctor serves only their own market. Legacy unstamped profiles belong to
   * the launch market (SA) only, so an Egypt patient never sees an unstamped/Saudi doctor and a Saudi
   * patient keeps seeing correct-market legacy doctors (a scoped read must not hide them).
   */
  private inMarket(profile: ProfileRow, marketId: string | undefined): boolean {
    if (!marketId) return true;
    if (profile.market_id) return profile.market_id === marketId;
    return marketId === 'SA';
  }

  /** Eligible doctors of a specialty in the request market; onlineOnly narrows to those available now. */
  private async eligibleDoctors(specialty: string | undefined, onlineOnly: boolean): Promise<ProfileRow[]> {
    const filter: Record<string, unknown> = {
      status: 'active', public_eligibility: true, medical_review_status: 'approved', license_verified: true,
    };
    if (specialty) filter.specialty = specialty;
    if (onlineOnly) {
      const online = await this.availability().find({ online: true }).toArray() as unknown as Array<{ doctor_id: string }>;
      if (online.length === 0) return [];
      filter.id = { $in: online.map((o) => o.doctor_id) };
    }
    const rows = await this.profiles().find(filter).toArray() as unknown as ProfileRow[];
    const marketId = currentMarketContext()?.market_id;
    return rows.filter((r) => this.isEligible(r) && this.inMarket(r, marketId));
  }

  /**
   * "استشر الآن": the doctors available right now for the patient to choose from (owner 2026-12-11).
   * Honest empty list when nobody eligible is online in this market — never padded with offline,
   * unapproved or other-market doctors.
   */
  async availableNow(specialty?: string, mode?: string) {
    const spec = typeof specialty === 'string' && specialty.trim() ? specialty.trim() : undefined;
    const m: Mode = mode === 'audio' ? 'audio' : 'video';
    const ctx = currentMarketContext();
    const doctors = (await this.eligibleDoctors(spec, true)).map((d) => {
      const price = m === 'video' ? (d.price_video ?? d.price_online) : (d.price_audio ?? d.price_online);
      return {
        doctor_id: d.id,
        name_ar: d.name_ar ?? null,
        name_en: d.name_en ?? null,
        specialty: d.specialty ?? null,
        degree: d.academic_degree ?? d.degree ?? null,
        years_experience: typeof d.years_experience === 'number' ? d.years_experience : null,
        rating_avg: typeof d.rating_avg === 'number' ? d.rating_avg : null,
        rating_count: typeof d.rating_count === 'number' ? d.rating_count : null,
        price: typeof price === 'number' ? price : null,
        currency: ctx?.currency ?? null,
        available: true,
      };
    });
    doctors.sort((a, b) => (b.rating_avg ?? 0) - (a.rating_avg ?? 0));
    return { doctors, market_id: ctx?.market_id ?? null, generated_at: new Date().toISOString() };
  }

  /**
   * The earliest bookable slot of one doctor for a remote (video/audio) consultation, from SlotService —
   * the same engine the booking path lists slots with (approved weekly schedule, leave and booked-slot
   * rules included). Instant modes are both remote, so both ride the 'video' schedule. Fourteen days is
   * the horizon SlotService.nextAvailable uses for its own card preview.
   */
  private async firstSlotStart(doctor: Record<string, unknown>): Promise<string | null> {
    if (!this.slots) return null;
    for (let i = 0; i < 14; i++) {
      const dateStr = new Date(Date.now() + i * 24 * 3600_000).toISOString().substring(0, 10);
      const r = await this.slots.slotsForDate(doctor as never, dateStr, 'video');
      const slot = r.slots.find((s) => s.available);
      if (slot) return slot.start;
    }
    return null;
  }

  /** Every eligible doctor of the specialty in this market with their earliest slot, soonest first (the fallback offer). */
  private async earliestSlots(specialty: string): Promise<EarliestSlot[]> {
    if (!this.slots) return [];
    const doctors = await this.eligibleDoctors(specialty, false) as unknown as Array<Record<string, unknown> & { id: string }>;
    const out: EarliestSlot[] = [];
    for (const d of doctors) {
      const start = await this.firstSlotStart(d);
      if (start) out.push({ doctor_id: d.id, starts_at: start });
    }
    out.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return out;
  }

  /** The fallback block of an expired request's view: real slots, computed at read time. */
  private async fallbackView(doc: InstantRequest) {
    const slots = await this.earliestSlots(doc.specialty);
    return {
      options: ['earliest_slot', 'refund'],
      earliest_slot: slots[0] ?? null,
      alternatives: slots.slice(1, 4),
      ...(doc.fallback_choice ? { choice: doc.fallback_choice } : {}),
    };
  }

  // ---------- doctor availability ----------

  async setAvailability(user: { id: string }, available: boolean) {
    const profile = await this.profileOf(user.id);
    if (!profile) throw new ForbiddenException('doctor_profile_required');
    // Only a licensed/approved doctor of this market may present as available now.
    if (available && (!this.isEligible(profile) || !this.inMarket(profile, currentMarketContext()?.market_id))) {
      throw new ForbiddenException('doctor_not_approved');
    }
    await this.availability().updateOne(
      { doctor_id: user.id },
      { $set: { online: available, updated_at: new Date() }, $setOnInsert: { doctor_id: user.id } },
      { upsert: true },
    );
    return { available };
  }

  // ---------- patient ----------

  /** Specialty and mode checked first; the broadcast happens only when an online doctor of the specialty exists. */
  async create(user: { id: string }, body: InstantRequestDto) {
    const specialty = typeof body.specialty === 'string' ? body.specialty.trim() : '';
    if (!specialty) throw bad('instant_specialty_required');
    if (!MODES.includes(body.mode as Mode)) throw bad('instant_mode_invalid');
    const mode = body.mode as Mode;
    // D-38 consent gate BEFORE the request (and therefore before any camera/mic/call/download surface):
    // a patient who has not accepted the current telehealth consent is refused here, not at join time.
    await assertTelehealthConsent(this.conn, user.id);

    // owner decision 2026-11-09: the refund policy is agreed before the request goes out
    const policyAcceptance = await stampAcceptance(this.conn, refundPolicyAcceptance(user as { role?: string }, body.refund_policy_accepted), 'consultation', body.refund_policy_hash);
    let familyMemberId: string | null = null;
    if (body.family_member_id) {
      const member = await this.conn.collection('family_members').findOne({
        id: body.family_member_id, is_deleted: { $ne: true }, $or: [{ user_id: user.id }, { patient_id: user.id }],
      }, { projection: { _id: 1 } });
      if (!member) throw new NotFoundException('family_member_not_found');
      familyMemberId = body.family_member_id;
    }

    const now = new Date();
    // A broadcast past its timeout no longer counts as open: close it first, so the one-open index does not block the patient.
    await this.requests().updateMany({ patient_id: user.id, status: 'broadcasting', expires_at: { $lte: now } }, { $set: { status: 'expired' } });
    const open = await this.requests().findOne({ patient_id: user.id, status: 'broadcasting', expires_at: { $gt: now } }, { projection: { _id: 1 } });
    if (open) throw new ConflictException('instant_request_open');

    const candidates = await this.eligibleDoctors(specialty, true);
    // Owner 2026-12-11: the patient chooses from the available-now list; only the chosen doctor is
    // notified (no auto-assign). A chosen doctor who went offline, lost eligibility or belongs to
    // another market since the list was drawn is refused honestly, never silently substituted.
    const chosenId = typeof body.doctor_id === 'string' && body.doctor_id.trim() ? body.doctor_id.trim() : null;
    if (chosenId && !candidates.some((c) => c.id === chosenId)) {
      throw new ConflictException('instant_doctor_unavailable');
    }
    const notified = chosenId ? [chosenId] : candidates.map((c) => c.id);
    if (notified.length === 0) {
      // Nothing is created. The patient is offered the earliest slot of the specialty (computed from the
      // booking path's slot engine) or other doctors of the specialty with theirs.
      const slots = await this.earliestSlots(specialty);
      throw new ConflictException({ message: 'instant_no_online_doctors', earliest_slot: slots[0] ?? null, alternatives: slots.slice(1, 4) });
    }

    const expiresAt = new Date(now.getTime() + (await this.timeoutSeconds()) * 1000);
    const doc: InstantRequest = {
      id: randomUUID(), patient_id: user.id, family_member_id: familyMemberId, ...(policyAcceptance ? { refund_policy_acceptance: policyAcceptance } : {}), specialty, mode, status: 'broadcasting',
      expires_at: expiresAt, created_at: now, notified_doctor_ids: notified, ...(chosenId ? { chosen_doctor_id: chosenId } : {}), declined_by: [],
      // SEC-3: the request is born stamped with its market; the appointment it spawns inherits it (below),
      // so a doctor accepting under another header cannot move the booking to another market.
      ...stampMarketFields({}),
    };
    try {
      await this.requests().insertOne(doc as unknown as Record<string, unknown>);
    } catch (e) {
      // A simultaneous request from the same patient won the partial unique index.
      if ((e as { code?: number }).code === 11000) throw new ConflictException('instant_request_open');
      throw e;
    }
    await recordAudit(this.conn, { action: 'instant_consultation.broadcast', user_id: user.id, role: 'patient', resource_kind: 'instant_consultation', resource_id: doc.id, details: { specialty, mode, doctors_notified: notified.length, ...(chosenId ? { chosen_doctor_id: chosenId } : {}) } });
    return { id: doc.id, status: 'broadcasting', expires_at: expiresAt, doctors_notified: notified.length, ...(chosenId ? { chosen_doctor_id: chosenId } : {}), payment_status: 'not_charged' };
  }

  /** Reads the request; a broadcast past its timeout is recorded as expired (nothing was charged). */
  private async current(id: string): Promise<InstantRequest> {
    const doc = await this.requests().findOne({ id }) as unknown as InstantRequest | null;
    if (!doc) throw new NotFoundException('instant_request_not_found');
    if (doc.status === 'broadcasting' && new Date(doc.expires_at).getTime() <= Date.now()) {
      await this.requests().updateOne({ id, status: 'broadcasting' }, { $set: { status: 'expired' } });
      return { ...doc, status: 'expired' };
    }
    return doc;
  }

  private async view(doc: InstantRequest) {
    const left = Math.max(0, Math.ceil((new Date(doc.expires_at).getTime() - Date.now()) / 1000));
    return {
      id: doc.id,
      status: doc.status,
      specialty: doc.specialty,
      mode: doc.mode,
      expires_at: doc.expires_at,
      seconds_left: doc.status === 'broadcasting' ? left : 0,
      payment_status: 'not_charged',
      ...(doc.chosen_doctor_id ? { chosen_doctor_id: doc.chosen_doctor_id } : {}),
      ...(doc.accepted_by ? { accepted_by: doc.accepted_by } : {}),
      ...(doc.appointment_id ? { appointment_id: doc.appointment_id } : {}),
      ...(doc.status === 'expired' ? { fallback: await this.fallbackView(doc) } : {}),
    };
  }

  async get(user: { id: string }, id: string) {
    const doc = await this.current(id);
    if (doc.patient_id !== user.id) throw new NotFoundException('instant_request_not_found');
    return this.view(doc);
  }

  async cancel(user: { id: string }, id: string) {
    const doc = await this.current(id);
    if (doc.patient_id !== user.id) throw new NotFoundException('instant_request_not_found');
    if (doc.status === 'accepted') throw new ConflictException('instant_already_accepted');
    if (doc.status === 'broadcasting') {
      await this.requests().updateOne({ id, status: 'broadcasting' }, { $set: { status: 'cancelled' } });
      return this.view({ ...doc, status: 'cancelled' });
    }
    return this.view(doc);
  }

  /**
   * The patient answers an expired request's fallback offer. 'earliest_slot' books the earliest slot the
   * booking engine still offers for the specialty (recomputed at choice time, so a slot taken since the
   * offer was shown is never booked) as a scheduled appointment with that doctor, claimed atomically off
   * the expired request exactly like a doctor's accept. 'refund' only records the choice: an instant
   * request is never charged before an accept (payment_status stays 'not_charged'), so there is nothing
   * to refund — the choice closes the offer, it does not move money.
   */
  async chooseFallback(user: { id: string }, id: string, choice: FallbackChoice) {
    const doc = await this.current(id);
    if (doc.patient_id !== user.id) throw new NotFoundException('instant_request_not_found');
    if (doc.status === 'accepted') throw new ConflictException('instant_already_accepted');
    if (doc.status !== 'expired') throw new ConflictException('instant_fallback_not_offered');
    if (doc.fallback_choice) throw new ConflictException('instant_fallback_already_chosen');
    const now = new Date();

    if (choice === 'refund') {
      const claim = await this.requests().updateOne(
        { id, status: 'expired', fallback_choice: { $exists: false } },
        { $set: { fallback_choice: 'refund', fallback_chosen_at: now } },
      );
      if (claim.matchedCount === 0) throw new ConflictException('instant_fallback_already_chosen');
      await recordAudit(this.conn, { action: 'instant_consultation.fallback_refund', user_id: user.id, role: 'patient', resource_kind: 'instant_consultation', resource_id: id, details: { payment_status: 'not_charged' } });
      return this.view({ ...doc, fallback_choice: 'refund' });
    }
    if (choice !== 'earliest_slot') throw bad('instant_fallback_choice_invalid');

    const slot = (await this.earliestSlots(doc.specialty))[0];
    if (!slot) throw new ConflictException('instant_fallback_unavailable');
    const profile = await this.profileOf(slot.doctor_id);
    const appointmentId = randomUUID();
    const claim = await this.requests().updateOne(
      { id, status: 'expired', fallback_choice: { $exists: false } },
      { $set: { status: 'accepted', accepted_by: slot.doctor_id, appointment_id: appointmentId, accepted_at: now, fallback_choice: 'earliest_slot', fallback_chosen_at: now } },
    );
    if (claim.matchedCount === 0) throw new ConflictException('instant_fallback_already_chosen');

    const price = doc.mode === 'video' ? profile?.price_video : profile?.price_audio;
    const slotStart = new Date(slot.starts_at);
    await this.conn.collection('appointments').insertOne({
      id: appointmentId,
      patient_id: doc.patient_id,
      family_member_id: doc.family_member_id,
      ...(doc.refund_policy_acceptance ? { refund_policy_acceptance: doc.refund_policy_acceptance } : {}),
      doctor_user_id: slot.doctor_id,
      provider_id: slot.doctor_id,
      service_type: 'consultation',
      mode: doc.mode,
      specialty: doc.specialty,
      instant: true,
      instant_request_id: doc.id,
      ...(doc.market_id ? { market_id: doc.market_id, ...(doc.operator_id ? { operator_id: doc.operator_id } : {}) } : stampMarketFields({})),
      status: 'scheduled',
      payment_status: 'not_charged',
      price: typeof price === 'number' ? price : 0,
      ...moneyShadows({ price: typeof price === 'number' ? price : 0 }, ['price'], resolveWriteCurrency()),   // same raw-insert shadow rule as a doctor's accept
      slot_start: slotStart,
      slot_end: new Date(slotStart.getTime() + 30 * 60_000),
      createdAt: now,
      updatedAt: now,
    });
    await recordAudit(this.conn, { action: 'instant_consultation.fallback_booked', user_id: user.id, role: 'patient', resource_kind: 'instant_consultation', resource_id: id, details: { appointment_id: appointmentId, doctor_id: slot.doctor_id, slot_start: slot.starts_at } });
    return this.view({ ...doc, status: 'accepted', accepted_by: slot.doctor_id, appointment_id: appointmentId, fallback_choice: 'earliest_slot' });
  }

  // ---------- doctor ----------

  /** Open requests of the doctor's specialty that the doctor was told about, while the doctor is online. */
  async openForDoctor(user: { id: string }) {
    if (!(await this.isOnline(user.id))) return [];
    const profile = await this.profileOf(user.id);
    if (!profile?.specialty) return [];
    const rows = await this.requests().find({
      specialty: profile.specialty, status: 'broadcasting', expires_at: { $gt: new Date() },
      notified_doctor_ids: user.id, declined_by: { $ne: user.id },
    }).sort({ created_at: 1 }).toArray() as unknown as InstantRequest[];
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private async assertCanAct(user: { id: string }, doc: InstantRequest) {
    if (!(await this.isOnline(user.id))) throw new ForbiddenException('doctor_offline');
    const profile = await this.profileOf(user.id);
    if (!profile?.specialty || profile.specialty !== doc.specialty || !doc.notified_doctor_ids.includes(user.id)) {
      throw new ForbiddenException('not_your_specialty');
    }
    if (!this.isEligible(profile) || !this.inMarket(profile, doc.market_id)) {
      throw new ForbiddenException('doctor_not_approved');
    }
    return profile;
  }

  /** The first accept claims the request in one conditional update; a later accept finds it taken. */
  async accept(user: { id: string }, id: string) {
    const doc = await this.current(id);
    const profile = await this.assertCanAct(user, doc);
    if (doc.status === 'accepted') throw new ConflictException('instant_already_taken');
    if (doc.status !== 'broadcasting') throw new ConflictException('instant_request_closed');

    const appointmentId = randomUUID();
    const now = new Date();
    const claim = await this.requests().updateOne(
      { id, status: 'broadcasting', expires_at: { $gt: now } },
      { $set: { status: 'accepted', accepted_by: user.id, appointment_id: appointmentId, accepted_at: now } },
    );
    if (claim.matchedCount === 0) {
      const latest = await this.requests().findOne({ id }, { projection: { status: 1 } }) as { status?: string } | null;
      throw new ConflictException(latest?.status === 'accepted' ? 'instant_already_taken' : 'instant_request_closed');
    }

    const price = doc.mode === 'video' ? profile.price_video : profile.price_audio;
    await this.conn.collection('appointments').insertOne({
      id: appointmentId,
      patient_id: doc.patient_id,
      family_member_id: doc.family_member_id,
      ...(doc.refund_policy_acceptance ? { refund_policy_acceptance: doc.refund_policy_acceptance } : {}),
      doctor_user_id: user.id,
      provider_id: user.id,
      service_type: 'consultation',
      mode: doc.mode,
      specialty: doc.specialty,
      instant: true,
      instant_request_id: doc.id,
      ...(doc.market_id ? { market_id: doc.market_id, ...(doc.operator_id ? { operator_id: doc.operator_id } : {}) } : stampMarketFields({})),
      status: 'scheduled',
      payment_status: 'not_charged',
      price: typeof price === 'number' ? price : 0,
      ...moneyShadows({ price: typeof price === 'number' ? price : 0 }, ['price'], resolveWriteCurrency()),   // R11 P1 + money step M5: a raw insert adds its own shadows (halalas for the Saudi currency, minor + currency always)
      createdAt: now,
      updatedAt: now,
    });
    await recordAudit(this.conn, { action: 'instant_consultation.accepted', user_id: user.id, role: 'doctor', resource_kind: 'instant_consultation', resource_id: id, details: { appointment_id: appointmentId } });
    return { appointment_id: appointmentId };
  }

  async decline(user: { id: string }, id: string) {
    const doc = await this.current(id);
    await this.assertCanAct(user, doc);
    await this.requests().updateOne({ id }, { $addToSet: { declined_by: user.id } });
    return { declined: true };
  }
}
