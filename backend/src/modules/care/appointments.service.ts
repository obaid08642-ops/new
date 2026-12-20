import { SlotService } from './slot.service';
import { SLOT_BUFFER_MS } from './slot-overlap';
import { outcomeFor } from '../provider-no-show/provider-no-show-rules';
import { stampAcceptance } from '../../common/refund-policy-stamp';
import { refundPolicyAcceptance } from '../../common/refund-policy-acceptance';
import { ProviderNoShowService } from '../provider-no-show/provider-no-show.service';
import { resolveFamilyMemberId } from '../../common/family-member';
import { buildFollowUpActions } from './follow-up-actions';
import { assertPaymentMethod } from '../../common/payment-policy';
import { MedicalAccessLogService, logMedicalRead } from '../../common/pdpl-compliance.module';
import { escapeRegex } from '../../common/slug.util';
import { pickAttribution } from '../../common/attribution';
import { Injectable, BadRequestException, NotFoundException, ForbiddenException, ConflictException, Logger, Inject, Optional } from '@nestjs/common';
import { Model, Connection } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Appointment, AppointmentDocument, APPT_STATES, APPT_TRANSITIONS, ApptState, ServiceType } from '../../schemas/appointment.schema';
import { ProviderProfile, ProviderProfileDocument } from '../../schemas/provider-profile.schema';
import { UserRole, ProviderType, ProviderStatus, SPECIALTY_MASTER } from '../../common/enums';
import { LICENCE_LAPSE_CANCEL_EVENT, LICENCE_LAPSE_CANCEL_REASON, type LicenceLapseCancelEvent } from '../../common/licence-lapse-cancel';
import { WorkflowEngineService } from '../workflow-engine/workflow-engine.module';
import { InsuranceFlowService } from '../insurance-engine/insurance-engine.module';
import { SlotLocksService } from '../slot-locks/slot-locks.module';
import { AppointmentRepository } from "./repositories/appointment.repository";
import { ProviderProfileRepository } from "./repositories/providerprofile.repository";
import { hasEffectiveRole } from '../../common/auth.guard';
import { DEFAULT_REFUND_POLICY } from '../refund-policy/refund-policy.defaults';
import { KillSwitchesService } from '../kill-switches/kill-switches.service';
import { isOnlineConsultation } from '../chat/consultation-window';
import { assertTelehealthConsent } from '../legal/telehealth-consent';
import { consultationPricing } from './consultation-pricing';
import { buildQuote, readQuoteVatRate } from '../../common/quote';
import { PAYMENT_METHODS_BY_CONTEXT } from '../../common/payment-policy';
import { isLicenceLapsed } from '../../common/provider-licence';
import { applyOrdersMarketScope, resolveOrdersMarketScope } from '../markets/orders-market-scope';

/**
 * Appointment lifecycle service.
 * - State machine: PENDING → CONFIRMED → CHECKED_IN → IN_PROGRESS → COMPLETED
 * - Card payments: stay PENDING until payment.completed webhook confirms.
 * - Cash / insurance: auto-confirm on creation (instant booking).
 */
@Injectable()
export class AppointmentsService {
  private readonly logger = new Logger(AppointmentsService.name);

  constructor(
    @Inject('AppointmentRepository') private apptModel: AppointmentRepository,
    @Inject('ProviderProfileRepository') private providerModel: ProviderProfileRepository,
    @InjectConnection() private connection: Connection,
    private events: EventEmitter2,
    private engine: WorkflowEngineService,
    private insurance: InsuranceFlowService,
    @Optional() private locks?: SlotLocksService,
    @Optional() private readonly killSwitches?: KillSwitchesService,
    @Optional() private readonly accessLog?: MedicalAccessLogService,
    @Optional() private readonly noShow?: ProviderNoShowService,
    @Optional() private readonly slotService?: SlotService,
  ) {}

  /**
   * Family on-behalf check: the booker must share a family group with the
   * patient and either own the group or hold the 'booking' permission.
   */
  private async assertFamilyBookingRight(bookerId: string, patientId: string) {
    const group: any = await this.connection.db.collection('family_groups').findOne({
      is_deleted: { $ne: true },
      'members.user_id': { $all: [bookerId, patientId] },
    });
    if (!group) throw new ForbiddenException('patient is not a member of your family group');
    if (group.owner_id === bookerId) return;
    const me = (group.members || []).find((m: any) => m.user_id === bookerId);
    if (!me?.permissions?.includes('booking')) {
      throw new ForbiddenException('you do not have the booking permission for this member');
    }
  }

  /** ===== Create ===== */

  /**
   * 660: resolve a prescription line to its catalogue medicine id by exact name
   * (any stored language). Null when the line names no catalogue item.
   */
  private async resolvePrescriptionMedicineId(name: unknown): Promise<string | null> {
    const needle = String(name || '').trim();
    if (!needle) return null;
    try {
      const col = (this.connection as any)?.collection?.('medicines') ?? (this.connection as any)?.db?.collection?.('medicines');
      if (!col) return null;
      // One exact (case-insensitive) name lookup, never a scan of the whole ~21k catalogue in memory.
      const exact = new RegExp(`^${escapeRegex(needle)}$`, 'i');
      const or = ['name_ar', 'name_en', 'translations.ur.name', 'translations.hi.name', 'translations.bn.name', 'translations.tl.name', 'translations.fil.name']
        .map((field) => ({ [field]: exact }));
      const hit: any = await col.findOne({ $or: or }, { projection: { _id: 0, id: 1 } });
      return hit?.id || null;
    } catch {
      return null;
    }
  }

  /** 661/683: the consultation outcome's lab + radiology referrals, if the doctor issued any. */
  private async outcomeReferrals(appt: any): Promise<{ lab_tests: string[]; radiology_scans: string[] } | null> {
    try {
      const col = (this.connection as any)?.collection?.('encounterreferrals') ?? (this.connection as any)?.db?.collection?.('encounterreferrals');
      if (!col || !appt?._id) return null;
      const ref: any = await col.findOne({ appointment_id: appt._id });
      if (!ref) return null;
      return { lab_tests: ref.requested_lab_tests || [], radiology_scans: ref.requested_radiology_scans || [] };
    } catch {
      return null;
    }
  }

  /**
   * D-38: the first online (video) consultation needs the current telehealth_consent (legal/telehealth-consent.ts).
   * Throws telehealth_consent_required when it has not been accepted. When the deployment publishes no such policy
   * (or the connection double has no collections), booking proceeds as before.
   */
  private async assertTelehealthConsent(accountId: string): Promise<void> {
    await assertTelehealthConsent(this.connection, accountId);
  }

  async create(user: any, body: {
    doctor_id: string;
    service_type: ServiceType;
    slot_start: string; // ISO
    duration_minutes?: number;
    patient_notes?: string;
    symptoms?: string[];
    visit_location?: { lat: number; lng: number; address: string };
    payment_method?: 'cash' | 'card' | 'insurance';
    insurance_provider?: string;
    insurance_member_id?: string;
    for_member_id?: string; // family booking on behalf of a member
    refund_policy_accepted?: boolean; // the patient ticked "I agree" to the refund policy shown before payment
    refund_policy_hash?: string; // the hash of the refund policy the screen showed (409 refund_policy_changed when the table changed since)
    sick_leave_requested?: boolean; // PT-08: a request for a sick leave with this consultation
    family_member_id?: string; // owner decision 1: the family member this visit is FOR (the caller stays the patient who books and pays)
    slot_lock_id?: string; // optional 10-min hold from POST /slot-locks/reserve (consumed on success, released on failure)
    follow_up_of?: string; // follow-up appointment link to original appointment (same patient and doctor)
  }) {
    if (!body?.doctor_id || !body?.service_type || !body?.slot_start) {
      throw new BadRequestException('doctor_id, service_type, slot_start required');
    }
    // Issue 955: the admin kill switch for remote consultations refuses new video/voice bookings before anything is held (a switched-off service answers its own code, not the tick's).
    if (isOnlineConsultation({ service_type: body.service_type })) await this.killSwitches?.assertOn('online_consultations');
    // owner decision 2026-11-09: the refund policy is agreed before anything is held or booked
    const policyAcceptance = await stampAcceptance(this.connection, refundPolicyAcceptance(user, body.refund_policy_accepted), 'consultation', body.refund_policy_hash);
    // On-behalf family booking: patient becomes the member, booker is audited
    let patientId: string = user.id;
    let bookedBy: string | undefined;
    // owner decision 1: `family_member_id` (a member of the caller's family list) keeps the caller as the patient and only records who it is for;
    // `for_member_id` (issue 684) moves the visit to another account in the family group. They are two different things: not both.
    if (body.family_member_id && body.for_member_id) throw new BadRequestException('family_member_id_and_for_member_id_exclusive');
    const familyMemberId = body.family_member_id ? await resolveFamilyMemberId((this.connection as any).db ?? this.connection, user.id, body.family_member_id) : undefined;
    if (body.for_member_id && body.for_member_id !== user.id) {
      await this.assertFamilyBookingRight(user.id, body.for_member_id);
      patientId = body.for_member_id;
      bookedBy = user.id;
    }
    // Enforce Nabd payment policy: online → card only; home → card/insurance; clinic → all
    const pm = body.payment_method || (body.service_type === 'clinic' ? 'cash' : 'card');
    const svcCtx = body.service_type === 'video' ? 'online_consultation' : body.service_type === 'home' ? 'home_visit' : 'in_clinic';
    assertPaymentMethod(pm, svcCtx);
    const doctor = await this.providerModel.findOne({ id: body.doctor_id, type: ProviderType.DOCTOR, status: ProviderStatus.ACTIVE });
    if (!doctor) throw new NotFoundException('doctor_not_found');
    // Owner decision 2026-10-24: bookings stop the moment the SCFHS licence date passes; the daily monitor then suspends the
    // account, this check closes the hours in between.
    // A2 (owner 2026-11-17): valid through the end of the expiry day in Riyadh time (common/provider-licence.ts); the same rule now guards every provider type.
    if (isLicenceLapsed((doctor as any).license_expiry_date)) {
      throw new BadRequestException('doctor_license_expired');
    }
    // The doctor's own block list (provider-ops blacklist, kept in step with the patient file's `blocked`): a blocked patient cannot book.
    if (await this.isBlockedByDoctor([(doctor as any).user_id, (doctor as any).account_id], patientId)) {
      throw new ForbiddenException('booking_declined_by_provider');
    }
    if (!doctor.consultation_modes?.includes(body.service_type)) {
      throw new BadRequestException(`doctor does not support service_type=${body.service_type}`);
    }
    // D-38: the first online (video) consultation needs telehealth_consent. Skipped when
    // the deployment configures no such policy, so unit doubles without collections keep working.
    // The account that books (and accepts in the app or on the web) is the one asked: a guardian booking for a family
    // member accepts for that visit, since the member has no session of their own to accept with.
    if (body.service_type === 'video') {
      await this.assertTelehealthConsent(user.id);
    }
    const slotStart = new Date(body.slot_start);
    if (isNaN(slotStart.getTime()) || slotStart.getTime() < Date.now() + 5 * 60_000) {
      throw new BadRequestException('slot_start must be in the future');
    }
    // 15-minute granularity rule
    if (slotStart.getMinutes() % 15 !== 0 || slotStart.getSeconds() !== 0 || slotStart.getMilliseconds() !== 0) {
      throw new BadRequestException('slot_start must be exactly on a 15-minute boundary (e.g., 00, 15, 30, 45)');
    }

    const duration = body.duration_minutes || 30;
    const slotEnd = new Date(slotStart.getTime() + duration * 60_000);
    const paddedEnd = new Date(slotEnd.getTime() + SLOT_BUFFER_MS); // 5-minute buffer between appointments (shared rule: slot-overlap.ts, Q37)

    // Overlap Prevention Rule
    const overlapping = await this.apptModel.findOne({
      doctor_id: doctor.id,
      status: { $in: [APPT_STATES.PENDING, APPT_STATES.CONFIRMED, APPT_STATES.CHECKED_IN, APPT_STATES.IN_PROGRESS] },
      $or: [
        { slot_start: { $lt: paddedEnd }, slot_end: { $gt: slotStart } }, // The slot + buffer overlaps with an existing appointment
      ]
    });
    if (overlapping) {
      throw new ConflictException('slot_already_booked_or_conflicts_with_buffer');
    }

    // someone else's unexpired hold on this slot also refuses the booking (the hold protects the patient who reserved it)
    if (this.locks) await this.locks.assertNotHeldByOther(user, doctor.id, slotStart, slotEnd);

    // Optional slot hold (POST /slot-locks/reserve): validated before any
    // write so a mismatched/expired lock fails fast without side effects.
    const lockId: string | undefined = (body as any)?.slot_lock_id;
    if (lockId) {
      if (!this.locks) throw new BadRequestException('slot_lock_not_supported');
      await this.locks.validateForBooking(user, lockId, {
        provider_id: doctor.id,
        slot_start: slotStart,
        booking_kind: 'consultation',
      });
    }

    // Home visits don't require an inline location — patient can refine later from /tracking
    if (body.service_type === 'home' && body.visit_location && !body.visit_location?.lat) {
      // Only enforce if a partial location object was passed
      throw new BadRequestException('visit_location.lat required when visit_location is provided');
    }

    // Price snapshot: the doctor's price for the visit type, the platform fee and (home) the home fees; the quote reads the same function.
    const { price, service_fee, home_visit_fee, transportation_fee, total_price } = consultationPricing(doctor, body.service_type);

    // Insert — unique index will throw on double-booking
    // Insurance bookings require a saved policy first (BR-2.2): fail before
    // creating the appointment so no orphan booking remains.
    if (pm === 'insurance') {
      const prof: any = await this.connection.collection('patient_profiles').findOne({ user_id: patientId });
      const ins = prof?.insurance || null;
      if (!(ins && (ins.company_id || ins.provider || ins.policy_number))) {
        throw new BadRequestException('NO_INSURANCE_POLICY');
      }
    }

    // Follow-up appointment: validate that the original appointment exists,
    // belongs to the same patient and doctor, and is in a completed state.
    let followUpOf: string | undefined;
    if (body.follow_up_of) {
      const original = await this.apptModel.findOne({ id: body.follow_up_of });
      if (!original) throw new NotFoundException('original_appointment_not_found');
      if (original.patient_id !== patientId) throw new ForbiddenException('follow_up_patient_mismatch');
      if (original.doctor_id !== doctor.id) throw new ForbiddenException('follow_up_doctor_mismatch');
      if (original.status !== APPT_STATES.COMPLETED) throw new BadRequestException('original_appointment_not_completed');
      followUpOf = original.id;
    }

    try {
      const appt = await this.apptModel.create({
        patient_id: patientId,
        booked_by_user_id: bookedBy,
        ...(policyAcceptance ? { refund_policy_acceptance: policyAcceptance } : {}),
        ...(body.sick_leave_requested === true ? { sick_leave_requested: true } : {}),
        ...(familyMemberId ? { family_member_id: familyMemberId } : {}),
        doctor_id: doctor.id,
        doctor_user_id: doctor.user_id,
        service_type: body.service_type,
        slot_start: slotStart,
        slot_end: slotEnd,
        duration_minutes: duration,
        status: APPT_STATES.PENDING,
        price,
        service_fee,
        home_visit_fee,
        transportation_fee,
        total_price,
        patient_notes: body.patient_notes,
        symptoms: body.symptoms || [],
        visit_location: body.visit_location,
        // P17-17.5: campaign attribution for the campaign report.
        attribution: pickAttribution(body) ?? undefined,
        payment_method: pm,
        insurance_provider: body.insurance_provider,
        insurance_member_id: body.insurance_member_id,
        follow_up_of: followUpOf,
        state_history: [
          { state: APPT_STATES.PENDING, at: new Date(), by_user_id: user.id, by_role: user.role || UserRole.PATIENT, note: 'created' },
        ],
      });

      // Bind the validated hold to this booking. Best-effort: the booking is
      // already persisted, so a confirm failure must not fail the booking —
      // the 10-minute TTL reaps the dangling hold automatically.
      if (lockId && this.locks) {
        await this.locks.confirm(user, lockId, appt.id).catch(() => null);
      }

      await this.engine.announceCreated({ kind: 'consultation', entity_id: appt.id, actor_account_id: user.id, actor_role: 'patient', patient_account_id: patientId, meta: { doctor_id: doctor.id, service_type: body.service_type, slot_start: slotStart, price, total_price } });

      // Card payments stay PENDING until payment.completed webhook confirms.
      // Cash & insurance auto-confirm immediately (instant booking UX).
      if (pm !== 'card') {
        await this.transition(appt.id, APPT_STATES.CONFIRMED, { id: 'system', role: 'system' }, `auto-confirmed (${pm})`);
        this.events.emit('appointment.confirmed', { id: appt.id });
      }

      const refreshed = await this.apptModel.findOne({ id: appt.id }, { _id: 0, __v: 0 });
      this.events.emit('appointment.created', { id: appt.id, patient_id: patientId, doctor_id: doctor.id, total_price });
      let insurance_request_id: string | null = null;
      if (pm === 'insurance') {
        // Raises NO_INSURANCE_POLICY when the patient has no saved policy,
        // so the app redirects to add-policy before booking (BR-2.2).
        const req = await this.insurance.createRequest(
          { id: user.id, full_name: (user as any).full_name },
          { booking_kind: 'consultation', booking_id: appt.id },
        );
        insurance_request_id = (req as any)?.id || null;
      }
      const out = refreshed?.toObject();
      if (out && insurance_request_id) out.insurance_request_id = insurance_request_id;
      return out;
    } catch (e: any) {
      // Release the validated hold so the user can retry immediately instead
      // of waiting out the 10-minute TTL. Never masks the original error.
      if (lockId && this.locks) await this.locks.releaseQuietly(user, lockId);
      if (e?.code === 11000) {
        throw new ConflictException('slot_already_booked');
      }
      throw e;
    }
  }

  private async isDoctorOwner(appt: any, user: any): Promise<boolean> {
    const profile: any = await this.providerModel.findOne({ id: appt.doctor_id, type: ProviderType.DOCTOR });
    if (!profile) return false;
    const actorIds = [user?.id, user?.account_id, user?.provider_id, user?.provider_profile_id].filter(Boolean);
    const doctorIds = [profile.id, profile.user_id, profile.account_id].filter(Boolean);
    return actorIds.some((id) => doctorIds.includes(id));
  }

  /** Hospital acting on an appointment of a doctor linked to it (provider_accounts.facility_id, set on invitation accept). */
  private async isFacilityOwner(appt: any, user: any): Promise<boolean> {
    if (!hasEffectiveRole(user, UserRole.HOSPITAL) || !user?.id) return false;
    const profile: any = await this.providerModel.findOne({ id: appt.doctor_id, type: ProviderType.DOCTOR });
    const accountIds = [profile?.account_id, profile?.user_id, appt.doctor_user_id].filter(Boolean).map(String);
    if (!accountIds.length) return false;
    const linked = await this.connection.collection('provider_accounts')
      .findOne({ $or: [{ id: { $in: accountIds } }, { user_id: { $in: accountIds } }], facility_id: String(user.id) } as any, { projection: { _id: 1 } });
    return !!linked;
  }

  /**
   * `booker`: the family member who booked and paid for someone else (684) may also read the booking, preview its
   * refund and cancel it; never join the call, read the medical summary or move its state.
   */
  private async assertAppointmentAccess(appt: any, user: any, opts: { booker?: boolean } = {}): Promise<void> {
    if (user?.role === UserRole.ADMIN || user?.role === UserRole.SUPER_ADMIN) return;
    if (appt.patient_id === user?.id) return;
    if (opts.booker && appt.booked_by_user_id && appt.booked_by_user_id === user?.id) return;
    if (await this.isDoctorOwner(appt, user)) return;
    if (await this.isFacilityOwner(appt, user)) return;
    throw new ForbiddenException();
  }

  /** ===== Read ===== */
  /** Admin oversight list (any status, newest first). */
  async adminList(limit = 50, status?: ApptState) {
    const q: any = {};
    if (status) q.status = status;
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const rows: any[] = await this.apptModel.find(q, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(limit).lean().catch(() => []);
    // The oversight list says who and with whom (two batched lookups for the page, never one per row).
    const patientIds = [...new Set(rows.map((r) => r.patient_id).filter(Boolean).map(String))];
    const doctorIds = [...new Set(rows.map((r) => r.doctor_id).filter(Boolean).map(String))];
    const [patients, doctors]: [any[], any[]] = await Promise.all([
      patientIds.length
        ? this.connection.collection('users').find({ $or: [{ id: { $in: patientIds } }, { _id: { $in: patientIds } as any }] } as any).project({ id: 1, full_name: 1 }).toArray().catch(() => [])
        : Promise.resolve([]),
      doctorIds.length
        ? this.providerModel.find({ id: { $in: doctorIds }, type: ProviderType.DOCTOR }, { id: 1, name_ar: 1, name: 1, _id: 0 }).lean().catch(() => [])
        : Promise.resolve([]),
    ]);
    const patientName = new Map<string, string>();
    for (const u of patients) { const n = u.full_name; if (n) { if (u.id) patientName.set(String(u.id), n); if (u._id) patientName.set(String(u._id), n); } }
    const doctorName = new Map(doctors.map((d: any) => [String(d.id), d.name_ar || d.name || null]));
    return rows.map((r) => ({ ...r, patient_name: patientName.get(String(r.patient_id)) ?? null, doctor_name: doctorName.get(String(r.doctor_id)) ?? null }));
  }
  async listMine(user: any, status?: ApptState) {
    const q: any = {};
    // Admins can view all appointments
    if (user.role === UserRole.ADMIN) {
        // no additional filter
    } else if (user.role === UserRole.DOCTOR || user.provider_type === ProviderType.DOCTOR || user.providerType === ProviderType.DOCTOR) {
        const profile = await this.providerModel.findOne({
          type: ProviderType.DOCTOR,
          $or: [{ user_id: user.id }, { account_id: user.id }, { id: user.id }],
        });
        if (!profile) return [];
        q.doctor_id = profile.id;
    } else {
        q.patient_id = user.id;
    }
    if (status) q.status = status;
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const rows: any[] = await this.apptModel.find(q, { _id: 0, __v: 0 }).sort({ slot_start: -1 }).limit(200).lean();
    // needs-review 2-web#7: the list carries the doctor's name and the specialty in every locale, like the detail
    // (one lookup for all the doctors of the page), so the appointments list can say who and what.
    const ids = [...new Set(rows.map((r) => r.doctor_id).filter(Boolean))];
    const doctors: any[] = ids.length
      ? await this.providerModel.find({ id: { $in: ids }, type: ProviderType.DOCTOR }, { id: 1, name_ar: 1, name: 1, specialty_ar: 1, specialty: 1, _id: 0 }).lean()
      : [];
    const byId = new Map(doctors.map((d) => [d.id, d]));
    return rows.map((r) => {
      const doctor: any = byId.get(r.doctor_id);
      if (!doctor) return r;
      const slug = doctor.specialty || doctor.specialty_ar;
      const entry = SPECIALTY_MASTER.find((x) => x.slug === slug);
      const specialtyAr = (entry?.name_ar || doctor.specialty_ar || doctor.specialty) ?? null;
      return { ...r, doctor_name: doctor.name_ar || doctor.name || null, specialty_id: slug || null, specialty_ar: specialtyAr, specialty_name_ar: entry?.name_ar ?? specialtyAr, specialty_name_en: entry?.name_en ?? null };
    });
  }

  async one(user: any, id: string) {
    const appt = await this.apptModel.findOne({ id }, { _id: 0, __v: 0 });
    if (!appt) throw new NotFoundException();
    // Authorization: patient owner OR the doctor's provider identity OR admin.
    await this.assertAppointmentAccess(appt, user, { booker: true });

    const obj: any = appt.toObject();
    // 2-app#3: the doctor's position is shared only while the doctor is on the way
    if (String(obj.status) !== APPT_STATES.EN_ROUTE) delete obj.doctor_position;
    
    // B-1: follow-up linkage, both directions. `follow_up_of` is stored at
    // booking time (same patient + doctor, original completed — validated in
    // create); the original also lists its follow-ups so clients can render
    // the "follow-up link to the original appointment" (#802 app, #807 web).
    // Follow-ups share this appointment's patient and doctor by construction,
    // so no additional access check is needed beyond the one above.
    // Enrichment only: a lookup failure must never break the core read.
    let followUps: any[] = [];
    try {
      const children: any[] = await this.apptModel
        .find({ follow_up_of: obj.id }, { _id: 0, __v: 0 })
        .sort({ slot_start: 1 })
        .lean();
      followUps = (children || []).map((c: any) => ({
        id: c.id,
        slot_start: c.slot_start,
        status: c.status,
        service_type: c.service_type,
      }));
    } catch {
      followUps = [];
    }
    obj.follow_ups = followUps;

    // After a completed visit the patient (or the person who booked it) sees what to do next: the prescription to order
    // from a pharmacy and the open lab and scan items of the doctor's order. Enrichment only: it never breaks the read.
    obj.follow_up_actions = [];
    if (obj.status === APPT_STATES.COMPLETED && (user?.id === appt.patient_id || (appt.booked_by_user_id && user?.id === appt.booked_by_user_id))) {
      try {
        const order: any = await (this.connection as any)?.collection?.('medical_orders')?.findOne({ appointment_id: { $eq: String(obj.id) }, patient_id: { $eq: String(appt.patient_id) } }, { projection: { _id: 0, id: 1, prescription_id: 1, valid_until: 1, items: 1 } });
        obj.follow_up_actions = buildFollowUpActions(obj.prescriptions, order ?? null);
      } catch { obj.follow_up_actions = []; }
    }
    
    // Q-16: video appointments carry what the call screen needs (room route).
    if (obj.service_type === 'video') {
      const joinable = [APPT_STATES.CONFIRMED, APPT_STATES.CHECKED_IN, APPT_STATES.IN_PROGRESS].includes(obj.status);
      obj.call = { room: `appt_${obj.id}`, join_path: `/care/appointments/${obj.id}/call`, joinable };
    }
    // Q-17: clients read `consultation_type`; the stored field is `service_type`.
    if (!obj.consultation_type && obj.service_type) obj.consultation_type = obj.service_type;
    // Fetch doctor info to attach name and specialty (Q-19: id + every locale
    // from SPECIALTY_MASTER, the single source — specialty_ar kept for compat).
    const doctor: any = await this.providerModel.findOne({ id: obj.doctor_id, type: ProviderType.DOCTOR }, { name_ar: 1, specialty_ar: 1, specialty: 1, name: 1, _id: 0 });
    if (doctor) {
      obj.doctor_name = doctor.name_ar || doctor.name;
      const slug = doctor.specialty || doctor.specialty_ar;
      const entry = SPECIALTY_MASTER.find((s) => s.slug === slug);
      obj.specialty_id = slug || null;
      obj.specialty_ar = (entry?.name_ar || doctor.specialty_ar || doctor.specialty) ?? null;
      obj.specialty_name_ar = entry?.name_ar ?? obj.specialty_ar;
      obj.specialty_name_en = entry?.name_en ?? null;
    }

    
    // No queue or wait-time source exists: nothing is invented here (the waiting room shows the wait only when sent).

    // D-26: every booking the patient reads says what a cancel right now would refund.
    if (user?.role === UserRole.PATIENT || user?.id === appt.patient_id) {
      const { refundPercentage } = await this.calculateRefund(appt, user);
      obj.cancellation = {
        refund_now: { percent: refundPercentage, amount: Math.round((Number(appt.total_price || 0) * refundPercentage) / 100) },
      };
    }

    return obj;
  }

  /** ===== Transition primitives ===== */
  async transition(id: string, to: ApptState, actor: any, note?: string) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    const isInternalSystemTransition = actor?.id === 'system' && actor?.role === 'system';
    // The person who booked for a dependant may CANCEL it (cancel() already lets them in and refunds them): without `booker` here the guardian passed that check and was then refused 403 by this one.
    // Every other move (confirm, start, finish...) stays with the patient, the doctor and the facility.
    if (!isInternalSystemTransition) await this.assertAppointmentAccess(appt, actor, { booker: to === APPT_STATES.CANCELLED });
    const allowed = APPT_TRANSITIONS[appt.status] || [];
    if (!allowed.includes(to)) {
      throw new BadRequestException(`Invalid transition ${appt.status} → ${to}`);
    }
    return await this.engine.apply({
      kind: 'consultation', entity_id: appt.id, from_domain: appt.status, to_domain: to,
      actor_account_id: actor.id, actor_role: actor.role, patient_account_id: appt.patient_id, reason: note,
      mutate: async () => {
        appt.status = to;
        appt.state_history.push({ state: to, at: new Date(), by_user_id: actor.id, by_role: actor.role, note });
        if (to === APPT_STATES.CONFIRMED) appt.confirmed_at = new Date();
        if (to === APPT_STATES.COMPLETED) appt.completed_at = new Date();
        await appt.save();
        // The consultation start also carries what the loyalty "guaranteed appointment" credit needs (slot, check-in, start).
        const stamp = (state: string) => (appt.state_history as any[]).filter((h) => h?.state === state).map((h) => h.at)[0] ?? null;
        this.events.emit(`appointment.${to.toLowerCase()}`, to === APPT_STATES.IN_PROGRESS
          ? { id, actor: actor.id, patient_id: appt.patient_id, service_type: appt.service_type, slot_start: appt.slot_start, checked_in_at: stamp(APPT_STATES.CHECKED_IN), started_at: stamp(APPT_STATES.IN_PROGRESS) }
          : { id, actor: actor.id });
        return appt.toObject();
      },
    });
  }

  /** What a consultation with this doctor costs for this visit type: every line, VAT and the total, from the function the booking charges by. */
  async quote(doctorId: unknown, serviceType: unknown) {
    if (typeof doctorId !== 'string' || !doctorId.trim()) throw new BadRequestException('doctor_id_required');
    if (serviceType !== 'clinic' && serviceType !== 'video' && serviceType !== 'home') throw new BadRequestException('service_type_invalid');
    const doctor: any = await this.providerModel.findOne({ id: { $eq: doctorId.trim() }, type: ProviderType.DOCTOR, status: ProviderStatus.ACTIVE });
    if (!doctor) throw new NotFoundException('doctor_not_found');
    if (!doctor.consultation_modes?.includes(serviceType)) throw new BadRequestException(`doctor does not support service_type=${serviceType}`);
    const p = consultationPricing(doctor, serviceType);
    const context = serviceType === 'video' ? 'online_consultation' : serviceType === 'home' ? 'home_visit' : 'in_clinic';
    const lines = [{ key: 'consultation_fee', amount: p.price }, { key: 'platform_fee', amount: p.service_fee }];
    if (p.home_visit_fee) lines.push({ key: 'home_visit_fee', amount: p.home_visit_fee });
    if (p.transportation_fee) lines.push({ key: 'transport_fee', amount: p.transportation_fee });
    return { ...buildQuote({ kind: 'consultation', lines, vat_rate: await readQuoteVatRate(this.connection), allowed_methods: PAYMENT_METHODS_BY_CONTEXT[context] }), doctor_id: doctor.id, service_type: serviceType };
  }

  // High-level commands

  /** Whether any of the doctor's account ids has this patient on its active block list. Never throws: a read problem must not stop a booking. */
  private async isBlockedByDoctor(accountIds: unknown[], patientId: string): Promise<boolean> {
    const ids = accountIds.filter((v): v is string => typeof v === 'string' && !!v);
    if (!ids.length || !patientId) return false;
    try {
      const col = (this.connection as any)?.collection?.('doctor_blacklist') ?? (this.connection as any)?.db?.collection?.('doctor_blacklist');
      if (!col) return false;
      return !!(await col.findOne({ doctor_id: { $in: ids }, patient_id: { $eq: String(patientId) }, active: true }));
    } catch { return false; }
  }

  async cancel(id: string, user: any, reason?: string, isNoShow: boolean = false, providerNoShow: boolean = false) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    await this.assertAppointmentAccess(appt, user, { booker: true });

    // PV-21: the patient is told why. A doctor or a facility cancelling a booking must give the reason (not a patient or an admin).
    const byProvider = (hasEffectiveRole(user, UserRole.DOCTOR) || hasEffectiveRole(user, UserRole.HOSPITAL) || user?.id === appt.doctor_user_id) && user?.id !== appt.patient_id;
    if (byProvider && !hasEffectiveRole(user, UserRole.ADMIN) && String(reason ?? '').trim().length < 3) throw new BadRequestException('cancel_reason_required');

    const { refundPercentage, refundDestination, penaltyAmount } = await this.calculateRefund(appt, user, reason, isNoShow, providerNoShow);

    // The state change comes first: an illegal move (already completed, cancelled, ...) throws here, before any refund
    // figure is stored and before anything is emitted that moves money.
    const cancelled = await this.transition(id, APPT_STATES.CANCELLED, user, reason);

    const refundFields = {
      cancellation_reason: reason || '',
      refund_percentage: refundPercentage,
      refund_destination: refundDestination,
      doctor_penalty: penaltyAmount,
    };
    await this.apptModel.updateOne({ id }, { $set: refundFields });

    // Emit event for Billing/Refund processors to act upon
    this.events.emit('appointment.refund.calculated', {
      appointment_id: id,
      patient_id: appt.patient_id,
      doctor_id: appt.doctor_id,
      total_price: appt.total_price,
      refund_percentage: refundPercentage,
      refund_destination: refundDestination,
      penalty_amount: penaltyAmount
    });

    return { ...cancelled, ...refundFields };
  }

  /** The visit must be this many minutes late before the patient can say the doctor did not come (the doctor's own no-show mark for a patient uses the same wait). */
  static readonly PROVIDER_NO_SHOW_GRACE_MS = 10 * 60_000;

  /**
   * Owner decision 2026-11-09: the provider cancels or does not attend = 100 % refund to the card at once. A provider who cancels is already handled (calculateRefund);
   * a provider who simply does not come had no route at all. The patient (or the person who booked) reports it once the visit is 10 minutes late and it never started:
   * the appointment is cancelled as `provider_no_show` and the full amount goes back through the same refund event as any cancel. Not the doctor's own call, not an admin's.
   */
  async reportProviderNoShow(id: string, user: any) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    await this.assertAppointmentAccess(appt, user, { booker: true });
    const isPatientSide = user?.id === appt.patient_id || (!!appt.booked_by_user_id && user?.id === appt.booked_by_user_id);
    if (!isPatientSide) throw new ForbiddenException('only_the_patient_reports_a_provider_no_show');
    if (!['CONFIRMED', 'CHECKED_IN', 'EN_ROUTE'].includes(String(appt.status || '').toUpperCase())) throw new BadRequestException('provider_no_show_not_applicable');
    const startAt = appt.slot_start ? new Date(appt.slot_start).getTime() : NaN;
    if (!Number.isFinite(startAt) || Date.now() < startAt + AppointmentsService.PROVIDER_NO_SHOW_GRACE_MS) throw new BadRequestException('provider_no_show_too_early');
    // A provider who took part in the visit (checked in, started it, called, wrote) did not fail to come: no automatic 100 %.
    await this.noShow?.assertNoProviderActivity(appt);
    const noShowEvent = () => this.events.emit('appointment.provider_no_show', { appointment_id: id, patient_id: appt.patient_id, doctor_id: appt.doctor_id, doctor_user_id: appt.doctor_user_id });
    if (this.noShow) {
      // Owner decision 2026-11-10: a video visit is refunded at once, but at most twice per patient per 30 days (the next waits for an admin); a clinic or home visit is HELD until the
      // provider's 24-hour dispute window is over, then refunded automatically unless the provider disputes it (admin decides) or turned up.
      const now = new Date();
      const outcome = outcomeFor(appt.service_type, await this.noShow.autoRefundsInWindow(String(user?.id), now));
      if (outcome !== 'refunded') {
        const rec = await this.noShow.record(appt, String(user?.id), now, outcome);
        noShowEvent();
        return outcome === 'held'
          ? { ok: true, status: 'held' as const, refund_after: rec.refund_after, appointment_id: id }
          : { ok: true, status: 'pending_review' as const, appointment_id: id };
      }
      const out = await this.cancel(id, user, 'provider_no_show', false, true);
      await this.noShow.record(appt, String(user?.id), now, 'refunded');
      noShowEvent();
      return { ...out, status: 'refunded' as const };
    }
    const out = await this.cancel(id, user, 'provider_no_show', false, true);
    noShowEvent();
    return out;
  }

  /** The held refund of a provider no-show is due (the window passed, or an admin decided for the patient): cancel the visit as a provider no-show, which refunds 100 % through the usual path. */
  @OnEvent('provider_no_show.release')
  async onProviderNoShowRelease(e: { appointment_id: string; patient_id: string }): Promise<void> {
    try {
      // idempotent: a release asked for again (the first one finished but could not say so, or ran twice) never refunds a second time
      const appt: any = await this.apptModel.findOne({ id: String(e.appointment_id) });
      if (appt && String(appt.status).toUpperCase() === 'CANCELLED') {
        if (appt.cancellation_reason === 'provider_no_show') { await this.noShow?.markRefunded(String(e.appointment_id)); return; }
        throw new Error('cancelled_for_another_reason');
      }
      await this.cancel(String(e.appointment_id), { id: String(e.patient_id), role: 'patient' }, 'provider_no_show', false, true);
      await this.noShow?.markRefunded(String(e.appointment_id));
    } catch (err: any) {
      await this.noShow?.markReleaseFailed(String(e.appointment_id), err?.message || 'release_failed');
    }
  }

  /**
   * D2 (owner 2026-11-17): the doctor's licence lapsed; the legal module's hourly sweep names a confirmed future visit that must go. Cancelled through the SAME `cancel` a provider-side cancel uses,
   * as the platform (admin role): the patient is refunded 100% to the card (calculateRefund's facility/admin branch: no wallet, no penalty on the doctor) and told the visit was cancelled, with the
   * rebook offer the cancel notice carries. Nothing is refunded here by hand. A visit that is no longer CONFIRMED (cancelled, started, finished meanwhile) is left alone.
   */
  @OnEvent(LICENCE_LAPSE_CANCEL_EVENT)
  async onLicenceLapseCancel(e: LicenceLapseCancelEvent): Promise<void> {
    if (e?.kind !== 'appointment' || !e.booking_id) return;
    try {
      const appt: any = await this.apptModel.findOne({ id: String(e.booking_id) });
      if (!appt || String(appt.status).toUpperCase() !== 'CONFIRMED') return;
      await this.cancel(String(e.booking_id), { id: 'system', role: UserRole.ADMIN }, LICENCE_LAPSE_CANCEL_REASON);
    } catch (err: any) {
      this.logger.error(`licence lapse cancel failed for appointment ${e.booking_id}: ${err?.message || err}`);
    }
  }

  /**
   * Preview the refund that would be issued if the caller cancelled now (same rules as cancel).
   * Does NOT modify the appointment.
   */
  async previewRefund(id: string, user: any): Promise<{ refund_percentage: number; refund_destination: string; penalty_amount: number; estimated_amount: number; free_reschedule: { available: boolean; late: boolean; within_days: number } }> {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    await this.assertAppointmentAccess(appt, user, { booker: true });
    const { refundPercentage, refundDestination, penaltyAmount } = await this.calculateRefund(appt, user);
    const estimatedAmount = Math.round((Number(appt.total_price || 0) * refundPercentage) / 100);
    return { refund_percentage: refundPercentage, refund_destination: refundDestination, penalty_amount: penaltyAmount, estimated_amount: estimatedAmount, free_reschedule: await this.freeRescheduleOffer(appt, user) };
  }

  /**
   * What the patient can do INSTEAD of a late cancel: `available` = the one free reschedule is still there (the booking can be moved); `late` = the slot is inside the last
   * `free_reschedule_min_hours`, where the refund is the late percentage and the reschedule must land within `within_days` days. The client shows both choices (cancel for the refund, or reschedule).
   */
  private async freeRescheduleOffer(appt: any, user: any): Promise<{ available: boolean; late: boolean; within_days: number }> {
    const within_days = AppointmentsService.LATE_FREE_RESCHEDULE_DAYS;
    if ([APPT_STATES.CANCELLED, APPT_STATES.COMPLETED, APPT_STATES.RESCHEDULED, APPT_STATES.IN_PROGRESS].includes(appt.status)) return { available: false, late: false, within_days };
    const policy = await this.getRefundPolicy();
    const free = Number(policy?.consultation?.free_reschedules ?? 1);
    const minHours = Number(policy?.consultation?.free_reschedule_min_hours ?? 2);
    const hours = (new Date(appt.slot_start).getTime() - Date.now()) / 3_600_000;
    if (appt.late_free_reschedule === true) return { available: false, late: hours < minHours, within_days };
    const late = hours < minHours;
    const patientSide = appt.patient_id === user?.id || (!!appt.booked_by_user_id && appt.booked_by_user_id === user?.id);
    if (late && !(patientSide && hours >= 0)) return { available: false, late, within_days };
    return { available: (await this.countPriorReschedules(appt)) < free, late, within_days };
  }

  /**
   * True only when the doctor's real schedule shows NO bookable slot from now to LATE_FREE_RESCHEDULE_DAYS ahead. Any doubt (no slot service,
   * doctor not found, lookup error) is false: the normal late percentage applies, never a full refund by accident.
   */
  private async noFreeSlotWithinRescheduleWindow(appt: any): Promise<boolean> {
    try {
      if (!this.slotService || !appt?.doctor_id) return false;
      const q: any = this.providerModel.findOne({ id: appt.doctor_id });
      const doc: any = q && typeof q.lean === 'function' ? await q.lean() : await q;
      if (!doc) return false;
      const type = appt.service_type === 'video' || appt.service_type === 'home' ? appt.service_type : 'clinic';
      const earliest = Date.now() + 5 * 60_000;
      const latest = Date.now() + AppointmentsService.LATE_FREE_RESCHEDULE_DAYS * 86_400_000;
      for (let d = 0; d <= AppointmentsService.LATE_FREE_RESCHEDULE_DAYS; d++) {
        const day = new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
        const r: any = await this.slotService.slotsForDate(doc, day, type, appt.duration_minutes || 30);
        if ((r?.slots || []).some((x: any) => x.available === true && new Date(x.start).getTime() >= earliest && new Date(x.start).getTime() <= latest)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private async getRefundPolicy(): Promise<any> {
    if (!this.connection || typeof (this.connection as any).collection !== 'function') {
      return DEFAULT_REFUND_POLICY;
    }
    const doc: any = await this.connection.collection('system_configs').findOne({ key: 'refund_policy' }, { projection: { _id: 0, value: 1 } });
    return doc?.value || DEFAULT_REFUND_POLICY;
  }

  // Cancellation & Refund Rules (shared by cancel and previewRefund)
  private async calculateRefund(appt: any, user: any, reason?: string, isNoShow = false, providerNoShow = false): Promise<{ refundPercentage: number; refundDestination: string; penaltyAmount: number }> {
    let refundPercentage = 0;
    let penaltyAmount = 0;
    let refundDestination = 'source';
    // Owner decision 2026-11-09: the provider did not attend = 100 % back to the card at once. This is a flag only reportProviderNoShow sets after its own checks, never the
    // free-text cancel reason (a patient could write anything there).
    if (providerNoShow) return { refundPercentage: 100, refundDestination: 'source', penaltyAmount: 0 };

    const policy = await this.getRefundPolicy();
    const consultationPolicy = policy.consultation || DEFAULT_REFUND_POLICY.consultation;

    const slotStart = new Date(appt.slot_start);
    const hoursUntilAppointment = (slotStart.getTime() - Date.now()) / (1000 * 60 * 60);

    if (isNoShow || reason === 'no_show') {
      refundPercentage = consultationPolicy.patient_no_show_percent ?? 0;
    } else if (user.role === UserRole.PATIENT || user.id === appt.patient_id) {
      // The booking made by the late free reschedule keeps the LATE refund for a patient cancel (it would otherwise be a way round the late percentage: reschedule inside the last
      // 2 hours, then cancel the new slot well ahead for 100 %). Provider cancel / provider no-show stay 100 % (other branches); a patient no-show stays 0.
      const fullMin = consultationPolicy.full_refund_min_hours ?? 2;
      if (appt.late_free_reschedule === true && hoursUntilAppointment < fullMin) {
        // Owner decision 2026-11-10: the visit the free reschedule made, cancelled inside the last `full_refund_min_hours` (or never attended, handled above), refunds
        // nothing (the patient no-show share): the free reschedule is one second chance, not a second late cancel at 50 %.
        refundPercentage = consultationPolicy.patient_no_show_percent ?? 0;
        refundDestination = 'source';
      } else if (hoursUntilAppointment >= fullMin && appt.late_free_reschedule !== true) {
        refundPercentage = 100;
        refundDestination = 'source';
      } else if (appt.late_free_reschedule !== true && (await this.noFreeSlotWithinRescheduleWindow(appt))) {
        // Owner decision 2026-11-13: a late cancel when the doctor has no free slot in the next 14 days (so the free reschedule the patient is
        // offered instead cannot land anywhere) is refunded in full to the card: the patient is not charged for the clinic's missing availability.
        refundPercentage = 100;
        refundDestination = 'source';
      } else {
        refundPercentage = consultationPolicy.late_refund_percent ?? 50;
        // The money goes back to where it came from (the card through the gateway), late or not; it is never a wallet credit.
        refundDestination = 'source';
      }
    } else if (hasEffectiveRole(user, UserRole.DOCTOR) || user.id === appt.doctor_user_id) {
      refundPercentage = 100;
      refundDestination = 'source';
      penaltyAmount = 50; // 50 SAR penalty applied to Doctor's wallet
    } else if (hasEffectiveRole(user, UserRole.HOSPITAL) || hasEffectiveRole(user, UserRole.ADMIN)) {
      // provider-side cancellation by the facility (or admin): the patient is refunded in full
      refundPercentage = 100;
      refundDestination = 'source';
    }
    return { refundPercentage, refundDestination, penaltyAmount };
  }

  async confirm(id: string, user: any) {
    // doctor or admin. An unpaid card booking is not confirmed by hand: the payment confirms it (a doctor confirming it first made the
    // payment handler skip it, because it only completes PENDING appointments, so the booking never showed as paid).
    const appt: any = await this.apptModel.findOne({ id });
    if (appt && appt.status === APPT_STATES.PENDING && appt.payment_method === 'card' && appt.payment_status !== 'paid') {
      throw new BadRequestException('card_payment_not_completed');
    }
    return this.transition(id, APPT_STATES.CONFIRMED, user, 'doctor-confirmed');
  }

  async checkIn(id: string, user: any) {
    return this.transition(id, APPT_STATES.CHECKED_IN, user);
  }

  /** Q-15: provider start-trip — home visits only. Emits appointment.en_route. */
  async enRoute(id: string, user: any) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    if (appt.service_type !== 'home') throw new BadRequestException('en_route is for home visits only');
    return this.transition(id, APPT_STATES.EN_ROUTE, user, 'doctor-en-route');
  }

  /** Q-15: provider arrived — home visits only. Emits appointment.arrived. */
  /**
   * 2-app#3: the doctor's live position while on the way to a home visit (the provider app sends it every half minute or
   * so). Only the appointment's own doctor, only for a home visit in EN_ROUTE; the patient reads it on the appointment.
   */
  async updatePosition(id: string, user: any, lat: number, lng: number) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    if (!(await this.isDoctorOwner(appt, user)) && user?.role !== UserRole.ADMIN) throw new ForbiddenException();
    if (appt.service_type !== 'home' || appt.status !== APPT_STATES.EN_ROUTE) throw new BadRequestException('position_only_while_en_route');
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new BadRequestException('invalid_position');
    const at = new Date();
    await this.apptModel.updateOne({ id }, { $set: { doctor_position: { lat, lng, at } } });
    return { ok: true, at };
  }

  async arrive(id: string, user: any) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    if (appt.service_type !== 'home') throw new BadRequestException('arrived is for home visits only');
    return this.transition(id, APPT_STATES.ARRIVED, user, 'doctor-arrived');
  }

  async start(id: string, user: any) {
    return this.transition(id, APPT_STATES.IN_PROGRESS, user);
  }

  async complete(id: string, user: any) {
    return this.transition(id, APPT_STATES.COMPLETED, user);
  }

  /** Doctor finishes the consultation: persists the SOAP summary for real, then completes. */
  async finish(id: string, body: any, user: any) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    await this.assertAppointmentAccess(appt, user);
    // X3: a visit that is already over is never rewritten. A repeated "finish" (a retry after a lost answer) just reports it;
    // a cancelled or missed one is refused before anything is written.
    if (appt.status === APPT_STATES.COMPLETED) return { success: true, appointment: appt.toObject(), already_completed: true };
    if ([APPT_STATES.CANCELLED, 'NO_SHOW', 'RESCHEDULED'].includes(String(appt.status))) throw new BadRequestException('appointment_not_finishable');
    if (body && (body.diagnosis || body.notes || body.recommendations || (Array.isArray(body.prescription) && body.prescription.length))) {
      // 660: keep the catalogue id per line (sent by the doctor app, else resolved by name).
      const lines: any[] = [];
      for (const line of (Array.isArray(body.prescription) ? body.prescription : [])) {
        const name = line?.name;
        lines.push({ ...line, medicine_id: line?.medicine_id || await this.resolvePrescriptionMedicineId(name) });
      }
      appt.summary = {
        diagnosis: body.diagnosis, notes: body.notes, recommendations: body.recommendations,
        prescription: lines,
        follow_up_recommended: !!body.follow_up_recommended,
        follow_up_window_days: body.follow_up_window_days != null ? Number(body.follow_up_window_days) : undefined,
        written_at: new Date(),
      } as any;
      await appt.save();
    }
    const done = await this.transition(id, APPT_STATES.COMPLETED, user);
    return { success: true, appointment: done };
  }

  /** Q-16: the patient's call records — their video appointments, owner-checked. */
  async callsFor(user: any) {
    const q: any = { service_type: 'video' };
    if (user?.role === UserRole.ADMIN || user?.role === UserRole.SUPER_ADMIN) {
      // no additional filter
    } else {
      q.patient_id = user?.id;
    }
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const rows: any[] = await this.apptModel.find(q, { _id: 0, __v: 0 }).sort({ slot_start: -1 }).limit(100);
    return rows.map((r: any) => {
      const o = r?.toObject ? r.toObject() : r;
      return {
        appointment_id: o.id, doctor_id: o.doctor_id, slot_start: o.slot_start,
        status: o.status, room: `appt_${o.id}`,
      };
    });
  }

  /** Q-16: join info for a video appointment's room — owner-checked, no invented tokens. */
  async callJoin(id: string, user: any) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    await this.assertAppointmentAccess(appt, user);
    if (appt.service_type !== 'video') throw new BadRequestException('not_a_video_appointment');
    const joinable = [APPT_STATES.CONFIRMED, APPT_STATES.CHECKED_IN, APPT_STATES.IN_PROGRESS].includes(appt.status);
    return { appointment_id: appt.id, room: `appt_${appt.id}`, joinable, status: appt.status };
  }

  /**
   * P13-R14: every consultation output links straight to booking/ordering.
   * Targets use only verified routes (patient-app webLinkMap + patient-web
   * pages): product `p/:slug`, `diagnostics`, `consultations/doctor/:id`,
   * `consultations/book/:doctorId`. Issuing stays doctor-or-admin only (the
   * controller role guard + ownership check are the per-role matrix: nurses,
   * technicians and patients cannot issue outputs).
   */
  private async orderLinkForMedicine(medicineId: string | null): Promise<any> {
    let slug: string | null = null;
    if (medicineId) {
      try {
        const col = (this.connection as any)?.collection?.('medicines') ?? (this.connection as any)?.db?.collection?.('medicines');
        const hit: any = col ? await col.findOne({ id: medicineId }, { projection: { _id: 0, slug: 1 } }) : null;
        if (hit?.slug) slug = String(hit.slug);
      } catch { slug = null; }
    }
    if (slug) {
      const seg = encodeURIComponent(slug);
      return {
        action: { type: 'order_medicine', medicine_id: medicineId },
        deep_link: `nabdplus://p/${seg}`,
        web_path: `/ar/p/${seg}`,
      };
    }
    return {
      action: { type: 'order_medicine', medicine_id: medicineId },
      deep_link: 'nabdplus://pharmacy',
      web_path: '/ar/pharmacy',
    };
  }

  /** Patient (or the doctor/admin) reads the consultation summary. 404 → screen shows honest not-ready. */
  async getSummary(id: string, user: any) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    if (user.role !== UserRole.ADMIN && appt.patient_id !== user.id && appt.doctor_user_id !== user.id) throw new ForbiddenException();
    if (!appt.summary || !(appt.summary.diagnosis || appt.summary.notes || (appt.summary.prescription || []).length)) {
      throw new NotFoundException('summary not available yet');
    }
    // 16.9: the consultation summary is a medical record: a row for every read
    await logMedicalRead(this.accessLog, user, [{ kind: 'consultation_summary', id: String(id), action: 'read', subject_id: appt.patient_id }]);
    // a plain object (getters applied: the summary text is ciphertext in the database), not the Mongoose subdocument
    const summary: any = typeof (appt as any).toObject === 'function' ? ((appt as any).toObject().summary ?? appt.summary) : appt.summary;
    // 660: backfill catalogue ids for legacy lines; 661/683: attach outcome referrals.
    const prescription: any[] = [];
    for (const line of summary.prescription || []) {
      const medicineId = line?.medicine_id || await this.resolvePrescriptionMedicineId(line?.name);
      prescription.push({ ...line, medicine_id: medicineId, ...(await this.orderLinkForMedicine(medicineId)) });
    }
    const referrals = await this.outcomeReferrals(appt);
    const out: any = { doctor_id: appt.doctor_id, ...summary, prescription };
    if (referrals) {
      out.referrals = referrals;
      const actions: any = {};
      if ((referrals.lab_tests || []).length > 0) {
        actions.lab = {
          action: { type: 'book_lab', tests: referrals.lab_tests },
          deep_link: 'nabdplus://diagnostics',
          web_path: '/ar/diagnostics',
        };
      }
      if ((referrals.radiology_scans || []).length > 0) {
        actions.radiology = {
          action: { type: 'book_radiology', scans: referrals.radiology_scans },
          deep_link: 'nabdplus://diagnostics?tab=radiology',
          web_path: '/ar/diagnostics',
        };
      }
      if (Object.keys(actions).length > 0) out.referral_actions = actions;
    }
    if (summary.follow_up_recommended && appt.doctor_id) {
      const seg = encodeURIComponent(String(appt.doctor_id));
      out.follow_up_action = {
        action: { type: 'book_followup', doctor_id: appt.doctor_id, window_days: summary.follow_up_window_days ?? null },
        deep_link: `nabdplus://consultations/doctor/${seg}`,
        web_path: `/ar/consultations/book/${seg}`,
      };
    }
    return out;
  }

  /** The days (from now) a late free reschedule may reach. */
  static readonly LATE_FREE_RESCHEDULE_DAYS = 14;

  /** How many times this booking was already rescheduled (the chain of `rescheduled_from_id`). */
  private async countPriorReschedules(appt: any): Promise<number> {
    let priorReschedules = 0;
    try {
      let cursor: any = typeof appt?.toObject === 'function' ? appt.toObject() : appt;
      const seen = new Set<string>([String(cursor?.id)]);
      for (let i = 0; i < 10; i++) {
        const prevId = cursor?.rescheduled_from_id;
        if (typeof prevId !== 'string' || !prevId || seen.has(prevId)) break;
        seen.add(prevId);
        priorReschedules++;
        const q: any = this.apptModel.findOne({ id: prevId }, { _id: 0, id: 1, rescheduled_from_id: 1 });
        const prev: any = q && typeof q.lean === 'function' ? await q.lean() : await q;
        if (!prev) break;
        cursor = typeof prev?.toObject === 'function' ? prev.toObject() : prev;
      }
    } catch {
      priorReschedules = 0;
    }
    return priorReschedules;
  }

  async reschedule(id: string, user: any, body: { slot_start: string }) {
    const appt = await this.apptModel.findOne({ id });
    if (!appt) throw new NotFoundException();
    if (user.role !== UserRole.ADMIN && appt.patient_id !== user.id && appt.doctor_user_id !== user.id) {
      throw new ForbiddenException();
    }
    if ([APPT_STATES.CANCELLED, APPT_STATES.COMPLETED, APPT_STATES.RESCHEDULED].includes(appt.status)) {
      throw new BadRequestException('cannot_reschedule');
    }
    // D-26: one free reschedule, only while the current slot is far enough out.
    const policy = await this.getRefundPolicy();
    const freeReschedules = Number(policy?.consultation?.free_reschedules ?? 1);
    const minHours = Number(policy?.consultation?.free_reschedule_min_hours ?? 2);
    const hoursToSlot = (new Date(appt.slot_start).getTime() - Date.now()) / (1000 * 60 * 60);
    // Owner decision 2026-11-10 (late cancel, option b): inside the last `minHours` before the start the patient may, instead of cancelling for 50 %, use the ONE free reschedule, to a slot
    // within 14 days. Only the patient side and only before the visit starts (after the start it is a no-show, not a reschedule). No wallet, no credit: the same booking moves.
    const late = !(hoursToSlot >= minHours);
    const patientSide = appt.patient_id === user.id || (!!(appt as any).booked_by_user_id && (appt as any).booked_by_user_id === user.id);
    if (late && !(patientSide && user.role !== UserRole.ADMIN && hoursToSlot >= 0)) {
      throw new BadRequestException('reschedule_too_late_for_free_reschedule');
    }
    const priorReschedules = await this.countPriorReschedules(appt);
    if (patientSide && user.role !== UserRole.ADMIN && (appt as any).late_free_reschedule === true) throw new BadRequestException('no_free_reschedules_left');   // the one late free reschedule is used
    if (priorReschedules >= freeReschedules) {
      throw new BadRequestException('no_free_reschedules_left');
    }
    const newStart = new Date(body.slot_start);
    if (isNaN(newStart.getTime()) || newStart.getTime() < Date.now() + 5 * 60_000) {
      throw new BadRequestException('slot_start must be in the future');
    }
    if (late && newStart.getTime() > Date.now() + AppointmentsService.LATE_FREE_RESCHEDULE_DAYS * 86_400_000) {
      throw new BadRequestException('late_reschedule_within_14_days');
    }
    if (newStart.getMinutes() % 15 !== 0 || newStart.getSeconds() !== 0 || newStart.getMilliseconds() !== 0) {
      throw new BadRequestException('slot_start must be exactly on a 15-minute boundary');
    }

    const newEnd = new Date(newStart.getTime() + appt.duration_minutes * 60_000);
    const paddedEnd = new Date(newEnd.getTime() + SLOT_BUFFER_MS);
    const overlapping = await this.apptModel.findOne({
      doctor_id: appt.doctor_id,
      status: { $in: [APPT_STATES.PENDING, APPT_STATES.CONFIRMED, APPT_STATES.CHECKED_IN, APPT_STATES.IN_PROGRESS] },
      $or: [{ slot_start: { $lt: paddedEnd }, slot_end: { $gt: newStart } }],
    });
    if (overlapping) throw new ConflictException('slot_already_booked_or_conflicts_with_buffer');

    // Create first so a rejected/conflicting replacement preserves the original
    // appointment. If persisting the original transition subsequently fails,
    // remove the replacement as a compensating action before surfacing the error.
    const fresh = await this.apptModel.create({
      patient_id: appt.patient_id,
      doctor_id: appt.doctor_id,
      doctor_user_id: appt.doctor_user_id,
      service_type: appt.service_type,
      slot_start: newStart,
      slot_end: newEnd,
      duration_minutes: appt.duration_minutes,
      status: APPT_STATES.CONFIRMED,
      price: appt.price,
      service_fee: (appt as any).service_fee || 0,
      home_visit_fee: (appt as any).home_visit_fee || 0,
      transportation_fee: (appt as any).transportation_fee || 0,
      total_price: (appt as any).total_price || appt.price,
      rescheduled_from_id: appt.id,
      ...(late ? { late_free_reschedule: true } : {}),
      ...((appt as any).refund_policy_acceptance ? { refund_policy_acceptance: (appt as any).refund_policy_acceptance } : {}),   // the policy agreed at booking continues
      state_history: [{ state: APPT_STATES.CONFIRMED, at: new Date(), by_user_id: user.id, by_role: user.role, note: 'rescheduled-from-' + appt.id }],
    });
    try {
      appt.status = APPT_STATES.RESCHEDULED;
      appt.state_history.push({ state: APPT_STATES.RESCHEDULED, at: new Date(), by_user_id: user.id, by_role: user.role, note: late ? 'rescheduled-late-free' : 'rescheduled' });
      await appt.save();
    } catch (error) {
      await this.apptModel.deleteOne({ id: fresh.id }).catch(() => null);
      throw error;
    }
    // F-05: a reschedule used to be the one state change that emitted nothing —
    // the counterpart was never notified and realtime/slot-lock consumers never
    // saw the old row close or the new one open. Mirror the lab/radiology
    // booking.rescheduled shape (consumed by notifications.service) and the
    // transition() appointment.* emissions for both rows.
    this.events.emit('booking.rescheduled', {
      entity_type: 'appointment',
      entity_id: appt.id,
      actor_role: user.role,
      patient_account_id: appt.patient_id,
      meta: { new_date: newStart },
    });
    this.events.emit('appointment.rescheduled', { id: appt.id, actor: user.id });
    this.events.emit('appointment.confirmed', { id: fresh.id, actor: user.id });
    return fresh.toObject();
  }

  // ===== Waitlist =====
  async joinWaitlist(user: any, body: { doctorId: string; date: string }) {
    if (!body?.doctorId || !body?.date) {
      throw new BadRequestException('doctorId and date are required');
    }
    // F-06: a join used to persist NOTHING — it emitted an event with no
    // consumer and returned success, so the patient was recorded nowhere (the
    // admin waitlist view reads this same collection and stayed empty). The
    // join now writes a real row in `waitlist_entries` (deduped per
    // patient+doctor+date), and notifications.service offers the slot to
    // waiting patients when a matching appointment is cancelled/rescheduled.
    const col = this.connection.collection('waitlist_entries');
    const existing = await col.findOne({ patient_id: user.id, doctor_id: body.doctorId, date: body.date, status: 'waiting' } as any);
    if (!existing) {
      await col.insertOne({
        patient_id: user.id,
        doctor_id: body.doctorId,
        date: body.date,
        status: 'waiting',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any);
    }
    this.events.emit('appointment.waitlist.joined', {
      patient_id: user.id,
      doctor_id: body.doctorId,
      date: body.date,
    });
    this.logger.log(`Patient ${user.id} joined waitlist for doctor ${body.doctorId} on ${body.date}`);
    return { success: true, message: 'Joined waitlist successfully' };
  }

  // ===== Payment webhook handler =====

  /**
   * When Moyasar (or any PSP) confirms payment, transition the appointment
   * from PENDING → CONFIRMED so the patient sees the booking go live.
   */
  /** The patient never paid: the unpaid card booking is cancelled so its slot is bookable again. */
  @OnEvent('payment.abandoned')
  async onPaymentAbandoned(payload: { booking_kind?: string; booking_id?: string }) {
    if (payload.booking_kind !== 'consultation' || !payload.booking_id) return;
    const appt = await this.apptModel.findOne({ id: payload.booking_id });
    if (!appt || appt.status !== APPT_STATES.PENDING || appt.payment_status === 'paid') return;
    await this.apptModel.updateOne({ id: appt.id }, { $set: { cancellation_reason: 'payment_abandoned', refund_percentage: 0 } });
    await this.transition(appt.id, APPT_STATES.CANCELLED, { id: 'system', role: 'system' }, 'payment_abandoned');
  }

  @OnEvent('payment.completed')
  async onPaymentCompleted(payload: { booking_id?: string; booking_kind?: string; amount?: number; transaction_id?: string }) {
    if (payload.booking_kind !== 'consultation' || !payload.booking_id) return;
    const appt = await this.apptModel.findOne({ id: payload.booking_id });
    if (!appt) {
      this.logger.warn(`payment.completed: appointment ${payload.booking_id} not found`);
      return;
    }
    // The money arrived after the unpaid booking was released: the slot may already be someone else's, so it goes back in full.
    const last = (appt.state_history as any[] | undefined)?.slice(-1)[0];
    if (appt.status === APPT_STATES.CANCELLED && last?.note === 'payment_abandoned') {
      this.events.emit('appointment.refund.calculated', { appointment_id: appt.id, patient_id: appt.patient_id, doctor_id: appt.doctor_id, refund_percentage: 100, total_price: Number(payload.amount ?? appt.total_price ?? 0), penalty_amount: 0 });
      this.logger.warn(`payment.completed after release: appointment ${appt.id} refunded in full (payment ${payload.transaction_id})`);
      return;
    }
    // Only transition if still PENDING (idempotent — ignore if already confirmed)
    if (appt.status !== APPT_STATES.PENDING) {
      this.logger.log(`payment.completed: appointment ${appt.id} already ${appt.status}, skipping`);
      return;
    }
    // Mark payment as paid
    appt.payment_status = 'paid';
    await appt.save();
    await this.transition(appt.id, APPT_STATES.CONFIRMED, { id: 'system', role: 'system' }, 'payment-confirmed');
    this.events.emit('appointment.confirmed', { id: appt.id });
    this.logger.log(`payment.completed: appointment ${appt.id} confirmed after payment ${payload.transaction_id}`);
  }
}
