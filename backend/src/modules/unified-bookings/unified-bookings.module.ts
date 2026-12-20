import { Optional, Module, Controller, Get, Post, Patch, Delete, Body, Query, Param, UseGuards, Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { assertPaymentMethod } from '../../common/payment-policy';
import { applyBookingsMarketScope, resolveBookingsMarketScope } from '../markets/bookings-market-scope';
import { CreateDto, CancelRootDto, RescheduleRootDto, CancelDto, ReschedDto, MatchDto, NursingDto, CheckoutDto, CreateDiagnosticOrderDto } from './unified-bookings.dto';
import { DiagnosticOrder, DiagnosticOrderSchema } from '../../schemas/diagnostic-order.schema';
import { InjectConnection, InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { JwtAuthGuard, CurrentUser, SelfService } from '../../common/auth.guard';
import { RequireIdempotency } from '../../common/idempotency.interceptor';
import { Order, OrderDocument, OrderSchema } from '../../schemas/order.schema';
import { LabBooking, LabBookingSchema, LabBookingState } from '../../schemas/lab.schema';
import { RadiologyBooking, RadiologyBookingSchema, RadiologyBookingState } from '../../schemas/radiology.schema';
import { HomeCareBooking, HomeCareBookingSchema, HomeCareBookingState } from '../../schemas/home-care.schema';
import { Appointment, AppointmentSchema, APPT_STATES } from '../../schemas/appointment.schema';
import { OrderState, ServiceState, ServiceDomain } from '../../common/enums';
import { randomUUID } from 'crypto';
import type { Queue as BullMQQueue } from 'bullmq';
import { ProviderProfile, ProviderProfileSchema } from '../../schemas/provider-profile.schema';
import { PharmacyOrderSchema } from '../pharmacy/schemas/pharmacy.schema';
import { EventBusService } from '../events/event-bus.service';
import { LabsService } from '../labs/labs.service';
import { RadiologyOpsService } from '../radiology/radiology.service';
import { HomeCareSvc } from '../home-care/home-care.service';
import { AppointmentsService } from '../care/appointments.service';
import { SlotService } from '../care/slot.service';
import { OrdersService } from '../orders/orders.service';
import { CartService } from '../cart/cart.module';
import { WorkflowEngineModule, WorkflowEngineService, toUniversal } from '../workflow-engine/workflow-engine.module';
import { LiveKitModule } from '../livekit/livekit.module';
import { LiveKitService } from '../livekit/livekit.service';
// P5.3: merged from BookingFlowModule + BookingOpsModule (booking-flow/, booking-ops/ → unified-bookings/)
import { BookingFlowService, BookingFlowController } from './booking-flow.module';
import { BookingOpsService, BookingOpsController, BookingAttachment, BookingAttachmentSchema } from './booking-ops.module';
import { SystemEvent, SystemEventSchema } from '../events/system-event.schema';

/**
 * UNIFIED BOOKING ORCHESTRATOR
 * Single entry-point over ALL 5 domains. Reads from every domain into one
 * timeline + dispatches cart lines to each domain's create method + uses
 * WorkflowEngine for every cancel/reschedule transition.
 */
@Injectable()
export class UnifiedBookingsService {
  constructor(
    @InjectModel('Order') private orders: Model<OrderDocument>,
    @InjectModel('PharmacyOrder') private pharmacyOrders: Model<any>,
    @InjectModel('LabBooking') private labs: Model<LabBooking>,
    @InjectModel('RadiologyBooking') private rads: Model<RadiologyBooking>,
    @InjectModel('HomeCareBooking') private home: Model<HomeCareBooking>,
    @InjectModel(Appointment.name) private appts: Model<any>,
    @InjectModel('ProviderProfile') private providers: Model<any>,
    @InjectModel('DiagnosticOrder') private diagOrders: Model<any>,
    private bus: EventBusService,
    private labsSvc: LabsService,
    private radSvc: RadiologyOpsService,
    private homeSvc: HomeCareSvc,
    private apptSvc: AppointmentsService,
    private slots: SlotService,
    private ordersSvc: OrdersService,
    private cart: CartService,
    private engine: WorkflowEngineService,
    private livekit: LiveKitService,
    @Optional() @InjectConnection() private conn?: Connection,
  ) {}

  private kindMap: Record<string, ServiceDomain> = {
    pharmacy: 'pharmacy', lab: 'lab', radiology: 'radiology',
    nursing: 'nursing', home_care: 'nursing',
    consultation: 'consultation', doctor: 'consultation',
  };

  /** Unified timeline across pharmacy + lab + radiology + nursing + consultation. */
  async myTimeline(user: any, filter: { state?: string; kind?: string; include_hidden?: boolean } = {}) {
    const scope = resolveBookingsMarketScope();
    const scopedFilter = (base: Record<string, any>) => applyBookingsMarketScope({ ...base }, scope);
    const [orders, pharmOrders, labs, rads, home, appts] = await Promise.all([
      this.orders.find(scopedFilter({ patient_id: user.id }), { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
      this.pharmacyOrders.find(scopedFilter({ patient_account_id: user.id }), { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
      this.labs.find(scopedFilter({ patient_id: user.id }), { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
      this.rads.find(scopedFilter({ patient_id: user.id }), { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
      this.home.find(scopedFilter({ patient_id: user.id }), { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
      this.appts.find(scopedFilter({ patient_id: user.id }), { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    const unify = (kind: ServiceDomain, domainState: string, x: any) => {
      const us = toUniversal(kind, domainState);
      return {
        kind,
        id: x.id,
        tracking_id: x.tracking_id || x.id,
        domain_state: domainState,
        universal_state: us,
        total: x.total || x.subtotal || x.price || 0,
        title_ar: x.items?.[0]?.name_ar || x.service_name_ar || (kind === 'pharmacy' ? 'طلب صيدلية' : kind === 'lab' ? 'حجز تحاليل' : kind === 'radiology' ? 'حجز أشعة' : kind === 'nursing' ? 'رعاية منزلية' : 'استشارة'),
        payment_method: x.payment_method || 'cash',
        insurance_status: x.insurance_status,
        scheduled_at: x.scheduled_at || x.slot_start,
        location_type: x.location_type,
        account_id: x.provider_account_id || x.pharmacy_id || x.doctor_user_id,
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
        can_cancel: us !== ServiceState.COMPLETED && us !== ServiceState.CANCELLED,
        can_reschedule: ['lab', 'radiology', 'nursing', 'consultation'].includes(kind) && [ServiceState.ASSIGNED, ServiceState.CONFIRMED].includes(us),
      };
    };
    const merged = [
      ...orders.map(o => unify('pharmacy', o.state, o)),
      ...pharmOrders.map((o: any) => unify('pharmacy', o.status, { ...o, total: o.totals?.total })),
      ...labs.map(l => unify('lab', l.state, l)),
      ...rads.map(r => unify('radiology', r.state, r)),
      ...home.map(h => unify('nursing', h.state, h)),
      ...appts.map(a => unify('consultation', a.status, a)),
    ].filter(x => (!filter.state || x.universal_state === filter.state) && (!filter.kind || x.kind === filter.kind))
     .sort((a, b) => new Date(b.createdAt as any).getTime() - new Date(a.createdAt as any).getTime());
    // PT-54: visits this patient hid from their own history are left out unless ?include_hidden=1 (then every row says whether it is hidden)
    const hidden = await this.hiddenVisitKeys(user.id);
    const marked = merged.map((x) => ({ ...x, hidden: hidden.has(`${x.kind}:${x.id}`) }));
    return filter.include_hidden ? marked : marked.filter((x) => !x.hidden);
  }

  private hiddenCol() { return this.conn?.collection('patient_hidden_visits'); }

  /** `kind:id` of every visit the patient hid. */
  private async hiddenVisitKeys(patientId: string): Promise<Set<string>> {
    const col = this.hiddenCol();
    if (!col) return new Set();
    const rows = await col.find({ patient_id: { $eq: String(patientId) } }, { projection: { _id: 0, kind: 1, booking_id: 1 } }).toArray();
    return new Set(rows.map((r: any) => `${r.kind}:${r.booking_id}`));
  }

  /** The visit when it is this patient's own (404 otherwise), with the unified kind and state. Pharmacy orders live in two collections. */
  private async ownedVisit(user: any, kind: string, id: string): Promise<{ kind: ServiceDomain; id: string; universal_state: ServiceState }> {
    const k = this.kindMap[String(kind)];
    if (!k) throw new BadRequestException('invalid_kind');
    const bookingId = String(id);
    let row: any; let state: string | undefined;
    if (k === 'pharmacy') {
      row = await this.orders.findOne({ id: { $eq: bookingId }, patient_id: { $eq: String(user.id) } }, { _id: 0, state: 1 }).lean();
      state = row?.state;
      if (!row) { row = await this.pharmacyOrders.findOne({ id: { $eq: bookingId }, patient_account_id: { $eq: String(user.id) } }, { _id: 0, status: 1 }).lean(); state = row?.status; }
    } else {
      const model: any = k === 'lab' ? this.labs : k === 'radiology' ? this.rads : k === 'nursing' ? this.home : this.appts;
      const field = k === 'consultation' ? 'status' : 'state';
      row = await model.findOne({ id: { $eq: bookingId }, patient_id: { $eq: String(user.id) } }, { _id: 0, state: 1, status: 1 }).lean();
      state = row?.[field] ?? row?.state ?? row?.status;
    }
    if (!row) throw new NotFoundException('booking_not_found');
    // a state the engine does not know is treated as not finished (the timeline itself refuses such a row)
    let universal: ServiceState = ServiceState.REQUESTED;
    try { universal = toUniversal(k, String(state)) as ServiceState; } catch { /* stays not finished */ }
    return { kind: k, id: bookingId, universal_state: universal };
  }

  /**
   * PT-54: the patient hides (or shows again) a finished visit in their own history. Only the owner can do it, only a COMPLETED or CANCELLED visit can be hidden
   * (an open one is still being worked on), and nothing about the visit itself changes: the provider, the invoice and the medical record keep it. Idempotent.
   */
  async setVisitHidden(user: any, kind: string, id: string, hide: boolean) {
    const v = await this.ownedVisit(user, kind, id);
    const col = this.hiddenCol();
    if (!col) throw new ConflictException('hidden_visits_unavailable');
    const key = { patient_id: String(user.id), kind: v.kind, booking_id: v.id };
    if (hide) {
      if (v.universal_state !== ServiceState.COMPLETED && v.universal_state !== ServiceState.CANCELLED) throw new BadRequestException('visit_not_finished');
      await col.updateOne(key, { $setOnInsert: { ...key, hidden_at: new Date() } }, { upsert: true });
    } else {
      await col.deleteMany(key);
    }
    return { ok: true, kind: v.kind, id: v.id, hidden: hide };
  }

  /**
   * F74: one parent diagnostics order containing lab + radiology lines.
   * Children are created through the real lab/radiology booking flows;
   * any failure rolls back already-created children and fails the parent.
   * The parent carries the single total paid once via the payments flow.
   */
  async createDiagnosticOrder(user: any, dto: { lines: Array<{ kind: string; service_id: string; provider_account_id?: string }>; scheduled_at?: string; location_type?: string; payment_method?: string; refund_policy_accepted?: boolean; refund_policy_hash?: string }) {
    const lines = Array.isArray(dto?.lines) ? dto.lines : [];
    if (!lines.length || lines.length > 20) throw new BadRequestException('lines_required');
    for (const l of lines) {
      if (!['lab', 'radiology'].includes(l?.kind) || typeof l?.service_id !== 'string' || !l.service_id) {
        throw new BadRequestException('bad_line');
      }
    }
    const scheduled_at = dto.scheduled_at ? new Date(dto.scheduled_at) : new Date();
    if (isNaN(+scheduled_at) || +scheduled_at < Date.now() - 5 * 60_000) throw new BadRequestException('slot_expired');
    const location_type = dto.location_type === 'home' ? 'home' : 'facility';
    const payment_method = ['cash', 'card', 'insurance'].includes(String(dto.payment_method)) ? String(dto.payment_method) : 'card';

    const parent: any = await this.diagOrders.create({
      patient_id: user.id,
      lines: lines.map((l) => ({ kind: l.kind, service_id: l.service_id, provider_account_id: l.provider_account_id })),
      total: 0,
      currency: DEFAULT_CURRENCY,
      payment_status: 'pending',
      status: 'DRAFT',
      scheduled_at,
    });
    const created: Array<{ kind: string; id: string }> = [];
    try {
      const labLines = lines.filter((l) => l.kind === 'lab');
      if (labLines.length) {
        const labProvider = labLines.find((l) => l.provider_account_id)?.provider_account_id;
        const child: any = await this.labsSvc.book(user, {
          items: labLines.map((l) => ({ service_id: l.service_id })),
          provider_account_id: labProvider,
          scheduled_at: scheduled_at.toISOString(),
          location_type,
          payment_method,
          refund_policy_accepted: dto.refund_policy_accepted, refund_policy_hash: dto.refund_policy_hash,
        });
        created.push({ kind: 'lab', id: child.id });
        parent.lines.filter((l: any) => l.kind === 'lab').forEach((l: any) => { l.booking_id = child.id; l.price = child.total; l.status = child.state; });
      }
      for (const l of lines.filter((x) => x.kind === 'radiology')) {
        const child: any = await this.radSvc.book(user, {
          service_id: l.service_id,
          provider_account_id: l.provider_account_id,
          scheduled_at: scheduled_at.toISOString(),
          location_type,
          payment_method,
          refund_policy_accepted: dto.refund_policy_accepted, refund_policy_hash: dto.refund_policy_hash,
        });
        created.push({ kind: 'radiology', id: child.id });
        const pl: any = parent.lines.find((x: any) => x.kind === 'radiology' && x.service_id === l.service_id && !x.booking_id);
        if (pl) { pl.booking_id = child.id; pl.price = child.total_price; pl.status = child.state; }
      }
    } catch (e) {
      for (const c of created) {
        try {
          if (c.kind === 'lab') await this.labsSvc.cancel(c.id, user);
          else await this.radSvc.cancel(c.id, user);
        } catch { /* rollback best-effort */ }
      }
      parent.status = 'FAILED';
      await parent.save().catch(() => null);
      throw e;
    }
    parent.total = parent.lines.reduce((s: number, l: any) => s + (Number(l.price) || 0), 0);
    parent.status = 'CONFIRMED';
    await parent.save();
    return parent.toObject ? parent.toObject() : parent;
  }

  /** F74: clear the diagnostics cart after a successful checkout. */
  async clearDiagnosticsCart(user: any) {
    const cart = await this.cart.get(user);
    if (!cart?.groups?.length) return { ok: true, cleared: 0 };
    const before = cart.groups.length;
    // Remove only diagnostics groups; other domains keep their cart.
    const remaining = (cart.groups as any[]).filter((g: any) => g.domain !== 'diagnostics');
    for (const g of cart.groups as any[]) {
      if (g.domain === 'diagnostics') {
        for (const line of (g.lines || [])) {
          await this.cart.removeLine(user, line.id).catch(() => null);
        }
      }
    }
    return { ok: true, cleared: before - remaining.length };
  }

  async getOne(user: any, kind: string, id: string) {    const k = this.kindMap[kind];
    let result: any;
    if (k === 'pharmacy') result = await this.orders.findOne({ id, patient_id: user.id }, { _id: 0, __v: 0 }).lean();
    else if (k === 'lab') result = await this.labs.findOne({ id, patient_id: user.id }, { _id: 0, __v: 0 }).lean();
    else if (k === 'radiology') result = await this.rads.findOne({ id, patient_id: user.id }, { _id: 0, __v: 0 }).lean();
    else if (k === 'nursing') result = await this.home.findOne({ id, patient_id: user.id }, { _id: 0, __v: 0 }).lean();
    else if (k === 'consultation') result = await this.appts.findOne({ id, patient_id: user.id }, { _id: 0, __v: 0 }).lean();
    else throw new BadRequestException('invalid_kind');
    if (!result) throw new NotFoundException('booking_not_found');
    return result;
  }

  /** Unified cancel — delegates to the proper domain service which already routes through engine. */
  async cancelBooking(user: any, kind: string, id: string, reason: string) {
    const k = this.kindMap[kind];
    if (k === 'lab') return this.labsSvc.cancel(id, user);
    if (k === 'radiology') return this.radSvc.cancel(id, user);
    if (k === 'nursing') return this.homeSvc.cancel(id, user);
    if (k === 'consultation') return this.apptSvc.cancel(id, user, reason);
    if (k === 'pharmacy') return this.ordersSvc.cancel(id, user, reason || 'patient_cancel');
    throw new BadRequestException('invalid_kind');
  }

  /** Unified reschedule — supports labs, radiology, nursing, consultation. */
  async rescheduleBooking(user: any, kind: string, id: string, new_scheduled_at: string, reason?: string) {
    if (!new_scheduled_at) throw new BadRequestException('scheduled_at_required');
    const nt = new Date(new_scheduled_at);
    if (nt.getTime() < Date.now()) throw new BadRequestException('slot_expired');
    const k = this.kindMap[kind];
    if (k === 'lab') {
      const b = await this.labs.findOne({ id, patient_id: user.id });
      if (!b) throw new NotFoundException();
      if (![LabBookingState.NEW_REQUEST, LabBookingState.CONFIRMED].includes(b.state)) throw new BadRequestException('cannot_reschedule');
      b.scheduled_at = nt; await b.save();
      this.bus.emit({ type: 'booking.rescheduled', entity_type: 'lab_booking', entity_id: id, actor_account_id: user.id, actor_role: 'patient', patient_account_id: user.id, meta: { new_date: nt, reason, kind: 'lab' } } as any).catch(() => null);
      return b.toObject();
    }
    if (k === 'radiology') {
      const b = await this.rads.findOne({ id, patient_id: user.id });
      if (!b) throw new NotFoundException();
      if (![RadiologyBookingState.PENDING, RadiologyBookingState.CONFIRMED, RadiologyBookingState.CONFIRMED].includes(b.state)) throw new BadRequestException('cannot_reschedule');
      b.scheduled_at = nt; await b.save();
      this.bus.emit({ type: 'booking.rescheduled', entity_type: 'radiology_booking', entity_id: id, actor_account_id: user.id, actor_role: 'patient', patient_account_id: user.id, meta: { new_date: nt, reason, kind: 'radiology' } } as any).catch(() => null);
      return b.toObject();
    }
    if (k === 'nursing') {
      const b = await this.home.findOne({ id, patient_id: user.id });
      if (!b) throw new NotFoundException();
      if ([HomeCareBookingState.COMPLETED, HomeCareBookingState.CANCELLED].includes(b.state)) throw new BadRequestException('cannot_reschedule');
      b.scheduled_at = nt; await b.save();
      this.bus.emit({ type: 'booking.rescheduled', entity_type: 'nursing_booking', entity_id: id, actor_account_id: user.id, actor_role: 'patient', patient_account_id: user.id, meta: { new_date: nt, reason, kind: 'nursing' } } as any).catch(() => null);
      return b.toObject();
    }
    if (k === 'consultation') {
      return this.apptSvc.reschedule(id, user, { slot_start: new_scheduled_at });
    }
    throw new BadRequestException('reschedule_not_supported_for_kind');
  }

  /**
   * Resolves a slot only from the server-generated availability window.
   * The currently published discovery API uses the canonical ISO start time as
   * its slot identifier; arbitrary timestamps are never forwarded to booking.
   */
  private async resolveConsultationSlot(doctorId: string, type: 'clinic' | 'video' | 'home', slotId: string): Promise<string> {
    if (!doctorId || !slotId || !type) throw new BadRequestException('doctor_id_slot_id_and_type_required');
    const requested = new Date(slotId);
    if (Number.isNaN(requested.getTime())) throw new BadRequestException('invalid_slot_id');

    const doctor: any = await this.providers.findOne({ id: { $eq: doctorId } });
    if (!doctor) throw new NotFoundException('doctor_not_found');
    const availability = await this.slots.slotsForDate(doctor, requested.toISOString().slice(0, 10), type);
    const slot = (availability?.slots || []).find((candidate: any) => candidate.start === slotId);
    if (!slot) throw new BadRequestException('slot_not_available');
    if (!slot.available) throw new ConflictException('slot_taken');
    return slot.start;
  }

  /**
   * Unified consultation contract — the single canonical booking path for
   * ALL payment methods (cash | card | insurance).
   * Delegates to AppointmentsService.create (the exact code path used by
   * POST /care/appointments): mode policies, fees, insurance-request
   * creation and state transitions are enforced there and never duplicated
   * here. Card stays PENDING until the payment webhook confirms; cash and
   * insurance auto-confirm. Callers continue via payment-intent (card) or
   * the insurance payment-split (insurance_request_id, when present).
   */
  async createConsultationContract(user: any, body: {
    doctor_id?: string;
    slot_id?: string;
    type?: 'clinic' | 'video' | 'home';
    notes?: string;
    symptoms?: string[];
    visit_location?: { lat: number; lng: number; address: string };
    payment_method_id?: string;
    insurance_provider?: string;
    insurance_member_id?: string;
    for_member_id?: string;
    family_member_id?: string;
    refund_policy_accepted?: boolean; refund_policy_hash?: string;
    sick_leave_requested?: boolean;
  }) {
    const paymentMethod = body?.payment_method_id || 'cash';
    if (!['cash', 'card', 'insurance'].includes(paymentMethod)) {
      throw new BadRequestException('payment_method_not_supported');
    }
    // D-25 (owner decision 25): no cash for online or home visits. Checked before the slot, so the
    // answer is always about the payment method (AppointmentsService.create enforces the same rule).
    if (paymentMethod === 'cash' && body?.type === 'video') assertPaymentMethod(paymentMethod, 'online_consultation');
    if (paymentMethod === 'cash' && body?.type === 'home') assertPaymentMethod(paymentMethod, 'home_visit');
    const slotStart = await this.resolveConsultationSlot(body?.doctor_id || '', body?.type as any, body?.slot_id || '');
    const booking: any = await this.apptSvc.create(user, {
      doctor_id: body!.doctor_id!,
      service_type: body!.type!,
      slot_start: slotStart,
      patient_notes: body?.notes,
      symptoms: body?.symptoms,
      visit_location: body?.visit_location,
      payment_method: paymentMethod as any,
      insurance_provider: body?.insurance_provider,
      insurance_member_id: body?.insurance_member_id,
      for_member_id: body?.for_member_id,
      family_member_id: body?.family_member_id,
      refund_policy_accepted: body?.refund_policy_accepted, refund_policy_hash: body?.refund_policy_hash,
      sick_leave_requested: body?.sick_leave_requested,
    });
    return {
      booking_id: booking.id,
      status: String(booking.status || '').toLowerCase(),
      payment_status: booking.payment_status || null,
      insurance_request_id: booking.insurance_request_id || null,
    };
  }

  /** Owner-scoped root cancellation; foreign IDs resolve as 404 via getOne. */
  async cancelConsultationContract(user: any, id: string, reason?: string) {
    await this.getOne(user, 'consultation', id);
    const booking: any = await this.apptSvc.cancel(id, user, reason);
    // The refund the cancellation computed, so the patient sees it right away (the web BFF reads exactly these three).
    return {
      booking_id: booking.id,
      status: String(booking.status || '').toLowerCase(),
      refund_percentage: booking.refund_percentage,
      total_price: booking.total_price,
      payment_status: booking.payment_status,
    };
  }

  /** Owner-scoped root reschedule with the same server-side slot resolution. */
  async rescheduleConsultationContract(user: any, id: string, newSlotId?: string) {
    const current: any = await this.getOne(user, 'consultation', id);
    const slotStart = await this.resolveConsultationSlot(current.doctor_id, current.service_type, newSlotId || '');
    const booking: any = await this.apptSvc.reschedule(id, user, { slot_start: slotStart });
    return { booking_id: booking.id, status: String(booking.status || '').toLowerCase() };
  }

  /** Owner/doctor-scoped video call token for the narrow appointment window. */
  async consultationCallToken(user: any, id: string) {
    return this.livekit.issueBookingCallToken(id, user);
  }

  /**
   * SMART MATCH — delegates to WorkflowEngine.rankProviders so the matching
   * logic lives in ONE place (capability + insurance + availability + distance).
   */
  async smartMatch(user: any, body: {
    kind: 'lab' | 'radiology' | 'nursing' | 'consultation' | 'pharmacy';
    service_ids?: string[];
    service_keys?: string[];
    specialty?: string;
    insurance?: string;
    home_visit?: boolean;
    city?: string;
    location?: { lat: number; lng: number };
    max_results?: number;
  }) {
    const k = this.kindMap[body.kind] || (body.kind as any);
    return this.engine.rankProviders({
      kind: k, service_ids: body.service_ids, service_keys: body.service_keys,
      specialty: body.specialty, insurance: body.insurance,
      home_visit: body.home_visit, city: body.city, location: body.location,
      max_results: body.max_results,
    });
  }

  /**
   * Nursing radius fallback broadcast — 3km→5km→10km expansion.
   * If `auto_book=true` and at least one provider matched, creates a real
   * HomeCareBooking via the home-care service so the engine's lifecycle takes
   * over immediately (REQUESTED → MATCHING → ASSIGNED on top match).
   */
  async nursingRadiusBroadcast(user: any, body: { service_keys: string[]; service_id?: string; scheduled_at?: string; address?: any; city?: string; insurance?: string; location?: { lat: number; lng: number }; auto_book?: boolean; refund_policy_accepted?: boolean; refund_policy_hash?: string }) {
    let chosen: any = null;
    let radiusUsed = 10;
    for (const radius of [3, 5, 10]) {
      const list = await this.engine.rankProviders({
        kind: 'nursing', service_keys: body.service_keys, insurance: body.insurance,
        city: body.city, home_visit: true, location: body.location, max_results: 30,
      });
      const filtered = body.location
        ? list.filter((p: any) => p.distance_km == null || p.distance_km <= radius)
        : list;
      if (filtered.length > 0) { chosen = filtered; radiusUsed = radius; break; }
    }
    if (!chosen || chosen.length === 0) return { radius_used: 10, providers: [], booking: null };
    if (!body.auto_book || !body.service_id) return { radius_used: radiusUsed, providers: chosen, booking: null };
    // Auto-book on the top-ranked provider; engine drives REQUESTED→ASSIGNED.
    const booking: any = await this.homeSvc.book(user, {
      service_id: body.service_id,
      refund_policy_accepted: body.refund_policy_accepted, refund_policy_hash: body.refund_policy_hash,
      scheduled_at: body.scheduled_at,
      address: body.address,
      contact: { name: user.full_name, phone: user.phone },
      payment_method: 'cash',
      sessions_count: 1,
    });
    await this.engine.transition({
      kind: 'nursing', entity_id: booking.id, from_domain: booking.state, to_domain: HomeCareBookingState.PROVIDER_ASSIGNED,
      actor_role: 'system', patient_account_id: user.id, reason: 'radius_match',
      mutate: async () => {
         const b = await this.home.findOne({ id: { $eq: booking.id } });
        if (b) {
          b.state = HomeCareBookingState.PROVIDER_ASSIGNED;
          (b as any).provider_account_id = chosen[0].account_id || chosen[0].provider_account_id;
          b.state_history.push({ from: booking.state, to: HomeCareBookingState.PROVIDER_ASSIGNED, by_user_id: 'system', at: new Date() });
          await b.save();
          return b.toObject();
        }
        return booking;
      },
    }).catch(() => null);
    return { radius_used: radiusUsed, providers: chosen, booking };
  }

  /**
   * Cart-driven checkout. Dispatches each cart group to its domain. Pharmacy,
   * lab, radiology, home_care, and doctor all supported now.
   */
  async checkoutFromCart(user: any, body: { provider_account_id?: string; address?: any; scheduled_at?: string; insurance?: any; location_type?: 'home' | 'facility'; delivery_address?: any; refund_policy_accepted?: boolean; refund_policy_hash?: string }) {
    const cart = await this.cart.get(user);
    if (!cart?.groups?.length) throw new BadRequestException('cart_empty');

    if (body.provider_account_id) {
      const provider = await this.providers.findOne({ account_id: { $eq: body.provider_account_id } });
      if (provider && provider.verified !== true) {
        throw new BadRequestException('provider_not_verified_by_admin');
      }
    }

    const results: any[] = [];
    for (const g of cart.groups as any[]) {
      try {
        if (g.kind === 'lab') {
          const items = g.items.map((l: any) => ({ service_id: l.service_id, name_ar: l.name_ar, price: l.price }));
          const r = await this.labsSvc.book(user, {
            items, scheduled_at: body.scheduled_at, account_id: body.provider_account_id,
            location_type: body.location_type || 'facility', address: body.address,
            payment_method: g.items[0]?.payment_method || 'cash',
            insurance_provider: g.items[0]?.insurance_provider,
            refund_policy_accepted: body.refund_policy_accepted, refund_policy_hash: body.refund_policy_hash,
          });
          results.push({ kind: 'lab', ok: true, id: (r as any).id, tracking_id: (r as any).tracking_id });
        } else if (g.kind === 'radiology') {
          const items = g.items.map((l: any) => ({ service_id: l.service_id, name_ar: l.name_ar, price: l.price }));
          const r = await this.radSvc.book(user, {
            items, scheduled_at: body.scheduled_at, account_id: body.provider_account_id,
            location_type: body.location_type || 'facility', address: body.address,
            payment_method: g.items[0]?.payment_method || 'cash',
            insurance_provider: g.items[0]?.insurance_provider,
            refund_policy_accepted: body.refund_policy_accepted, refund_policy_hash: body.refund_policy_hash,
          });
          results.push({ kind: 'radiology', ok: true, id: (r as any).id });
        } else if (g.kind === 'home_care') {
          // One booking per line because each home-care service has its own scheduled_at
          for (const l of g.items) {
            const r = await this.homeSvc.book(user, {
              service_id: l.service_id, scheduled_at: body.scheduled_at,
              address: body.address, contact: { name: user.full_name, phone: user.phone },
              payment_method: l.payment_method || 'cash',
              sessions_count: l.qty || 1,
              refund_policy_accepted: body.refund_policy_accepted, refund_policy_hash: body.refund_policy_hash,
            });
            results.push({ kind: 'home_care', ok: true, id: (r as any).id });
          }
        } else if (g.kind === 'doctor') {
          for (const l of g.items) {
            const meta = l.meta || {};
            const docId = meta.doctor_id || l.service_id;
            const doc = await this.providers.findOne({ account_id: docId });
            if (doc && doc.verified !== true) {
              throw new BadRequestException('provider_not_verified_by_admin');
            }
            const r = await this.apptSvc.create(user, {
              doctor_id: docId,
              service_type: meta.service_type || 'clinic',
              slot_start: body.scheduled_at || meta.slot_start,
              duration_minutes: meta.duration_minutes,
              patient_notes: l.notes,
              symptoms: meta.symptoms,
              visit_location: meta.visit_location,
              refund_policy_accepted: body.refund_policy_accepted, refund_policy_hash: body.refund_policy_hash,
            });
            results.push({ kind: 'doctor', ok: true, id: (r as any).id });
          }
        } else if (g.kind === 'pharmacy') {
          // Pharmacy needs delivery_address with lat/lng — taken from body or address
          const addr = body.delivery_address || body.address;
          if (!addr?.lat || !addr?.lng) {
            results.push({ kind: 'pharmacy', ok: false, error: 'delivery_address_with_lat_lng_required' });
          } else {
            const items = g.items.map((l: any) => ({ medicine_id: l.service_id, qty: l.qty || 1, name_ar: l.name_ar, price: l.price }));
            const r = await this.ordersSvc.create(user, { items, delivery_address: addr, refund_policy_accepted: body.refund_policy_accepted, refund_policy_hash: body.refund_policy_hash });
            results.push({ kind: 'pharmacy', ok: true, id: (r as any).id });
          }
        } else {
          results.push({ kind: g.kind, ok: false, error: 'unsupported_kind' });
        }
      } catch (e: any) {
        results.push({ kind: g.kind, ok: false, error: e?.message || e?.response?.message || 'failed' });
      }
    }
    // Atomic-ish rollback: if ANY group failed, cancel all bookings created
    // earlier in this run so the patient never ends up with a half-cart state.
    const anyFailed = results.some(r => !r.ok);
    if (anyFailed) {
      for (const r of results) {
        if (!r.ok || !r.id) continue;
        try { await this.cancelBooking({ id: user.id, role: 'system' }, r.kind, r.id, 'checkout_rollback'); r.rolled_back = true; } catch { /* ignore */ }
      }
      return { results, remaining_cart: await this.cart.get(user), rolled_back: true };
    }
    // All groups succeeded — clear those cart lines.
    for (const r of results) if (r.ok) await this.cart.clear(user, r.kind);
    return { results, remaining_cart: await this.cart.get(user), rolled_back: false };
  }

  // ── Write-Behind Caching helper (additive, non-breaking) ─────────
  // In-memory fallback lock for this orchestrator instance. The canonical
  // Redis lock lives in unified-bookings.service.ts (acquireBookingLock);
  // this mirror keeps the module's service usable without adding a Redis dep.
  private writeBehindLocks = new Map<string, number>();
  private writeBehindQueue?: BullMQQueue;

  private acquireWriteBehindLock(providerId: string, slotTs: number): void {
    const key = `wb:lock:${providerId}:${slotTs}`;
    const now = Date.now();
    const exp = this.writeBehindLocks.get(key);
    if (exp && exp > now) {
      throw new ConflictException({
        code: 'CONCURRENT_SLOT_CONFLICT',
        message: 'هذا الوقت محجوز حالياً ومقفل لعملية دفع أخرى، يرجى المحاولة بعد 5 دقائق أو اختيار موعد آخر.',
      });
    }
    this.writeBehindLocks.set(key, now + 300_000);
  }

  private releaseWriteBehindLock(providerId: string, slotTs: number): void {
    this.writeBehindLocks.delete(`wb:lock:${providerId}:${slotTs}`);
  }

  /**
   * Write-Behind slot reservation (module orchestrator mirror).
   * 1) Redis/in-memory slot check, 2) immediate bookingId, 3) background persist.
   */
  async reserveWithWriteBehind(
    providerId: string,
    slotTs: number,
    patientId: string,
    persistFn: () => Promise<any>,
  ): Promise<{ bookingId: string; queued: boolean }> {
    this.acquireWriteBehindLock(providerId, slotTs);
    const bookingId = randomUUID();
    const bg = async () => {
      try {
        await persistFn();
      } catch (err) {
        this.releaseWriteBehindLock(providerId, slotTs);
        logEvent('warn', 'write_behind_persist_failed', { booking_id: String(bookingId), error: (err as Error)?.message || String(err) }, 'unified-bookings');
      }
    };
    if (this.writeBehindQueue?.add) {
      try {
        await this.writeBehindQueue.add('persist-booking', { bookingId, providerId, slotTs, patientId }, { attempts: 3, backoff: { type: 'exponential', delay: 1000 } });
      } catch {
        setImmediate(() => void bg());
      }
    } else {
      setImmediate(() => void bg());
    }
    return { bookingId, queued: true };
  }

  async reserveSlotWriteBehind(
    providerId: string,
    slotTs: number,
    patientId: string,
    persistFn: () => Promise<any>,
  ): Promise<{ bookingId: string; queued: boolean }> {
    return this.reserveWithWriteBehind(providerId, slotTs, patientId, persistFn);
  }
}

@Controller('unified-bookings')
@SelfService()
@UseGuards(JwtAuthGuard)
export class UnifiedBookingsController {
  constructor(private svc: UnifiedBookingsService) {}

  @Get('mine') mine(@CurrentUser() u: any, @Query() q: any) { return this.svc.myTimeline(u, { state: q.state, kind: q.kind, include_hidden: q.include_hidden === '1' || q.include_hidden === 'true' }); }
  // PT-54: the patient hides or shows a finished visit in their own history (owner only; the visit itself is not changed)
  @Post(':kind/:id/hide') hide(@CurrentUser() u: any, @Param('kind') k: string, @Param('id') id: string) { return this.svc.setVisitHidden(u, k, id, true); }
  @Post(':kind/:id/unhide') unhide(@CurrentUser() u: any, @Param('kind') k: string, @Param('id') id: string) { return this.svc.setVisitHidden(u, k, id, false); }
  @Post()
  @RequireIdempotency()
  create(@CurrentUser() u: any, @Body() b: CreateDto) { return this.svc.createConsultationContract(u, b); }
  @Post(':id/cancel')
  @RequireIdempotency()
  cancelRoot(@CurrentUser() u: any, @Param('id') id: string, @Body() b: CancelRootDto) { return this.svc.cancelConsultationContract(u, id, b.reason); }
  @Post(':id/reschedule')
  @RequireIdempotency()
  rescheduleRoot(@CurrentUser() u: any, @Param('id') id: string, @Body() b: RescheduleRootDto) { return this.svc.rescheduleConsultationContract(u, id, b.new_slot_id); }
  @Get(':id/call-token')
  callToken(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.consultationCallToken(u, id); }
  @Get(':kind/:id') one(@CurrentUser() u: any, @Param('kind') k: string, @Param('id') id: string) { return this.svc.getOne(u, k, id); }
  @Post(':kind/:id/cancel')
  @RequireIdempotency()
  cancel(@CurrentUser() u: any, @Param('kind') k: string, @Param('id') id: string, @Body() b: CancelDto) { return this.svc.cancelBooking(u, k, id, b.reason || ''); }
  @Patch(':kind/:id/reschedule')
  @RequireIdempotency()
  resched(@CurrentUser() u: any, @Param('kind') k: string, @Param('id') id: string, @Body() b: ReschedDto) { return this.svc.rescheduleBooking(u, k, id, b.scheduled_at, b.reason); }
  @Post('match') match(@CurrentUser() u: any, @Body() b: MatchDto) { return this.svc.smartMatch(u, b); }
  @Post('nursing-broadcast')
  @RequireIdempotency()
  nursing(@CurrentUser() u: any, @Body() b: NursingDto) { return this.svc.nursingRadiusBroadcast(u, b); }
  @Post('diagnostics/orders')
  diagnosticsOrder(@CurrentUser() u: any, @Body() b: CreateDiagnosticOrderDto) { return this.svc.createDiagnosticOrder(u, b); }

  @Delete('diagnostics/cart')
  clearDiagnosticsCart(@CurrentUser() u: any) { return this.svc.clearDiagnosticsCart(u); }

  @Post('checkout-cart')
  @RequireIdempotency()
  checkout(@CurrentUser() u: any, @Body() b: CheckoutDto) { return this.svc.checkoutFromCart(u, b); }
}

import { LabsModule } from '../labs/labs.module';
import { RadiologyModule } from '../radiology/radiology.module';
import { CartModule } from '../cart/cart.module';
import { HomeCareModule } from '../home-care/home-care.module';
import { CareModule } from '../care/care.module';
import { OrdersModule } from '../orders/orders.module';
import { logEvent } from '../../common/structured-logger';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'Order', schema: OrderSchema },
      { name: 'PharmacyOrder', schema: PharmacyOrderSchema },
      { name: 'LabBooking', schema: LabBookingSchema },
      { name: 'RadiologyBooking', schema: RadiologyBookingSchema },
      { name: 'HomeCareBooking', schema: HomeCareBookingSchema },
      { name: 'DiagnosticOrder', schema: DiagnosticOrderSchema },
      { name: Appointment.name, schema: AppointmentSchema },
      { name: 'ProviderProfile', schema: ProviderProfileSchema },
      // P5.3: merged from BookingFlowModule + BookingOpsModule
      { name: 'SystemEvent', schema: SystemEventSchema },
      { name: 'BookingAttachment', schema: BookingAttachmentSchema },
    ]),
    LabsModule,
    RadiologyModule,
    HomeCareModule,
    CareModule,
    OrdersModule,
    CartModule,
    WorkflowEngineModule,
    LiveKitModule,
  ],
  controllers: [UnifiedBookingsController, BookingFlowController, BookingOpsController],
  providers: [UnifiedBookingsService, BookingFlowService, BookingOpsService],
})
export class UnifiedBookingsModule {}
