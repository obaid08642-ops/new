import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Inject } from '@nestjs/common';
import { Model, Connection } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MedicalReport, MedicalReportType } from '../../schemas/medical-report.schema';
import { MedicalReportRepository } from "./repositories/medicalreport.repository";
import { hasEffectiveRole } from '../../common/auth.guard';
import { MedicalAccessLogService, logMedicalRead } from '../../common/pdpl-compliance.module';

// 16.9: the report text is encrypted at rest by the model (health-fields plugin on MedicalReportSchema), so nothing here
// encrypts or decrypts: a hydrated document, toObject() and JSON give plaintext, the database holds ciphertext.

@Injectable()
export class MedicalReportsService {
  constructor(
    @Inject('MedicalReportRepository') private readonly model: MedicalReportRepository,
    private readonly events: EventEmitter2,
    @InjectConnection() private readonly connection: Connection,
    private readonly accessLog: MedicalAccessLogService,
  ) {}

  async list(user: any, opts: { type?: string; limit?: number; q?: string; appointment_id?: string }) {
    const filter: any = { patient_id: user.id };
    // the reports of one visit (indexed: patient_id + appointment_id); a plain string only, never an operator object
    if (typeof opts.appointment_id === 'string' && opts.appointment_id) filter.appointment_id = opts.appointment_id;
    if (opts.type) filter.report_type = opts.type;
    if (opts.q) {
      const re = new RegExp(opts.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      // titles only: summary and diagnosis are ciphertext at rest (16.9), a regex cannot match them
      filter.$or = [{ title_ar: re }, { title_en: re }];
    }
    const rows = await this.model.find(filter, { _id: 0, __v: 0, body: 0 }).sort({ issued_at: -1, createdAt: -1 }).limit(Math.min(opts.limit || 80, 200));
    // the list shows each report's summary and diagnosis, so it is a read of every report in it
    await logMedicalRead(this.accessLog, user, rows.map((r: any) => ({ kind: 'medical_report', id: String(r.id), action: 'list', subject_id: r.patient_id })));
    return rows;
  }

  async one(user: any, id: string) {
    const r = await this.model.findOne({ id });
    if (!r) throw new NotFoundException();
    if (r.patient_id !== user.id && user.role !== 'admin') {
      // Doctors explicitly granted by the patient may read the report.
      const pid = await this.ownDoctorProfileId(user);
      if (!pid || !(r.shared_with_doctor_ids || []).includes(pid)) throw new NotFoundException();
    }
    if (!r.viewed_by_patient && r.patient_id === user.id) { r.viewed_by_patient = true; r.patient_viewed_at = new Date(); await r.save(); }

    // 16.9: every read of a medical record leaves a row naming who read it.
    await logMedicalRead(this.accessLog, user, [{ kind: 'medical_report', id, action: 'read', subject_id: r.patient_id }]);
    return r.toObject();
  }

  /** Ids that identify the acting provider: their account id and their provider-profile id (appointments carry the profile id in doctor_id). */
  private async creatorIds(user: any): Promise<string[]> {
    const ids = new Set<string>([String(user.id)]);
    // any provider role has a provider profile (doctor, lab, radiology centre, hospital) — resolve it directly,
    // ownDoctorProfileId is doctor-gated and would miss facilities.
    const profile: any = await this.connection.collection('provider_profiles').findOne(
      { $or: [{ user_id: user.id }, { account_id: user.id }] },
      { projection: { _id: 0, id: 1 } },
    ).catch(() => null);
    if (profile?.id) ids.add(String(profile.id));
    if (user.facility_id) ids.add(String(user.facility_id));
    if (user.profile_id) ids.add(String(user.profile_id));
    return [...ids];
  }

  private static providerFieldsOf(row: any): string[] {
    return ['doctor_id', 'provider_id', 'provider_account_id', 'facility_id', 'lab_id', 'radiology_id', 'center_id', 'centre_id']
      .map((f) => row?.[f])
      .filter((v) => v !== undefined && v !== null)
      .map((v) => String(v));
  }

  /**
   * Q95: a provider may only write a medical report for a patient they actually treat.
   * The link is the visit/booking the report hangs on, or any existing appointment/booking
   * between this provider and this patient. No link -> 403 (a bare role check let any doctor
   * post a critical report into any patient's record).
   */
  private async assertCareRelationship(user: any, body: any) {
    const ids = await this.creatorIds(user);
    const patientId = String(body.patient_id);
    const linked = async (collection: string, id: unknown) => {
      if (typeof id !== 'string' || !id) return false;
      const row: any = await this.connection.collection(collection).findOne({ id: { $eq: id }, patient_id: { $eq: patientId } }, { projection: { _id: 0 } }).catch(() => null);
      if (!row) throw new BadRequestException(`${collection} booking does not belong to this patient`);
      if (!MedicalReportsService.providerFieldsOf(row).some((v) => ids.includes(v))) throw new ForbiddenException('no_care_relationship');
      return true;
    };
    if (body.appointment_id) {
      const appt = typeof body.appointment_id === 'string'
        ? await this.connection.collection('appointments').findOne({ id: { $eq: body.appointment_id }, patient_id: { $eq: patientId } }, { projection: { _id: 0 } })
        : null;
      if (!appt) throw new BadRequestException('appointment does not belong to this patient');
      if (!MedicalReportsService.providerFieldsOf(appt).some((v) => ids.includes(v))) throw new ForbiddenException('no_care_relationship');
      return;
    }
    if (await linked('lab_bookings', body.lab_booking_id)) return;
    if (await linked('radiology_bookings', body.radiology_booking_id)) return;
    const apptFilter: any = {
      patient_id: { $eq: patientId },
      status: { $nin: ['CANCELLED', 'NO_SHOW'] },
      $or: [{ doctor_id: { $in: ids } }, { provider_id: { $in: ids } }, { provider_account_id: { $in: ids } }],
    };
    const appt: any = await this.connection.collection('appointments').findOne(apptFilter, { projection: { _id: 1 } }).catch(() => null);
    if (appt) return;
    for (const collection of ['lab_bookings', 'radiology_bookings']) {
      let rows: any[] = [];
      try {
        // Same exclusion as the appointments existence read above, in these collections'
        // vocabulary: their lifecycle lives in `state` (LabBookingState / RadiologyBookingState),
        // whose only cancellation value is CANCELLED (neither vocabulary has a NO_SHOW state) —
        // a cancelled lab/radiology booking must not establish a care relationship either.
        rows = await this.connection.collection(collection).find({ patient_id: { $eq: patientId }, state: { $nin: ['CANCELLED'] } }, { projection: { _id: 0 } }).limit(50).toArray();
      } catch {
        rows = [];
      }
      if ((rows || []).some((row) => MedicalReportsService.providerFieldsOf(row).some((v) => ids.includes(v)))) return;
    }
    throw new ForbiddenException('no_care_relationship');
  }

  async create(user: any, body: any) {
    if (!['admin', 'doctor', 'hospital', 'radiology', 'lab'].includes(user.role)) throw new ForbiddenException('provider only');
    if (!body.patient_id) throw new BadRequestException('patient_id required');
    if (!body.title_ar) throw new BadRequestException('title_ar required');
    // Q95: role alone is not enough — the provider must actually treat this patient (admin exempt).
    if (user.role !== 'admin') await this.assertCareRelationship(user, body);
    const payload = {
      patient_id: body.patient_id,
      patient_name: body.patient_name,
      title_ar: body.title_ar,
      title_en: body.title_en,
      report_type: body.report_type || MedicalReportType.CLINIC_NOTE,
      summary: body.summary,
      body: body.body,
      diagnosis: body.diagnosis,
      recommendations: body.recommendations,
      critical: !!body.critical,
      appointment_id: body.appointment_id,
      prescription_id: body.prescription_id,
      lab_booking_id: body.lab_booking_id,
      radiology_booking_id: body.radiology_booking_id,
      doctor_id: body.doctor_id || (hasEffectiveRole(user, 'doctor') ? user.id : undefined),
      doctor_name: body.doctor_name || (hasEffectiveRole(user, 'doctor') ? user.full_name : undefined),
      facility_id: body.facility_id,
      facility_name: body.facility_name,
      attachments: body.attachments || [],
      issued_at: body.issued_at ? new Date(body.issued_at) : new Date(),
    };
    const r = await this.model.create(payload);
    this.events.emit('medical_report.created', { id: r.id, patient_id: body.patient_id, critical: r.critical, tracking_id: r.tracking_id });
    return r.toObject();
  }

  /** Public-ish: get by tracking_id (for share/print without auth complications). */
  async byTracking(tracking_id: string, user: any) {
    const r = await this.model.findOne({ tracking_id }, { _id: 0, __v: 0 });
    if (!r) throw new NotFoundException();
    if (r.patient_id !== user.id && user.role !== 'admin') {
      const pid = await this.ownDoctorProfileId(user);
      if (!pid || !(r.shared_with_doctor_ids || []).includes(pid)) throw new NotFoundException();
    }
    await logMedicalRead(this.accessLog, user, [{ kind: 'medical_report', id: String(r.id), action: 'read_by_tracking', subject_id: r.patient_id }]);
    return r.toObject ? r.toObject() : { ...r };
  }

  /** Resolve the caller's provider profile id when they act as a doctor. */
  private async ownDoctorProfileId(user: any): Promise<string | null> {
    if (!user || !hasEffectiveRole(user, 'doctor')) return null;
    const p: any = await this.connection.collection('provider_profiles').findOne(
      { $or: [{ user_id: user.id }, { account_id: user.id }] },
      { projection: { _id: 0, id: 1 } },
    ).catch(() => null);
    return p?.id || null;
  }

  /** Patient shares an owned report with a specific doctor (by profile id). */
  async share(user: any, id: string, body: { doctor_profile_id?: string; doctor_name?: string }) {
    const r: any = await this.model.findOne({ id });
    if (!r || r.patient_id !== user.id) throw new NotFoundException();
    const wanted = String(body?.doctor_profile_id || '').trim();
    if (!wanted) throw new BadRequestException('doctor_profile_id required');
    // The grant target must be a real doctor profile — no grants to ghosts.
    const target: any = await this.connection.collection('provider_profiles').findOne(
      { $or: [{ id: wanted }, { account_id: wanted }] },
      { projection: { _id: 0, id: 1, display_name_ar: 1, name_ar: 1 } },
    ).catch(() => null);
    if (!target) throw new BadRequestException('doctor_not_found');
    const pid: string = target.id;
    const list: string[] = Array.isArray(r.shared_with_doctor_ids) ? r.shared_with_doctor_ids : [];
    if (!list.includes(pid)) {
      list.push(pid);
      r.shared_with_doctor_ids = list;
      const hist: any[] = Array.isArray(r.share_history) ? r.share_history : [];
      hist.push({ doctor_id: pid, doctor_name: body?.doctor_name || target.display_name_ar || target.name_ar, shared_at: new Date() });
      r.share_history = hist;
      await r.save();
    }
    this.events.emit('medical_report.shared', { id: r.id, patient_id: r.patient_id, doctor_profile_id: pid });
    return { id: r.id, shared_with: r.shared_with_doctor_ids };
  }

  /** Patient revokes a doctor grant. */
  async unshare(user: any, id: string, doctorProfileId: string) {
    const r: any = await this.model.findOne({ id });
    if (!r || r.patient_id !== user.id) throw new NotFoundException();
    r.shared_with_doctor_ids = (r.shared_with_doctor_ids || []).filter((x: string) => x !== doctorProfileId);
    const hist: any[] = Array.isArray(r.share_history) ? r.share_history : [];
    const open = [...hist].reverse().find((h: any) => h.doctor_id === doctorProfileId && !h.revoked_at);
    if (open) open.revoked_at = new Date();
    r.share_history = hist;
    await r.save();
    return { id: r.id, shared_with: r.shared_with_doctor_ids };
  }

  /** Doctor inbox: reports patients explicitly shared with them. */
  async sharedWithMe(user: any) {
    if (!user || !hasEffectiveRole(user, 'doctor')) throw new ForbiddenException('doctor only');
    const pid = await this.ownDoctorProfileId(user);
    if (!pid) return [];
    const rows = await this.model.find({ shared_with_doctor_ids: pid }, { _id: 0, __v: 0, body: 0 }).sort({ issued_at: -1, createdAt: -1 }).limit(100);
    await logMedicalRead(this.accessLog, user, rows.map((r: any) => ({ kind: 'medical_report', id: String(r.id), action: 'list_shared', subject_id: r.patient_id })));
    return rows;
  }
}
