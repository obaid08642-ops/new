import { Injectable, NotFoundException, BadRequestException, Inject } from '@nestjs/common';
import { Model } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { SupportRequest, SupportStatus, SupportCategory, PatientSettings } from '../../schemas/support.schema';
import { SupportRequestRepository } from "./repositories/supportrequest.repository";
import { PatientSettingsRepository } from "./repositories/patientsettings.repository";
import { currentMarketContext } from '../markets/market-context';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';

/**
 * Market isolation for the public FAQ list (same stamped-family rule as
 * articles/home content): rows written before market stamping carry no
 * market_id (`faqs` joined MARKET_BACKFILL_COLLECTIONS 2026-12-15, so the
 * backfill makes them explicit), so unstamped rows are
 * launch-market (SA) legacy content — SA keeps seeing them (a scoped read
 * must never hide correct-market rows), a non-launch market matches only
 * rows stamped with its own market and never inherits the launch FAQs.
 * No request context (jobs/scripts/bare specs) keeps today's global read.
 * Admin list/delete stay global by design; upsert stamps new rows with the
 * creating market (insert-only, an existing row is never re-homed).
 */
function faqMarketFilter<T extends Record<string, any>>(filter: T): T {
  const ctx = currentMarketContext();
  return ctx ? applyStampedMarketFilter(filter, ctx.market_id) : filter;
}


/**
 * FP-A-33 (E-5): support SLA, in hours from ticket creation (or from assignment for
 * pre-SLA tickets), by priority. This is the ONLY place the support SLA is defined —
 * no SLA constants existed in the support module before this slice (the unrelated
 * sla_logs collection tracks provider order response times, not support tickets).
 */
export const SUPPORT_SLA_HOURS: Record<string, number> = {
  urgent: 4,
  high: 8,
  medium: 24,
  low: 72,
};

export function supportSlaDueAt(priority: unknown, from: Date = new Date()): Date {
  const hours = SUPPORT_SLA_HOURS[String(priority || 'medium').trim().toLowerCase()] ?? SUPPORT_SLA_HOURS.medium;
  return new Date(from.getTime() + hours * 3_600_000);
}

/** A ticket breaches its SLA when the deadline has passed and it is not resolved/closed. */
export function isSlaBreached(ticket: { sla_due_at?: Date | string | null; status?: string }, now: Date = new Date()): boolean {
  if (!ticket?.sla_due_at) return false;
  if (ticket.status === SupportStatus.RESOLVED || ticket.status === SupportStatus.CLOSED) return false;
  return new Date(ticket.sla_due_at).getTime() < now.getTime();
}

/**
 * Staff-only ticket fields (lead review on #2899): internal_notes are written by
 * staff for staff, and sla_due_at / first_response_at are internal SLA bookkeeping.
 * They live on the ticket document but must never reach a non-admin reader. Every
 * non-admin read path in this service returns through this one serializer, so the
 * strip holds by construction; admin paths return the document untouched. The
 * stored document is never modified — this shapes the response only.
 */
export const STAFF_ONLY_TICKET_FIELDS = ['internal_notes', 'sla_due_at', 'first_response_at'] as const;

export function stripStaffOnlyFields<T extends Record<string, any>>(doc: T): T {
  if (!doc) return doc;
  const obj: any = typeof (doc as any).toObject === 'function' ? (doc as any).toObject() : { ...doc };
  for (const f of STAFF_ONLY_TICKET_FIELDS) delete obj[f];
  return obj;
}

@Injectable()
export class SupportService {
  constructor(
    @Inject('SupportRequestRepository') private readonly req: SupportRequestRepository,
    @Inject('PatientSettingsRepository') private readonly settings: PatientSettingsRepository,
    @InjectConnection() private readonly conn: Connection,
  ) {}

  // SUPPORT
  async create(user: any, body: any) {
    if (!body.subject || !body.message) throw new BadRequestException('subject and message required');
    // PATIENT-APP-2: clients send lowercase ('general'); normalize to the enum, fallback GENERAL.
    const raw = String(body.category || 'GENERAL').trim().toUpperCase();
    const category = (Object.values(SupportCategory).includes(raw as SupportCategory) ? raw : SupportCategory.GENERAL) as SupportCategory;
    const booking = await this.ownBooking(user, body.booking_kind, body.booking_id);
    const r = await this.req.create({
      user_id: user.id,
      ...(booking ? { booking_kind: booking.kind, booking_id: booking.id } : {}),
      user_name: user.full_name,
      user_phone: user.phone,
      category,
      subject: body.subject.trim(),
      message: body.message.trim(),
      attachments: body.attachments || [],
      source_role: user.role || 'patient',
      priority: body.priority || 'medium',
      sla_due_at: supportSlaDueAt(body.priority || 'medium'),
      thread: [{ by: user.id, role: user.role || 'patient', message: body.message.trim(), at: new Date() }],
    });
    return r.toObject();
  }

  /** A ticket may name the booking it is about (a charge, a visit); it must be the patient's own. Nothing named = null. */
  private async ownBooking(user: any, kindRaw: unknown, idRaw: unknown): Promise<{ kind: string; id: string } | null> {
    if (kindRaw === undefined && idRaw === undefined) return null;
    if (typeof kindRaw !== 'string' || typeof idRaw !== 'string' || !kindRaw.trim() || !idRaw.trim()) throw new BadRequestException('booking_kind_and_booking_id_required_together');
    const alias: Record<string, string> = { appointment: 'consultation', order: 'pharmacy', homecare: 'nursing', home_care: 'nursing' };
    const k = kindRaw.trim().toLowerCase();
    const kind = alias[k] || k;
    const collections: Record<string, string[]> = { consultation: ['appointments'], lab: ['labbookings'], radiology: ['radiologybookings'], nursing: ['homecarebookings'], pharmacy: ['pharmacy_orders', 'orders'] };
    if (!collections[kind]) throw new BadRequestException('booking_kind_invalid');
    const id = idRaw.trim();
    for (const name of collections[kind]) {
      const row: any = await this.conn.collection(name).findOne({ id: { $eq: id } } as any, { projection: { patient_id: 1, patient_account_id: 1, user_id: 1, _id: 0 } });
      if (!row) continue;
      if ([row.patient_id, row.patient_account_id, row.user_id].includes(user.id)) return { kind, id };
      break;
    }
    throw new NotFoundException('booking_not_found');
  }

  /**
   * PV-15: the disputes (tickets that name a booking) about the provider's own bookings.
   * Read-only and limited: no patient name, phone or message, only what the provider needs to answer the case.
   */
  async providerDisputes(user: any) {
    const profiles: any[] = await this.conn.collection('provider_profiles')
      .find({ $or: [{ account_id: { $eq: user.id } }, { user_id: { $eq: user.id } }] } as any, { projection: { id: 1, _id: 0 } }).toArray();
    const doctorIds = [user.id, ...profiles.map((p) => p.id).filter(Boolean)];
    const sources: Array<[string, string, Record<string, unknown>]> = [
      ['consultation', 'appointments', { doctor_id: { $in: doctorIds } }],
      ['lab', 'labbookings', { provider_account_id: { $eq: user.id } }],
      ['radiology', 'radiologybookings', { provider_account_id: { $eq: user.id } }],
    ];
    const refs: Array<Record<string, unknown>> = [];
    for (const [kind, name, filter] of sources) {
      const rows: any[] = await this.conn.collection(name).find(filter as any, { projection: { id: 1, _id: 0 } }).limit(1000).toArray();
      if (rows.length) refs.push({ booking_kind: kind, booking_id: { $in: rows.map((r) => r.id).filter(Boolean) } });
    }
    if (!refs.length) return [];
    return this.req.find({ $or: refs } as any, { _id: 0, id: 1, category: 1, subject: 1, status: 1, booking_kind: 1, booking_id: 1, createdAt: 1, updatedAt: 1 }).sort({ createdAt: -1 }).limit(100);
  }

  async mine(user: any) {
    const rows = await this.req.find({ user_id: user.id }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(80);
    return rows.map((r: any) => stripStaffOnlyFields(r));
  }

  async getOne(user: any, id: string) {
    const r = await this.req.findOne({ id }, { _id: 0, __v: 0 });
    if (!r) throw new NotFoundException();
    if (r.user_id !== user.id && user.role !== 'admin') throw new NotFoundException();
    return user.role === 'admin' ? r : stripStaffOnlyFields(r);
  }

  async reply(user: any, id: string, message: string, opts?: { internal?: boolean }) {
    if (!message?.trim()) throw new BadRequestException('message required');
    const r = await this.req.findOne({ id });
    if (!r) throw new NotFoundException();
    if (r.user_id !== user.id && user.role !== 'admin') throw new NotFoundException();
    if (opts?.internal) {
      // FP-A-33 (E-5): internal notes are staff-only — never in the patient thread,
      // and they are not a response, so they never stamp first_response_at.
      if (user.role !== 'admin') throw new NotFoundException();
      if (!Array.isArray(r.internal_notes)) r.internal_notes = [];
      r.internal_notes.push({ by: user.id, message: message.trim(), at: new Date() });
      await r.save();
      return r.toObject();
    }
    r.thread.push({ by: user.id, role: user.role || 'patient', message: message.trim(), at: new Date() });
    // FP-A-33 (E-5): the first admin reply stamps first_response_at exactly once;
    // later replies (and patient replies) never move it.
    if (user.role === 'admin' && !r.first_response_at) r.first_response_at = new Date();
    await r.save();
    const out = r.toObject();
    return user.role === 'admin' ? out : stripStaffOnlyFields(out);
  }

  
  async adminList(status?: string, opts?: { breached?: boolean }) {
    const q: any = {};
    if (status) q.status = status;
    // FP-A-33 (E-5): breach filter — past sla_due_at and still open/in progress.
    if (opts?.breached) {
      q.sla_due_at = { $lt: new Date() };
      if (!status) q.status = { $in: [SupportStatus.OPEN, SupportStatus.IN_PROGRESS] };
    }
    return this.req.find(q, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(200);
  }
  async adminUpdateStatus(id: string, status: string, assigned_to?: string) {
    // Status is optional since FP-A-33: an assignee-only PATCH (the picker) must not
    // need to resend a status. A status that IS sent is still validated as before.
    if (status !== undefined && !Object.values(SupportStatus).includes(status as any)) throw new BadRequestException('bad status');
    const r = await this.req.findOne({ id });
    if (!r) throw new NotFoundException();
    if (status !== undefined) r.status = status as any;
    if (assigned_to !== undefined) {
      r.assigned_to = assigned_to;
      // FP-A-33 (E-5): SLA set on assign — tickets created before sla_due_at existed
      // get their deadline from the assignment moment, per their priority.
      if (assigned_to && !r.sla_due_at) r.sla_due_at = supportSlaDueAt(r.priority);
    }
    if (status === SupportStatus.RESOLVED) r.resolved_at = new Date();
    await r.save();
    return r.toObject();
  }

  // SETTINGS
  async listTickets(user_id: string) {
    const rows = await this.req.find({ user_id }).sort({ createdAt: -1 }).limit(80);
    return rows.map((r: any) => stripStaffOnlyFields(r));
  }

  async getSettings(user: any) {
    let s = await this.settings.findOne({ user_id: user.id }, { _id: 0, __v: 0 });
    if (!s) { s = await this.settings.create({ user_id: user.id }) as any; }
    return s;
  }
  async updateSettings(user: any, body: any) {
    const allowed = ['language', 'theme', 'calendar', 'notifications_enabled', 'notif_reminders', 'notif_orders', 'notif_appointments', 'notif_lab_results', 'expo_push_token'];
    const $set: any = {};
    for (const k of allowed) if (body[k] !== undefined) $set[k] = body[k];
    const s = await this.settings.findOneAndUpdate({ user_id: user.id }, { $set }, { new: true, upsert: true });
    return s.toObject();
  }

  // --- WP 1.6 Settings Methods ---
  async getFaqs() {
    try {
      const rows: any[] = await this.conn.collection('faqs').find(faqMarketFilter({ active: { $ne: false } })).sort({ sort: 1 }).limit(100).toArray();
      if (rows.length) return rows.map((r: any) => ({ id: r.id || String(r._id), question: r.question_ar, question_en: r.question_en || null, answer: r.answer_ar, answer_en: r.answer_en || null }));
    } catch { /* collection unavailable: the list is empty */ }
    // No placeholder questions: until the admin writes FAQs the list is empty and the app says so.
    return [];
  }

  /** P6.x-13: admin-managed FAQs (the public list is empty until the admin writes some). */
  async listFaqsAdmin(): Promise<any[]> {
    return this.conn.collection('faqs').find({}).sort({ sort: 1 }).limit(200).toArray();
  }

  async upsertFaq(dto: { id?: string; question_ar: string; question_en?: string; answer_ar: string; answer_en?: string; sort?: number; active?: boolean }) {
    if (!dto?.question_ar?.trim() || !dto?.answer_ar?.trim()) throw new BadRequestException('question_answer_required');
    const doc = {
      id: dto.id || require('uuid').v4(),
      question_ar: String(dto.question_ar).slice(0, 500),
      question_en: dto.question_en ? String(dto.question_en).slice(0, 500) : null,
      answer_ar: String(dto.answer_ar).slice(0, 5000),
      answer_en: dto.answer_en ? String(dto.answer_en).slice(0, 5000) : null,
      sort: Number.isFinite(dto.sort) ? dto.sort : 0,
      active: dto.active !== false,
      updated_at: new Date(),
    };
    const ctx = currentMarketContext();
    await this.conn.collection('faqs').updateOne(
      { id: { $eq: doc.id } },
      ctx ? { $set: doc, $setOnInsert: { market_id: ctx.market_id } } : { $set: doc },
      { upsert: true },
    );
    return doc;
  }

  async deleteFaq(id: string) {
    await this.conn.collection('faqs').updateOne({ id: { $eq: id } }, { $set: { active: false } });
    return { ok: true };
  }

  /**
   * The patient's feedback is kept as a support request (category by the kind of feedback), so it reaches the same admin
   * queue as every other message from a patient. It used to answer success and keep nothing.
   */
  async submitFeedback(user: any, body: { message: string; rating?: string | number; category?: string; type?: string }) {
    const message = String(body?.message ?? '').trim();
    if (!message) throw new BadRequestException('message required');
    const kind = String(body.category || body.type || 'general').trim().toLowerCase();
    const category = (({ suggestion: SupportCategory.SUGGESTION, complaint: SupportCategory.COMPLAINT, issue: SupportCategory.TECHNICAL, problem: SupportCategory.TECHNICAL } as Record<string, SupportCategory>)[kind]) ?? SupportCategory.GENERAL;
    const rating = body.rating === undefined || body.rating === null ? '' : ` (${body.rating})`;
    const r = await this.req.create({
      user_id: user.id,
      user_name: user.full_name,
      user_phone: user.phone,
      category,
      subject: `feedback: ${kind}${rating}`.slice(0, 120),
      message,
      attachments: [],
      source_role: user.role || 'patient',
      priority: 'low',
      sla_due_at: supportSlaDueAt('low'),
      thread: [{ by: user.id, role: user.role || 'patient', message, at: new Date() }],
    });
    return { success: true, id: r.id, tracking_id: r.tracking_id };
  }
}
