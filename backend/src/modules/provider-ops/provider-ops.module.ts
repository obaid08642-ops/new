import { moneyShadows } from '../../common/halala-shadow';
import { stampMarketFields } from '../markets/market-scope';
import { resolveWriteCurrency } from '../../common/minor-shadow';
import { mergeCrm, readCrm } from '../provider-production/crm-store';
import { protectHealthDoc } from '../../common/health-fields';
import { PROVIDER_ROLES } from '../../common/enums';
import { escapeRegex } from '../../common/slug.util';
import { recordAudit } from '../../common/audit-record';
/**
 * Provider Operations module — fills the remaining workflow gaps per provider type:
 *
 *  DOCTOR:    vacation/leave management, prescription templates, saved diagnoses,
 *             patient blacklist, emergency closing for a day.
 *  LAB:       QC states (sample rejected/recollect), urgent/STAT priority,
 *             critical values with doctor+patient notification, double verification.
 *  NURSING:   visit checklists (before/supplies/after), patient signature on
 *             completion, GPS track points, emergency escalation.
 *  FINANCE:   invoice PDF per order, wallet ledger transactions for providers.
 */
import { Module, Injectable, Controller, Get, Post, Put, Delete, Body, Param, Query, Res, UseGuards, BadRequestException, ForbiddenException, InternalServerErrorException, NotFoundException, StreamableFile, Logger, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, Schema } from 'mongoose';
import { OnEvent, EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'crypto';
import { JwtAuthGuard, CurrentUser, Roles, hasEffectiveRole } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { AddLeaveDto, SaveTemplateDto, SaveDxDto, BlockDto, PutCrmDto, QcDto, ChecklistDto, SignDto, TrackDto, EscalateDto, PutPricingDto, PutTariffsDto, ReplyReviewDto, PutHoursDto, EndConsultationDto, ScheduleSettingsDto, ToggleInstantDto, SaveDoctorNoteDto } from './provider-ops.dto';
import { clampMonths, earningsByRefTypePipeline, foldRevenue, foldSlices, foldWalletTotals, movementsByTypePipeline, rangeStart, revenuePipeline, walletTotalsPipeline } from './revenue-by-month';
import { ensureEarningUniqueIndex } from '../finance-engine/earning-key';
import { CareModule } from '../care/care.module';
import { AppointmentsService } from '../care/appointments.service';
import { CommissionResolver, LedgerService } from '../finance-engine/finance-engine.module';
import { settlementDelayDefault, DEFAULT_VAT_PERCENT } from '../../common/commission-defaults';
import { roundSar, toHalalas, fromHalalas, sumHalalas, percentOf } from '../../common/money';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';

/** Provider withdrawal requests (consumed by admin-web-core finance controller). */
export const ProviderWithdrawalSchema = new Schema(
  {
    id: { type: String, index: true, unique: true },
    provider_id: { type: String, index: true },
    amount: Number,
    state: { type: String, default: 'PENDING_ADMIN_APPROVAL', index: true },
    iban: String,
    bank_name: String,
    reference: String,
    decided_by: String,
    decided_at: Date,
    reject_reason: String,
  },
  { timestamps: true, collection: 'providerwithdrawals', strict: false },
);

/**
 * What the provider's own price lines of a completed booking come to, from the booking's own fields: the consultation fee
 * (`price`, not the platform service fee, home-visit and transport fees on top of it), a lab or radiology service total
 * without the home fee, a nursing total (unit price x sessions). 0 when the booking carries no such figure.
 */
export function providerOwnAmount(kind: string, booking: any): number {
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  const round2 = roundSar;
  if (kind === 'consultation') return round2(n(booking?.price));
  if (kind === 'lab' || kind === 'radiology') {
    const gross = n(booking?.total_price) || n(booking?.total);
    return round2(n(booking?.service_fee) || Math.max(0, gross - n(booking?.home_visit_fee)));
  }
  return round2(n(booking?.total) || n(booking?.total_price));
}

/** FP-B-07 provider-revenue half: ledger amounts are summed as integer halalas, never as binary doubles
 *  (0.1 + 0.2 style drift made revenue/wallet totals disagree with the halala shadows on the same rows).
 *  A non-finite legacy amount counts as 0, as the old `|| 0` reduces did. */
export function sumAmountHalalas(rows: ReadonlyArray<object>): number {
  return sumHalalas(rows.map((r) => { const n = Number((r as { amount?: unknown })?.amount || 0); return Number.isFinite(n) ? toHalalas(n) : 0; }));
}
export function sumAmountSar(rows: ReadonlyArray<object>): number {
  return fromHalalas(sumAmountHalalas(rows));
}

/** Gross -> commission -> VAT-on-commission -> net, each step integer halalas (percentOf rounds half
 *  away from zero on exact integer math), so gross === commission + vat + net to the halala. The old
 *  Math.round(gross * pct) / 100 chain rounded on binary doubles (1.005-style cents landed wrong). */
export function earningSplitSar(gross: number, commissionPercent: number, vatPercent: number) {
  const grossHalalas = toHalalas(gross);
  const commissionHalalas = percentOf(grossHalalas, commissionPercent);
  const vatHalalas = percentOf(commissionHalalas, vatPercent);
  const netHalalas = grossHalalas - commissionHalalas - vatHalalas;
  return {
    gross: fromHalalas(grossHalalas), commission: fromHalalas(commissionHalalas),
    vat: fromHalalas(vatHalalas), net: fromHalalas(netHalalas),
    gross_halalas: grossHalalas, commission_halalas: commissionHalalas,
    vat_halalas: vatHalalas, net_halalas: netHalalas,
  };
}

@Injectable()
export class ProviderOpsService {
  private readonly logger = new Logger(ProviderOpsService.name);

  /** Built once per process, the first time an earning is credited (earning-key.ts); a database with duplicate earnings keeps its old behaviour until finance resolves them. */
  private earningIndex?: Promise<string>;

  constructor(@InjectConnection() private readonly conn: Connection, @Optional() private readonly events?: EventEmitter2, @Optional() private readonly appointments?: AppointmentsService) {}

  /**
   * LJ-09: one place credits earnings — on the governed `service.completed`
   * event. Resolves the booking, its provider account, and the collected
   * amount (paid transactions, paid/covered booking total, or cash proof),
   * then credits one canonical ref_type per domain, idempotent per booking.
   */
  @OnEvent('service.completed')
  async creditCompletedService(event: any): Promise<void> {
    const domains: Record<string, { collection: string; kind: string; service: string; providerFields: string[] }> = {
      appointment: { collection: 'appointments', kind: 'consultation', service: 'doctor', providerFields: ['doctor_user_id'] },
      lab_booking: { collection: 'labbookings', kind: 'lab', service: 'lab', providerFields: ['lab_id', 'facility_id', 'provider_account_id'] },
      radiology_booking: { collection: 'radiologybookings', kind: 'radiology', service: 'radiology', providerFields: ['radiology_center_id', 'provider_id', 'provider_account_id'] },
      nursing_booking: { collection: 'homecarebookings', kind: 'nursing', service: 'nursing', providerFields: ['provider_id', 'nurse_id', 'provider_account_id'] },
    };
    const domain = domains[String(event?.entity_type || '')];
    const bookingId = String(event?.entity_id || '');
    if (!domain || !bookingId) return;

    try {
      const booking: any = await this.conn.collection(domain.collection).findOne({ id: bookingId });
      if (!booking) return this.earningSkipped('booking_not_found', domain.kind, bookingId);

      const providerId = domain.providerFields.map((field) => booking[field]).find(Boolean);
      if (!providerId) return this.earningSkipped('no_provider_on_booking', domain.kind, bookingId);

      const paidTransactions = await this.conn.collection('transactions').find(
        { booking_kind: domain.kind, booking_id: bookingId, status: 'paid' },
        { projection: { amount: 1, _id: 0 } },
      ).toArray();
      const transactionTotal = sumAmountSar(paidTransactions);
      const paymentState = String(booking.payment_status || '').toLowerCase();
      const collected = Number(booking.collection_proof?.amount_collected || 0)
        || (['paid', 'covered_by_insurance'].includes(paymentState)
          ? Number(booking.total_price ?? booking.total ?? booking.price ?? 0) || transactionTotal
          : transactionTotal);
      if (!(collected > 0)) return this.earningSkipped('nothing_collected', domain.kind, bookingId, { payment_status: paymentState || null });
      // The patient also paid the platform's own lines (service fee, home-visit and transport fees): those are not the
      // provider's, so neither the credit nor the commission is taken on them. A co-pay below the provider's price stays as paid.
      const own = providerOwnAmount(domain.kind, booking);
      const gross = own > 0 ? Math.min(collected, own) : collected;

      const account: any = await this.conn.collection('provider_accounts').findOne({
        $or: [{ id: String(providerId) }, { user_id: String(providerId) }],
      });
      const providerAccountId = account?.id || account?.user_id;
      if (!providerAccountId) return this.earningSkipped('no_provider_account', domain.kind, bookingId, { provider_ref: String(providerId) });

      await this.creditEarning(providerAccountId, domain.service, gross, domain.kind === 'nursing' ? 'homecare_booking' : domain.kind === 'consultation' ? 'appointment' : `${domain.kind}_booking`, bookingId, { paymentMethod: booking.payment_method });
    } catch (error: any) {
      this.logger.error(`provider_earning_credit_failed booking=${bookingId}: ${error?.message || error}`);
    }
  }

  /** A completed service that credits nothing is said so: a warning in the log and an audit row, so finance can find the booking (it used to return silently). */
  private async earningSkipped(reason: string, kind: string, bookingId: string, extra: Record<string, unknown> = {}): Promise<void> {
    this.logger.warn(`provider_earning_skipped reason=${reason} kind=${kind} booking=${bookingId}`);
    try {
      await recordAudit(this.conn, { action: 'provider_earning.skipped', user_id: 'system', role: 'system', resource_kind: `${kind}_booking`, resource_id: bookingId, details: { reason, ...extra } } as never);
    } catch { /* the trail must not fail the completion event */ }
  }

  // ═══ DOCTOR: vacation / leave management ═════════════════════════════════
  async addLeave(doctorId: string, body: { start_date: string; end_date: string; type: string; note?: string }) {
    if (!body?.start_date || !body?.end_date) throw new BadRequestException('start_date and end_date required');
    const start = new Date(body.start_date);
    const end = new Date(body.end_date);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) throw new BadRequestException('invalid date range');
    const doc = {
      id: `leave_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      doctor_id: doctorId,
      start_date: start,
      end_date: end,
      type: ['vacation', 'leave', 'break', 'emergency_closing'].includes(body.type) ? body.type : 'leave',
      note: body.note || null,
      status: 'active',
      createdAt: new Date(),
    };
    // A doctor linked to a facility asks the facility first (FacilityLeaveRequestsScreen approves/rejects);
    // the leave blocks bookings once approved.
    const acc: any = await this.conn.collection('provider_accounts').findOne({ $or: [{ id: doctorId }, { user_id: doctorId }] }, { projection: { facility_id: 1, email: 1 } });
    if (acc?.facility_id) {
      doc.status = 'pending_facility';
      const prof: any = await this.conn.collection('provider_profiles').findOne({ account_id: doctorId }, { projection: { display_name_ar: 1, display_name_en: 1 } });
      const LEAVE_TYPE: Record<string, string> = { vacation: 'vacation', emergency_closing: 'emergency', leave: 'other', break: 'other' };
      await this.conn.collection('leaverequests').insertOne({
        id: doc.id, facility_id: acc.facility_id, provider_account_id: doctorId, provider_name: prof?.display_name_ar || prof?.display_name_en || acc.email,
        provider_type: 'doctor', type: LEAVE_TYPE[doc.type] || 'other', start_date: start, end_date: end, reason: doc.note || undefined,
        status: 'pending', createdAt: new Date(), updatedAt: new Date(),
      });
    } else {
      // An independent doctor has nobody to approve it. Slot search reads only `leaverequests`, so the leave is
      // recorded there as approved: otherwise patients could still book the days the doctor is away.
      const prof: any = await this.conn.collection('provider_profiles').findOne({ account_id: doctorId }, { projection: { display_name_ar: 1, display_name_en: 1 } });
      await this.conn.collection('leaverequests').insertOne({
        id: doc.id, facility_id: doctorId, provider_account_id: doctorId, provider_name: prof?.display_name_ar || prof?.display_name_en || acc?.email,
        provider_type: 'doctor', type: ({ vacation: 'vacation', emergency_closing: 'emergency' } as Record<string, string>)[doc.type] || 'other',
        start_date: start, end_date: end, reason: doc.note || undefined,
        status: 'approved', decided_by: doctorId, decided_at: new Date(), createdAt: new Date(), updatedAt: new Date(),
      });
    }
    await this.conn.collection('doctor_leaves').insertOne(doc);
    return { ok: true, leave: doc };
  }

  async myLeaves(doctorId: string): Promise<any[]> {
    return this.conn.collection('doctor_leaves').find({ doctor_id: doctorId, status: { $in: ['active', 'pending_facility'] } }).sort({ start_date: 1 }).limit(50).toArray();
  }

  async cancelLeave(doctorId: string, leaveId: string) {
    await this.conn.collection('doctor_leaves').updateOne(
      { id: leaveId, doctor_id: doctorId },
      { $set: { status: 'cancelled', updatedAt: new Date() } },
    );
    // withdrawn before the facility decided: drop it from the facility queue
    await this.conn.collection('leaverequests').deleteOne({ id: leaveId, provider_account_id: doctorId, status: 'pending' });
    // an approved leave (facility-approved or the independent doctor's own) stops blocking the days once cancelled
    await this.conn.collection('leaverequests').deleteOne({ id: leaveId, provider_account_id: doctorId, status: 'approved' });
    return { ok: true };
  }

  /** Booking guard: is the doctor on leave at this time? (used by booking flow) */
  async isOnLeave(doctorId: string, when: Date): Promise<boolean> {
    const hit = await this.conn.collection('doctor_leaves').findOne({
      doctor_id: doctorId,
      status: 'active',
      start_date: { $lte: when },
      end_date: { $gte: when },
    });
    return !!hit;
  }

  // ═══ DOCTOR: prescription templates / saved diagnoses / blacklist ════════
  async saveTemplate(doctorId: string, body: { name: string; items: any[]; notes?: string }) {
    if (!body?.name || !Array.isArray(body?.items) || !body.items.length) throw new BadRequestException('name and items required');
    const doc = { id: `tpl_${Date.now()}`, doctor_id: doctorId, name: body.name, items: body.items, notes: body.notes || null, usage_count: 0, createdAt: new Date() };
    await this.conn.collection('prescription_templates').insertOne(doc);
    return { ok: true, template: doc };
  }

  async myTemplates(doctorId: string): Promise<any[]> {
    return this.conn.collection('prescription_templates').find({ doctor_id: doctorId }).sort({ usage_count: -1, createdAt: -1 }).limit(50).toArray();
  }

  /**
   * The doctor applied a saved template to the prescription being written: count the use (the list is
   * ordered by usage_count) and hand back the doctor's own template so the screen fills the form from it.
   */
  async useTemplate(doctorId: string, id: string): Promise<any> {
    const now = new Date();
    const doc = await this.conn.collection('prescription_templates').findOneAndUpdate(
      { id: { $eq: id }, doctor_id: { $eq: doctorId } },
      { $inc: { usage_count: 1 }, $set: { last_used_at: now } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    if (!doc) throw new NotFoundException('template not found');
    return doc;
  }

  async deleteTemplate(doctorId: string, id: string) {
    await this.conn.collection('prescription_templates').deleteOne({ id, doctor_id: doctorId });
    return { ok: true };
  }

  async saveDiagnosis(doctorId: string, body: { name_ar: string; name_en?: string; icd?: string; notes?: string }) {
    if (!body?.name_ar) throw new BadRequestException('name_ar required');
    const doc = { id: `dx_${Date.now()}`, doctor_id: doctorId, ...body, usage_count: 0, createdAt: new Date() };
    await this.conn.collection('saved_diagnoses').insertOne(doc);
    return { ok: true, diagnosis: doc };
  }

  async myDiagnoses(doctorId: string, search?: string): Promise<any[]> {
    const q: any = { doctor_id: doctorId };
    if (search) q.$or = [{ name_ar: { $regex: escapeRegex(String(search)), $options: 'i' } }, { name_en: { $regex: escapeRegex(String(search)), $options: 'i' } }];
    return this.conn.collection('saved_diagnoses').find(q).sort({ usage_count: -1 }).limit(50).toArray();
  }

  async blacklistPatient(doctorId: string, patientId: string, reason?: string) {
    if (!patientId) throw new BadRequestException('patient_id required');
    await this.conn.collection('doctor_blacklist').updateOne(
      { doctor_id: doctorId, patient_id: patientId },
      { $set: { doctor_id: doctorId, patient_id: patientId, reason: reason || null, active: true, createdAt: new Date() } },
      { upsert: true },
    );
    // the patient file says the same (one truth for "blocked")
    await mergeCrm(this.conn, doctorId, patientId, { blocked: true, blocked_reason: reason || '' });
    return { ok: true, blacklisted: true };
  }

  async unblacklistPatient(doctorId: string, patientId: string) {
    await this.conn.collection('doctor_blacklist').updateOne(
      { doctor_id: doctorId, patient_id: patientId },
      { $set: { active: false, updatedAt: new Date() } },
    );
    await mergeCrm(this.conn, doctorId, patientId, { blocked: false });
    return { ok: true };
  }

  /** The doctor's block list, with the patient's name (the screen showed only an id). */
  async myBlacklist(doctorId: string): Promise<any[]> {
    const rows = await this.conn.collection('doctor_blacklist').find({ doctor_id: doctorId, active: true }, { projection: { _id: 0 } }).toArray();
    const ids = rows.map((r: any) => String(r.patient_id)).filter(Boolean);
    const users = ids.length
      ? await this.conn.collection('users').find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, full_name: 1, name: 1, phone: 1 } }).toArray()
      : [];
    const names = new Map(users.map((u: any) => [String(u.id), u.full_name || u.name || u.phone || null]));
    return rows.map((r: any) => ({ ...r, patient_name: names.get(String(r.patient_id)) ?? null }));
  }

  // ═══ DOCTOR: per-patient CRM (tags / notes / vip / favorite) ═══
  // Same store as provider-production's /provider/crm (crm-store.ts): one file per patient, a save changes only the fields it sends.
  async getPatientCrm(doctorId: string, patientId: string): Promise<any> {
    return readCrm(this.conn, doctorId, patientId);
  }

  async putPatientCrm(doctorId: string, patientId: string, data: any): Promise<any> {
    return mergeCrm(this.conn, doctorId, patientId, data);
  }

  /** Booking guard: blocked if patient blacklisted by this doctor. */
  async isBlacklisted(doctorId: string, patientId: string): Promise<boolean> {
    return !!(await this.conn.collection('doctor_blacklist').findOne({ doctor_id: doctorId, patient_id: patientId, active: true }));
  }

  // ═══ LAB: QC / STAT / critical / double verification ══════════════════════
  async labQc(user: any, bookingId: string, action: string, body: any = {}) {
    const allowed = ['sample_rejected', 'recollect_requested', 'mark_urgent', 'mark_stat', 'critical_value', 'verify', 'double_verify'];
    if (!allowed.includes(action)) throw new BadRequestException(`action must be one of ${allowed.join(',')}`);
    const b: any = await this.conn.collection('labbookings').findOne({ id: bookingId });
    if (!b) throw new NotFoundException('booking not found');
    // Ownership (P0 IDOR fix): only the serving lab/hospital or an admin may QC a booking.
    if (user?.role !== 'admin' && b.provider_account_id && b.provider_account_id !== user.id) {
      throw new ForbiddenException('booking_not_owned_by_lab');
    }

    const patch: any = { updatedAt: new Date() };
    const hist = { action, at: new Date(), by: user.id, role: user.role, note: body?.note || null };

    switch (action) {
      case 'sample_rejected':
        patch.sample_state = 'rejected';
        patch.sample_reject_reason = body?.reason || 'unsuitable_sample';
        break;
      case 'recollect_requested':
        patch.sample_state = 'recollect_requested';
        patch.state = 'RESCHEDULED';
        break;
      case 'mark_urgent':
        patch.priority = 'urgent';
        break;
      case 'mark_stat':
        patch.priority = 'stat';
        break;
      case 'critical_value':
        patch.critical_value = true;
        patch.critical_note = body?.note || null;
        // Notify doctor + patient immediately (critical value alert)
        await this.notifyUser(b.patient_id, 'نتيجة حرجة من المختبر', 'نتيجة تحليلك تحتاج مراجعة عاجلة — تواصل مع طبيبك.', { booking_id: bookingId, critical: true });
        if (b.doctor_id) await this.notifyUser(b.doctor_id, 'نتيجة حرجة لمريضك', `قيمة حرجة في الحجز ${bookingId}: ${body?.note || ''}`, { booking_id: bookingId, critical: true });
        break;
      case 'verify':
        patch.verified_by = user.id;
        patch.verified_at = new Date();
        patch.verification_state = 'verified';
        break;
      case 'double_verify':
        if (!b.verified_by) throw new BadRequestException('first verification required before double verification');
        patch.double_verified_by = user.id;
        patch.double_verified_at = new Date();
        patch.verification_state = 'double_verified';
        break;
    }
    await this.conn.collection('labbookings').updateOne({ id: bookingId }, { $set: patch, $push: { qc_history: hist } as any });
    // LJ-09: earnings are credited by the unified service.completed listener.
    return { ok: true, action, booking_id: bookingId, state: patch.state || b.state, priority: patch.priority || b.priority };
  }

  private async notifyUser(userId: string, title: string, body: string, data: any) {
    if (!userId) return;
    await this.conn.collection('notifications').insertOne({ ...stampMarketFields({}),
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      user_id: userId, title_key: title, body_key: body,
      type: 'alert', priority: 'critical', is_read: false, data,
      createdAt: new Date(), updatedAt: new Date(),
    }).catch(() => {});
  }

  // ═══ NURSING: checklists + signature + GPS + escalation ══════════════════
  /**
   * Ownership for every nursing op below (B5-H1): the booking must be assigned to the caller.
   * Mirrors home-care's assertProviderMutation and the nursing-compat bind: the caller's ids are
   * their account id plus their provider_accounts row (id and user_id); a booking that names an
   * assignee (provider_id / nurse_id / provider_account_id) may be touched only by that assignee
   * or an admin. A booking with no assignee yet is the unassigned pool any nursing-role caller
   * may work (the routes already gate the role). A missing booking is a 404, not a silent no-op.
   */
  private async assertNursingBookingAccess(user: any, bookingId: string): Promise<any> {
    const b: any = await this.conn.collection('homecarebookings').findOne({ id: bookingId });
    if (!b) throw new NotFoundException('booking not found');
    if (user?.role === 'admin' || user?.role === 'super_admin') return b;
    const callerIds = new Set<string>([String(user?.id ?? '')]);
    const account: any = await this.conn.collection('provider_accounts').findOne({
      $or: [{ id: String(user?.id ?? '') }, { user_id: String(user?.id ?? '') }],
    }).catch(() => null);
    if (account?.id) callerIds.add(String(account.id));
    if (account?.user_id) callerIds.add(String(account.user_id));
    const assigned = [b.provider_id, b.nurse_id, b.provider_account_id].filter(Boolean).map(String);
    if (assigned.length && !assigned.some((a) => callerIds.has(a))) {
      throw new ForbiddenException('booking_not_assigned_to_provider');
    }
    return b;
  }

  async nursingChecklist(user: any, bookingId: string, phase: 'before' | 'supplies' | 'after', items: Record<string, boolean>) {
    if (!['before', 'supplies', 'after'].includes(phase)) throw new BadRequestException('phase must be before|supplies|after');
    await this.assertNursingBookingAccess(user, bookingId);
    await this.conn.collection('homecarebookings').updateOne(
      { id: bookingId } as any,
      { $set: { [`checklists.${phase}`]: { items, completed_at: new Date(), by: user.id }, updatedAt: new Date() } },
    );
    return { ok: true, phase, completed: Object.values(items).filter(Boolean).length, total: Object.keys(items).length };
  }

  async nursingSign(user: any, bookingId: string, signatureBase64: string, signerName: string) {
    if (!signatureBase64 || signatureBase64.length < 100) throw new BadRequestException('signature required');
    if (!signerName?.trim()) throw new BadRequestException('signer name required');
    await this.assertNursingBookingAccess(user, bookingId);
    await this.conn.collection('homecarebookings').updateOne(
      { id: bookingId } as any,
      {
        $set: {
          patient_signature: { data_base64: signatureBase64.slice(0, 300000), signer_name: signerName.trim(), signed_at: new Date(), sha256: require('crypto').createHash('sha256').update(signatureBase64).digest('hex') },
          state: 'COMPLETED',
          completed_at: new Date(),
          updatedAt: new Date(),
        },
      },
    );
    // LJ-09: earnings are credited by the unified service.completed listener.
    return { ok: true, signed: true, signer: signerName.trim(), state: 'COMPLETED' };
  }

  async nursingTrack(user: any, bookingId: string, lat: number, lng: number) {
    if (typeof lat !== 'number' || typeof lng !== 'number') throw new BadRequestException('lat/lng required');
    await this.assertNursingBookingAccess(user, bookingId);
    await this.conn.collection('homecarebookings').updateOne(
      { id: bookingId } as any,
      { $push: { track_points: { lat, lng, at: new Date(), by: user.id } } as any, $set: { updatedAt: new Date() } },
    );
    return { ok: true };
  }

  async nursingEscalate(user: any, bookingId: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('reason required');
    await this.assertNursingBookingAccess(user, bookingId);
    await this.conn.collection('homecarebookings').updateOne(
      { id: bookingId } as any,
      { $set: { emergency_escalation: { reason, by: user.id, at: new Date() }, state: 'ESCALATED', updatedAt: new Date() } },
    );
    await this.conn.collection('notifications').insertOne({ ...stampMarketFields({}),
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      role: 'admin', title_key: 'تصعيد طارئ من زيارة تمريض',
      body_key: `الزيارة ${bookingId}: ${reason}`, type: 'alert', priority: 'critical', is_read: false,
      data: { booking_id: bookingId, reason }, createdAt: new Date(), updatedAt: new Date(),
    }).catch(() => {});
    return { ok: true, escalated: true };
  }

  // ═══ FINANCE: invoice PDF + wallet ledger ═════════════════════════════════
  async invoicePdf(orderId: string, requester: any) {
    const o: any = await this.conn.collection('orders').findOne({ id: orderId });
    if (!o) throw new NotFoundException('order not found');
    if (o.patient_id !== requester.id && requester.role !== 'admin' && o.pharmacy_id !== requester.id) throw new BadRequestException('forbidden');
    const svc = new (require('../legal/legal-enterprise.service').LegalEnterpriseService)(this.conn);
    const total = o.total ?? o.totals?.total ?? 0;
    const pdf = await svc.buildPdf(`Invoice ${o.id}`, [
      `Date: ${new Date(o.createdAt).toISOString().slice(0, 10)}`,
      `Order: ${o.id}`,
      `Patient: ${o.patient_id}`,
      `State: ${o.state || o.status}`,
      `Total: ${total} SAR`,
      `Commission: ${o.commission ?? 'platform rate'} · VAT 15% on commission`,
      '',
      ...(Array.isArray(o.items) ? o.items : []).slice(0, 30).map((i: any) => `- ${i.name_ar || i.name || i.medicine_id} ×${i.qty || 1} = ${i.price || 0} SAR`),
    ]);
    return pdf;
  }

  /**
   * Toggle the instant-booking availability of the authenticated provider.
   * A missing record intentionally starts offline so availability is never fabricated.
   */
  async toggleInstantAvailability(user: any, desired?: boolean): Promise<{ instant_available: boolean }> {
    const providerId = typeof user?.id === 'string' ? user.id.trim() : '';
    const providerType = user?.provider_type || user?.providerType;
    const providerRoles = ['doctor', 'facility', 'hospital', 'pharmacy', 'pharmacist', 'lab', 'radiology', 'nursing', 'nurse', 'home_care'];
    if (!providerId) throw new BadRequestException('provider_id_required');
    if (!providerType && !providerRoles.includes(String(user?.role || '').toLowerCase())) {
      throw new ForbiddenException('provider_account_required');
    }

    const collection = this.conn.collection('provideravailability');
    const existing: any = await collection.findOne({ provider_id: providerId });
    const instantAvailable = typeof desired === 'boolean' ? desired : !(existing?.instant_available === true);
    await collection.updateOne(
      { provider_id: providerId },
      {
        $set: {
          provider_id: providerId,
          provider_type: providerType || user?.role || null,
          instant_available: instantAvailable,
          updatedAt: new Date(),
        },
        $setOnInsert: { id: `availability_${providerId}`, createdAt: new Date() },
      },
      { upsert: true },
    );
    // The same switch is the provider's "online / accepting orders" state (provider-app toggleOnline).
    // Order routing (pharmacy broadcast, smart split, matching) reads provider_availability.status, so
    // without this the switch changed nothing and a new pharmacy never received a request.
    const now = new Date();
    await this.conn.collection('provider_availability').updateOne(
      { provider_account_id: providerId },
      {
        $set: { status: instantAvailable ? 'accepting_orders' : 'offline', ...(instantAvailable ? { last_online_at: now } : { last_offline_at: now }), updatedAt: now },
        $setOnInsert: { provider_account_id: providerId, createdAt: now },
      },
      { upsert: true },
    );
    return { instant_available: instantAvailable };
  }

  async instantAvailability(user: any): Promise<{ instant_available: boolean }> {
    const providerId = typeof user?.id === 'string' ? user.id.trim() : '';
    if (!providerId) throw new BadRequestException('provider_id_required');
    const row: any = await this.conn.collection('provideravailability').findOne({ provider_id: providerId });
    return { instant_available: row?.instant_available === true };
  }

  // ═══ COMPAT: stats / reviews / settings / consultation-end ═══════════════
  async statsToday(providerId: string): Promise<any> {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const sources = ['doctor_appointments', 'labbookings', 'homecarebookings', 'radiologybookings', 'orders'];
    const idFields = ['doctor_id', 'lab_id', 'provider_id', 'nurse_id', 'radiology_id', 'pharmacy_id'];
    let todayCount = 0, pendingCount = 0;
    for (const coll of sources) {
      try {
        const orConds = idFields.map(f => ({ [f]: providerId, createdAt: { $gte: dayStart } }));
        todayCount += await this.conn.collection(coll).countDocuments({ $or: orConds });
        const pendOr = idFields.map(f => ({ [f]: providerId, state: { $in: ['NEW_REQUEST', 'NEW', 'PENDING', 'REQUESTED', 'BROADCAST'] } }));
        pendingCount += await this.conn.collection(coll).countDocuments({ $or: pendOr });
      } catch { /* collection may not exist */ }
    }
    const revenueHalalas = sumAmountHalalas(await this.earningRowsSince(providerId, dayStart));
    return { todayCount, revenue: fromHalalas(revenueHalalas), revenue_halalas: revenueHalalas, pendingCount };
  }

  /** Period statistics for the provider Statistics screen — all computed from real bookings + wallet ledger + ratings. */
  async statsPeriod(providerId: string, period: 'week' | 'month' | 'year'): Promise<any> {
    const now = new Date();
    const days = period === 'week' ? 7 : period === 'month' ? 30 : 365;
    const rangeStart = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const bucketCount = period === 'week' ? 7 : 12;
    const bucketMs = (days * 24 * 60 * 60 * 1000) / bucketCount;
    const sources: Array<{ coll: string; label: string }> = [
      // consultations are the appointments of the appointments module (doctor_appointments is not a collection anything writes)
      { coll: 'appointments', label: 'consultation' },
      { coll: 'labbookings', label: 'lab' },
      { coll: 'homecarebookings', label: 'home_care' },
      { coll: 'radiologybookings', label: 'radiology' },
    ];
    // `doctor_user_id` is the doctor's account id (an appointment's `doctor_id` is the profile id)
    const idFields = ['doctor_user_id', 'doctor_id', 'lab_id', 'provider_id', 'nurse_id', 'radiology_id', 'pharmacy_id', 'account_id'];
    let appointments = 0;
    const perService: Record<string, number> = {};
    const patientIds = new Set<string>();
    for (const src of sources) {
      try {
        const rows: any[] = await this.conn.collection(src.coll)
          .find({ $or: idFields.map((f) => ({ [f]: providerId })), createdAt: { $gte: rangeStart } })
          .project({ patient_id: 1, user_id: 1, createdAt: 1 }).toArray();
        perService[src.label] = rows.length;
        appointments += rows.length;
        rows.forEach((r: any) => { const pid = r.patient_id || r.user_id; if (pid) patientIds.add(String(pid)); });
      } catch { /* collection may not exist */ }
    }
    // New patients = patients whose FIRST-ever booking with this provider falls inside the range.
    let newPatients = 0;
    for (const pid of patientIds) {
      let first: any = null;
      for (const src of sources) {
        try {
          const row: any = await this.conn.collection(src.coll)
            .find({ $or: idFields.map((f) => ({ [f]: providerId })), $and: [{ $or: [{ patient_id: pid }, { user_id: pid }] }] } as any)
            .sort({ createdAt: 1 }).limit(1).next();
          if (row && (!first || new Date(row.createdAt) < new Date(first.createdAt))) first = row;
        } catch { /* ignore */ }
      }
      if (first && new Date(first.createdAt) >= rangeStart) newPatients++;
    }
    const inRange = await this.earningRowsSince(providerId, rangeStart);
    const revenueHalalas = sumAmountHalalas(inRange);
    const seriesHalalas = new Array(bucketCount).fill(0);
    for (const t of inRange) {
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((new Date(t.createdAt).getTime() - rangeStart.getTime()) / bucketMs)));
      const n = Number(t.amount || 0);
      seriesHalalas[idx] += Number.isFinite(n) ? toHalalas(n) : 0;
    }
    const series = seriesHalalas.map((h: number) => fromHalalas(h));
    // Ratings are stored by the ratings module as `score` (1 to 5) and count once published, the same rule as the public average.
    const ratingRows: any[] = await this.conn.collection('ratings')
      .find({ $or: [{ provider_id: providerId }, { entity_id: providerId }], status: 'published', createdAt: { $gte: rangeStart } } as any)
      .project({ score: 1, rating: 1, value: 1, stars: 1 }).toArray();
    const ratingValues = ratingRows.map((r: any) => Number(r.score ?? r.rating ?? r.value ?? r.stars)).filter((v: number) => Number.isFinite(v) && v > 0);
    const rating = ratingValues.length ? Math.round((ratingValues.reduce((a: number, b: number) => a + b, 0) / ratingValues.length) * 10) / 10 : null;
    const topService = Object.entries(perService).sort((a, b) => b[1] - a[1])[0];
    const service_breakdown = Object.entries(perService)
      .filter(([, count]) => count > 0)
      .map(([label, count]) => ({ label, count, pct: appointments > 0 ? Math.round((count / appointments) * 100) : 0 }))
      .sort((a, b) => b.count - a.count);
    return {
      period,
      service_breakdown,
      revenue: fromHalalas(revenueHalalas),
      revenue_halalas: revenueHalalas,
      appointments,
      rating,
      ratings_count: ratingValues.length,
      new_patients: newPatients,
      top_service: topService && topService[1] > 0 ? topService[0] : null,
      series,
      currency: DEFAULT_CURRENCY,
    };
  }

  /**
   * The ids a patient's review can carry for this provider: a consultation review stores the doctor's PROFILE id (the id the public
   * page and the booking use), while the provider signs in with the ACCOUNT id.
   */
  private async reviewProviderIds(providerId: string): Promise<string[]> {
    const profiles = await this.conn.collection('provider_profiles')
      .find({ $or: [{ account_id: { $eq: providerId } }, { user_id: { $eq: providerId } }] }, { projection: { _id: 0, id: 1 } }).limit(5).toArray();
    return [...new Set([providerId, ...profiles.map((p: any) => p.id).filter((v: unknown) => typeof v === 'string' && v)])];
  }

  async providerReviews(providerId: string): Promise<any[]> {
    const rows = await this.conn.collection('ratings')
      .find({ $or: [{ provider_id: providerId }, { entity_id: providerId }] })
      .sort({ createdAt: -1 }).limit(100).toArray();
    // The apps send a patient's review to POST /patient-ux/review, which stores it in `reviews` (rating, status approved or
    // pending_review). The provider screen read only `ratings`, so the doctor saw none of the reviews patients actually wrote.
    const written = await this.conn.collection('reviews')
      .find({ provider_id: { $in: await this.reviewProviderIds(providerId) } })
      .sort({ createdAt: -1 }).limit(100).toArray();
    const fromReviews = written.map((r: any) => ({
      id: r.id, provider_id: r.provider_id, score: r.rating, comment: r.comment ?? null, createdAt: r.createdAt ?? null,
      // the same words the ratings rows use, so the screen needs no second reading: approved = published
      status: r.status === 'approved' ? 'published' : r.status === 'pending_review' ? 'pending' : r.status,
      reply: r.reply ?? null, reply_at: r.reply_at ?? null, booking_kind: r.booking_kind, booking_id: r.booking_id, source: 'review',
    }));
    const all = [
      ...rows.map((r: any) => ({ ...r, id: r.id || r._id?.toString(), _id: undefined })),
      ...fromReviews,
    ];
    all.sort((a: any, b: any) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
    return all.slice(0, 100);
  }

  async replyReview(providerId: string, ratingId: string, reply: string) {
    const text = String(reply ?? '').trim();
    if (!text) throw new BadRequestException('reply required');
    if (text.length > 1000) throw new BadRequestException('reply too long');
    const own = { $or: [{ provider_id: providerId }, { entity_id: providerId }] };
    const col = this.conn.collection('ratings');
    let byId: Record<string, unknown> = { id: ratingId };
    let row: any = await col.findOne({ ...byId, ...own } as any);
    if (!row) {
      // ratings created without an `id` field: match by Mongo _id
      try {
        const { Types } = require('mongoose');
        if (Types.ObjectId.isValid(ratingId)) {
          byId = { _id: new Types.ObjectId(ratingId) };
          row = await col.findOne({ ...byId, ...own } as any);
        }
      } catch { /* invalid ObjectId format */ }
    }
    if (!row) {
      // a review the patient wrote in the app (POST /patient-ux/review): approved is published, pending_review waits for a moderator
      const written: any = await this.conn.collection('reviews').findOne({ id: { $eq: String(ratingId) }, provider_id: { $in: await this.reviewProviderIds(providerId) } });
      if (written) {
        if (written.status !== 'approved') throw new BadRequestException('review_not_published');
        await this.conn.collection('reviews').updateOne({ _id: written._id }, { $set: { reply: text, reply_at: new Date() } });
        if (written.patient_id) this.events?.emit('rating.replied', { user_id: written.patient_id, provider_id: providerId, rating_id: written.id });
        return { ok: true };
      }
    }
    if (!row) throw new NotFoundException('review not found');
    // a review still waiting for moderation, or refused, is not public: nothing to answer yet
    if (['pending', 'rejected'].includes(String(row.status))) throw new BadRequestException('review_not_published');
    await col.updateOne({ _id: row._id }, { $set: { reply: text, reply_at: new Date() } });
    // the patient who wrote the review is told once per reply
    if (row.user_id) this.events?.emit('rating.replied', { user_id: row.user_id, provider_id: providerId, rating_id: row.id || String(row._id) });
    return { ok: true };
  }

  async getProviderSetting(providerId: string, key: string, def: any): Promise<any> {
    const doc: any = await this.conn.collection('provider_settings').findOne({ provider_id: providerId });
    return doc?.[key] ?? def;
  }

  async setProviderSetting(providerId: string, key: string, value: any) {
    await this.conn.collection('provider_settings').updateOne(
      { provider_id: providerId },
      { $set: { provider_id: providerId, [key]: value, updatedAt: new Date() } },
      { upsert: true },
    );
    return { ok: true };
  }

  // Governance: pricing/hours/schedule changes stay draft until admin approves.
  async requestSettingChange(providerId: string, key: string, value: any) {
    const delta = {
      id: randomUUID(),
      provider_id: providerId,
      target: 'settings',
      requested_changes: { settings_key: key, value },
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await this.conn.collection('provider_deltas').insertOne({ ...stampMarketFields(delta), ...delta } as any);
    return { ok: true, message: 'delta_submitted', pending_review: true, data: { id: delta.id, status: 'pending', target: 'settings' } };
  }

  /** The newest change of one settings key that is still waiting for admin review (null when none). */
  async pendingSettingChange(providerId: string, key: string): Promise<any> {
    const d: any = await this.conn.collection('provider_deltas').findOne(
      { provider_id: { $eq: providerId }, status: 'pending', target: 'settings', 'requested_changes.settings_key': { $eq: key } },
      { sort: { createdAt: -1 }, projection: { _id: 0, id: 1, requested_changes: 1, createdAt: 1 } },
    );
    return d ? { id: d.id, value: d.requested_changes?.value ?? null, submitted_at: d.createdAt } : null;
  }

  /** The one writer of a doctor's consultation note: the health fields are encrypted here (16.9: a raw write skips the model). */
  private async storeConsultationNote(doctorId: string, appointmentId: string, notes: string | null | undefined, diagnosis: string | null | undefined, at: Date, patientId?: string | null) {
    await this.conn.collection('consultationnotes').insertOne(protectHealthDoc('consultationnotes', {
      id: `note_${Date.now()}`, appointment_id: appointmentId, doctor_id: doctorId, ...(patientId ? { patient_id: patientId } : {}),
      notes: notes || null, diagnosis: diagnosis || null, createdAt: at,
    }));
  }

  /**
   * A doctor's note on one of their own visits, saved from the EMR / AI copilot screen (SOAP text). It used to post to the nursing notes
   * route, which only a nurse may call, so a doctor's save always failed. The visit must be the doctor's and the patient's.
   */
  async saveDoctorNote(user: any, body: { patient_id: string; appointment_id: string; note: string }) {
    const note = String(body?.note ?? '').trim().slice(0, 4000);
    if (!note) throw new BadRequestException('note is required');
    const appt: any = await this.conn.collection('appointments').findOne(
      { id: { $eq: String(body?.appointment_id ?? '') } },
      { projection: { _id: 0, id: 1, patient_id: 1, doctor_user_id: 1 } },
    );
    if (!appt) throw new NotFoundException('appointment not found');
    if (user?.role !== 'admin' && String(appt.doctor_user_id ?? '') !== String(user?.id ?? '')) throw new ForbiddenException('appointment_not_owned');
    if (String(appt.patient_id ?? '') !== String(body?.patient_id ?? '')) throw new BadRequestException('patient/appointment mismatch');
    await this.storeConsultationNote(user.id, appt.id, note, null, new Date(), appt.patient_id);
    return { ok: true };
  }

  /**
   * B5-H2: ending a consultation is the care module's governed path, not a local write. This
   * endpoint used to update `doctor_appointments` — a collection nothing reads or writes (see
   * statsPeriod's own note) — with no ownership check, for every provider role: the end state
   * landed in a void and anyone could "end" anyone's visit. It now delegates to
   * AppointmentsService.finish (POST /appointments/:id/finish): the appointment is loaded from
   * the canonical `appointments` store, access is asserted (the owning doctor / the patient /
   * the facility / an admin), a finished or cancelled visit is never rewritten, the SOAP
   * summary (notes / diagnosis / prescription lines) is persisted on the appointment, and the
   * completion goes through the state machine + workflow engine, so the service.completed
   * listener (LJ-09 earnings) and every downstream reader see it. The doctor's separate EMR
   * note path (saveDoctorNote → consultationnotes) is unchanged.
   */
  async endConsultation(user: any, body: any) {
    const appointmentId = body.appointment_id || body.id;
    if (!appointmentId) throw new BadRequestException('appointment_id required');
    if (!this.appointments) throw new InternalServerErrorException('consultation_end_unavailable');
    const done: any = await this.appointments.finish(String(appointmentId), body, user);
    return { ok: true, state: 'completed', ...(done?.already_completed ? { already_completed: true } : {}) };
  }

  /** Credit provider earnings on service completion: gross − commission − VAT(15% on commission only).
   *  Idempotent per (ref_type, ref_id) — a completed service can never be double-credited.
   *  E1 S8: enters ESCROW (state 'pending') and matures after the settlement delay. */
  async creditEarning(providerId: string, serviceType: string, gross: number, refType: string, refId: string, opts: { paymentMethod?: string } = {}): Promise<any> {
    if (!providerId || !gross || gross <= 0) return null;
    const dup = await this.conn.collection('platformledgerentries').findOne({ ref_type: refType, ref_id: refId, type: 'provider_earning' });
    if (dup) return dup;
    const cfg: any = await this.conn.collection('finance_config').findOne({ key: 'commissions' });
    let { percent: pct, source: commissionSource, promo_id: promoId } = await this.commissionFor(serviceType, providerId, opts.paymentMethod);
    // an order-limited promotion: this order counts against it; with none left the provider's normal commission applies (and the promo is skipped)
    const skipped: string[] = [];
    while (promoId && !(await new CommissionResolver(this.conn).claimPromoOrder(promoId))) {
      skipped.push(promoId);
      ({ percent: pct, source: commissionSource, promo_id: promoId } = await this.commissionFor(serviceType, providerId, opts.paymentMethod, skipped));
    }
    const vatPct = cfg?.tax?.vat_percent ?? DEFAULT_VAT_PERCENT;
    const delayDays = cfg?.settlement?.delay_days?.[serviceType] ?? cfg?.settlement?.delay_days?.default ?? settlementDelayDefault();
    const { gross: grossSar, commission, vat, net } = earningSplitSar(gross, pct, vatPct);
    const row = {
      id: `earn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      provider_account_id: providerId,
      type: 'provider_earning', state: 'pending',
      available_at: new Date(Date.now() + delayDays * 24 * 3600 * 1000),
      amount: net, gross: grossSar, commission_percent: pct, commission_source: commissionSource, ...(promoId ? { promo_id: promoId } : {}), commission, vat,
      ref_type: refType, ref_id: refId, createdAt: new Date(),
    };
    // R11 P1: a raw insert adds its own integer shadows (LedgerService.append does the same for the rows it writes)
    const withShadows = { ...row, ...moneyShadows(row, ['amount', 'gross', 'commission', 'vat'], resolveWriteCurrency()) };
    // The read above is not atomic: two parallel service.completed events both pass it. The unique partial index (earning-key.ts) makes the database refuse the second row;
    // that refusal means "already credited", and an order the loser claimed on a limited promotion is given back.
    await (this.earningIndex ??= ensureEarningUniqueIndex(this.conn, (m) => this.logger.warn(m)));
    try {
      await this.conn.collection('platformledgerentries').insertOne({ ...stampMarketFields(withShadows), ...withShadows } as any);
    } catch (e: any) {
      if (e?.code !== 11000) throw e;
      if (promoId) await new CommissionResolver(this.conn).releasePromoOrder(promoId).catch(() => undefined);
      const existing = await this.conn.collection('platformledgerentries').findOne({ ref_type: refType, ref_id: refId, type: 'provider_earning' });
      if (existing) return existing;
      throw e;
    }
    return withShadows;
  }

  /**
   * The commission percent of one provider's earning: CommissionResolver's order (campaign rule, the provider's running promotion,
   * the provider's own commission, category and service rules, finance_config, the system default). The profile's `commission_rate`
   * is not read: it carries a schema default for every provider, so it cannot tell "set by the admin" from "never set"; the admin
   * screens write `commission_cash_pct` / `commission_insurance_pct`.
   */
  async commissionFor(serviceType: string, providerAccountId: string, paymentMethod?: string, skipPromoIds?: string[]): Promise<{ percent: number; source: string; promo_id?: string }> {
    return new CommissionResolver(this.conn).resolve(serviceType, { providerId: providerAccountId, paymentMethod, skipPromoIds });
  }

  /**
   * Earnings of one provider since a date. The stats used to filter `walletLedger(id, 500 | 1000)`, but that reads at
   * most the 200 newest rows of ANY type, so a busy provider's "revenue today / this month / this year" counted only
   * the last 200 ledger rows.
   */
  async earningRowsSince(providerId: string, since: Date): Promise<Array<{ amount: number; createdAt: Date }>> {
    return this.conn.collection('platformledgerentries').find(
      { provider_account_id: providerId, type: 'provider_earning', createdAt: { $gte: since } },
      { projection: { _id: 0, amount: 1, createdAt: 1 } },
    ).toArray() as unknown as Array<{ amount: number; createdAt: Date }>;
  }

  /** Revenue per month for the last `months` months, refunds netted (revenue-by-month.ts). The earnings are filed under the provider ACCOUNT id, so both ids are read. */
  private revenueIndex?: Promise<boolean>;
  async revenueByMonth(providerId: string, monthsRaw?: unknown): Promise<any> {
    const months = clampMonths(monthsRaw);
    const account: any = await this.conn.collection('provider_accounts').findOne({ $or: [{ id: providerId }, { user_id: providerId }] }).catch(() => null);
    const ids = [...new Set([providerId, account?.id, account?.user_id].filter(Boolean).map(String))];
    const now = new Date();
    const from = rangeStart(now, months);
    const led = this.conn.collection('platformledgerentries');
    // No index on provider_account_id existed: each of the four aggregates below scanned the whole ledger on every call (the app calls this twice per open). Built once per process, in the background.
    this.revenueIndex ??= led.createIndex({ provider_account_id: 1, type: 1, createdAt: 1 }, { name: 'ledger_provider_type_created' }).then(() => true, () => false);
    const opts = { maxTimeMS: 20_000, allowDiskUse: true, batchSize: 200 };
    // The widgets of the revenue screen are aggregated here too, over the whole range, instead of on the phone from its newest rows.
    const [rows, byService, byType, wallet] = await Promise.all([
      led.aggregate(revenuePipeline(ids, from) as any[], opts).toArray(),
      led.aggregate(earningsByRefTypePipeline(ids, from) as any[], opts).toArray(),
      led.aggregate(movementsByTypePipeline(ids, from) as any[], opts).toArray(),
      led.aggregate(walletTotalsPipeline(ids) as any[], opts).toArray(),
    ]);
    return {
      ...foldRevenue(rows as any[], now, months),
      by_service: foldSlices(byService as any[]),
      by_type: foldSlices(byType as any[]),
      wallet: foldWalletTotals(wallet as any[]),
    };
  }

  async walletLedger(providerId: string, limit = 100): Promise<any> {
    const rows = await this.conn.collection('platformledgerentries').find(
      { provider_account_id: providerId },
      { projection: { _id: 0 } },
    ).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).toArray();
    const earnedHalalas = sumAmountHalalas(rows.filter((r: any) => r.type === 'provider_earning'));
    const paidHalalas = sumAmountHalalas(rows.filter((r: any) => r.type === 'payout'));
    const pendingHalalas = sumAmountHalalas(rows.filter((r: any) => r.state === 'pending'));
    return {
      transactions: rows,
      summary: {
        earned: fromHalalas(earnedHalalas), paid: fromHalalas(paidHalalas), pending: fromHalalas(pendingHalalas),
        balance: fromHalalas(Math.max(0, earnedHalalas - paidHalalas)),
        earned_halalas: earnedHalalas, paid_halalas: paidHalalas, pending_halalas: pendingHalalas,
      },
    };
  }
}

// ── Controllers ─────────────────────────────────────────────────────────────

@Controller('provider/ops')
@UseGuards(JwtAuthGuard)
export class ProviderOpsController {
  constructor(private readonly svc: ProviderOpsService, @Optional() private readonly ledger?: LedgerService) {}

  // Doctor: leave/vacation
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('doctor/leave') addLeave(@CurrentUser() u: any, @Body() b: AddLeaveDto) { return this.svc.addLeave(u.id, b); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN) // doctor scope only (owner rule 2026-12-11)
  @Get('doctor/leave') leaves(@CurrentUser() u: any): Promise<any[]> { return this.svc.myLeaves(u.id); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Delete('doctor/leave/:id') cancelLeave(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.cancelLeave(u.id, id); }

  // Doctor: templates/diagnoses/blacklist
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('doctor/templates') saveTemplate(@CurrentUser() u: any, @Body() b: SaveTemplateDto) { return this.svc.saveTemplate(u.id, b); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN) // doctor scope only (owner rule 2026-12-11)
  @Get('doctor/templates') templates(@CurrentUser() u: any): Promise<any[]> { return this.svc.myTemplates(u.id); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('doctor/templates/:id/use') useTemplate(@CurrentUser() u: any, @Param('id') id: string): Promise<any> { return this.svc.useTemplate(u.id, id); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Delete('doctor/templates/:id') delTemplate(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteTemplate(u.id, id); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('doctor/notes') saveNote(@CurrentUser() u: any, @Body() b: SaveDoctorNoteDto) { return this.svc.saveDoctorNote(u, b); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('doctor/diagnoses') saveDx(@CurrentUser() u: any, @Body() b: SaveDxDto) { return this.svc.saveDiagnosis(u.id, b); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN) // doctor scope only (owner rule 2026-12-11)
  @Get('doctor/diagnoses') diagnoses(@CurrentUser() u: any, @Query('search') s?: string): Promise<any[]> { return this.svc.myDiagnoses(u.id, s); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('doctor/blacklist/:patientId') block(@CurrentUser() u: any, @Param('patientId') p: string, @Body() b: BlockDto) { return this.svc.blacklistPatient(u.id, p, b?.reason); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Delete('doctor/blacklist/:patientId') unblock(@CurrentUser() u: any, @Param('patientId') p: string) { return this.svc.unblacklistPatient(u.id, p); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN) // doctor scope only (owner rule 2026-12-11)
  @Get('doctor/blacklist') blacklist(@CurrentUser() u: any): Promise<any[]> { return this.svc.myBlacklist(u.id); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN) // doctor scope only (owner rule 2026-12-11)
  @Get('doctor/patient-crm/:patientId') getCrm(@CurrentUser() u: any, @Param('patientId') p: string) { return this.svc.getPatientCrm(u.id, p); }
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Put('doctor/patient-crm/:patientId') putCrm(@CurrentUser() u: any, @Param('patientId') p: string, @Body() b: PutCrmDto) { return this.svc.putPatientCrm(u.id, p, b || {}); }

  // Lab QC
  @Roles(UserRole.LAB, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('lab/bookings/:id/qc/:action') qc(@CurrentUser() u: any, @Param('id') id: string, @Param('action') action: string, @Body() b: QcDto) { return this.svc.labQc(u, id, action, b); }

  // Nursing
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('nursing/bookings/:id/checklist/:phase') checklist(@CurrentUser() u: any, @Param('id') id: string, @Param('phase') phase: string, @Body() b: ChecklistDto) { return this.svc.nursingChecklist(u, id, phase as any, b?.items || {}); }
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('nursing/bookings/:id/sign') sign(@CurrentUser() u: any, @Param('id') id: string, @Body() b: SignDto) { return this.svc.nursingSign(u, id, b?.signature, b?.signer_name); }
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('nursing/bookings/:id/track') track(@CurrentUser() u: any, @Param('id') id: string, @Body() b: TrackDto) { return this.svc.nursingTrack(u, id, b?.lat, b?.lng); }
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('nursing/bookings/:id/escalate') escalate(@CurrentUser() u: any, @Param('id') id: string, @Body() b: EscalateDto) { return this.svc.nursingEscalate(u, id, b?.reason); }

  // Finance
  @Get('invoice/:orderId/pdf') async invoice(@CurrentUser() u: any, @Param('orderId') id: string, @Res({ passthrough: true }) res: any) {
    const pdf = await this.svc.invoicePdf(id, u);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="invoice-${id}.pdf"` });
    const { Readable } = require('stream');
    return new StreamableFile(Readable.from(pdf));
  }
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('wallet/ledger') async wallet(@CurrentUser() u: any, @Query('limit') l?: string): Promise<any> {
    const out = await this.svc.walletLedger(u.id, l ? parseInt(l) : 100);
    if (!this.ledger) return out;
    // The summary used to add up the newest <=200 rows of any type, with escrow counted as earned and clawbacks ignored, so the revenue screen showed a balance that
    // disagreed with the wallet. It now comes from the same balance the wallet and the payout request use (matured earnings - payouts - debits - locked).
    const b = await this.ledger.providerBalance(u.id);
    return { ...out, summary: { earned: b.lifetime_earned, paid: b.paid_out, pending: b.pending, balance: b.available, debits: b.debits, locked: b.locked } };
  }
}

/**
 * Direction of one provider ledger row for the wallet list. The ledger stores payouts, clawbacks (`provider_debit`),
 * penalties and chargebacks with a POSITIVE amount and subtracts them in `LedgerService.providerBalance`, so the sign of
 * the amount cannot decide the direction: a refund clawback showed up as money received.
 */
const LEDGER_DEBIT_TYPES = new Set(['payout', 'provider_debit', 'penalty', 'chargeback']);
export function walletEntryDirection(entry: { type?: string; amount?: number }): 'CREDIT' | 'DEBIT' {
  return LEDGER_DEBIT_TYPES.has(String(entry.type)) || (entry.amount || 0) < 0 ? 'DEBIT' : 'CREDIT';
}

// ── Compat endpoints: routes the provider app calls that had no backend ─────

@Controller('provider')
@UseGuards(JwtAuthGuard)
export class ProviderCompatController {
  constructor(private readonly svc: ProviderOpsService, private readonly ledger: LedgerService) {}

  /** Availability is explicit operational state, never a UI default. */
  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Post('ops/availability/toggle-instant')
  toggleInstantAvailability(@CurrentUser() u: any, @Body() b: ToggleInstantDto) {
    return this.svc.toggleInstantAvailability(u, b?.available);
  }

  /** The provider's own online switch as the server holds it, so the app starts from the truth (it always started "offline"). */
  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Get('ops/availability/instant')
  async instantAvailability(@CurrentUser() u: any): Promise<{ instant_available: boolean }> {
    return this.svc.instantAvailability(u);
  }

  /**
   * Wallet summary { available, escrow, dues, earned } from the same ledger the withdrawal check reads
   * (LedgerService.providerBalance): available is never clamped, dues is what a negative balance owes the platform.
   */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('wallet') async wallet(@CurrentUser() u: any) {
    const b = await this.ledger.providerBalance(u.id);
    return { available: b.available, escrow: b.pending, dues: b.available < 0 ? -b.available : 0, earned: b.lifetime_earned };
  }

  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('wallet/transactions') async walletTx(@CurrentUser() u: any) {
    const l = await this.svc.walletLedger(u.id, 100);
    return l.transactions.map((t: any) => ({
      id: t.id || t._id,
      // createdAt is a Date from Mongo: Date#toString() gave "Fri Oct 02" (no year, English weekday)
      date: t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : '',
      type: walletEntryDirection(t),
      amount: Math.abs(t.amount || 0),
      title: t.description || t.title || t.type,
    }));
  }

  /** Today's stats — shape: { todayCount, revenue, pendingCount } */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('stats/today') async statsToday(@CurrentUser() u: any): Promise<any> {
    return this.svc.statsToday(u.id);
  }

  /** Period stats for the Statistics screen: week | month | year. */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('stats/period') async statsPeriod(@CurrentUser() u: any, @Query('period') period?: string): Promise<any> {
    const p = period === 'week' || period === 'year' ? period : 'month';
    return this.svc.statsPeriod(u.id, p);
  }

  /** Revenue per month (default 12 months, at most 24), refunds netted: what the revenue screen draws. */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('stats/revenue') async statsRevenue(@CurrentUser() u: any, @Query('months') months?: string): Promise<any> {
    return this.svc.revenueByMonth(u.id, months);
  }

  /** Doctor pricing settings (clinic/online/home) — persisted server-side. GET returns the approved
   * pricing and, like tariffs, the change still waiting for admin review (`pending`), so the settings
   * screen can show the submitted values instead of silently reverting to the approved ones (DOC-06). */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('settings/pricing') async getPricing(@CurrentUser() u: any): Promise<any> {
    const [pricing, pending] = await Promise.all([
      this.svc.getProviderSetting(u.id, 'pricing', null),
      this.svc.pendingSettingChange(u.id, 'pricing'),
    ]);
    return { pricing, pending };
  }
  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Put('settings/pricing') async putPricing(@CurrentUser() u: any, @Body() b: PutPricingDto) {
    return this.svc.requestSettingChange(u.id, 'pricing', b?.pricing ?? b);
  }

  /**
   * Facility tariffs (ICU daily/hourly, ward, surgery room, emergency fee). GET returns the approved
   * tariffs (null when none were ever approved) and the change still waiting for admin review, so the
   * screen starts from real values; PUT sends only the entered prices to admin review (same path as pricing).
   */
  @Roles(UserRole.HOSPITAL, UserRole.HOSPITAL_ADMIN, UserRole.ADMIN)
  @Get('settings/tariffs') async getTariffs(@CurrentUser() u: any): Promise<any> {
    const [tariffs, pending] = await Promise.all([
      this.svc.getProviderSetting(u.id, 'tariffs', null),
      this.svc.pendingSettingChange(u.id, 'tariffs'),
    ]);
    return { tariffs, pending };
  }
  @Roles(UserRole.HOSPITAL, UserRole.HOSPITAL_ADMIN, UserRole.ADMIN)
  @Put('settings/tariffs') async putTariffs(@CurrentUser() u: any, @Body() b: PutTariffsDto) {
    const keys: Array<keyof PutTariffsDto> = ['icu_daily', 'icu_hourly', 'ward_daily', 'surgery_room', 'emergency_fee'];
    const entered: Partial<Record<keyof PutTariffsDto, number>> = {};
    for (const k of keys) if (typeof b?.[k] === 'number') entered[k] = b[k];
    if (!Object.keys(entered).length) throw new BadRequestException('at least one tariff is required');
    return this.svc.requestSettingChange(u.id, 'tariffs', entered);
  }

  /** Reviews received by this provider */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('reviews') async myReviews(@CurrentUser() u: any): Promise<any[]> {
    return this.svc.providerReviews(u.id);
  }

  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Post('reviews/:id/reply') replyReview(@CurrentUser() u: any, @Param('id') id: string, @Body() b: ReplyReviewDto) {
    return this.svc.replyReview(u.id, id, b?.reply);
  }

  /** Working hours get/set */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('working-hours') async getHours(@CurrentUser() u: any) {
    return this.svc.getProviderSetting(u.id, 'working_hours', null);
  }
  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Put('working-hours') async putHours(@CurrentUser() u: any, @Body() b: PutHoursDto) {
    return this.svc.requestSettingChange(u.id, 'working_hours', b?.hours ?? b);
  }

  /** Schedule settings (nursing/providers): shifts, maxVisits, emergencyReady */
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('schedule/settings') async getSched(@CurrentUser() u: any) {
    return this.svc.getProviderSetting(u.id, 'schedule_settings', null);
  }
  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Post('schedule/settings') async postSched(@CurrentUser() u: any, @Body() b: ScheduleSettingsDto) {
    return this.svc.requestSettingChange(u.id, 'schedule_settings', b || {});
  }

  /** End a consultation: delegates to the canonical appointments finish path (B5-H2). Doctor/admin only — a consultation is the doctor's to end. */
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('consultation/end') endConsultation(@CurrentUser() u: any, @Body() b: EndConsultationDto) {
    return this.svc.endConsultation(u, b || {});
  }
}

@Module({
  imports: [CareModule],
  controllers: [ProviderOpsController, ProviderCompatController],
  providers: [ProviderOpsService],
  exports: [ProviderOpsService],
})
export class ProviderOpsModule {}
