import { Module, Injectable, Controller, Get, Post, Param, Body, UseGuards, BadRequestException, NotFoundException, ForbiddenException, GoneException, Optional } from '@nestjs/common';
import { KillSwitchesService } from '../kill-switches/kill-switches.service';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Review, ReviewSchema } from '../../schemas/review.schema';
import { RefundRequest, RefundRequestSchema } from '../../schemas/refund-request.schema';
import { OrderSchema } from '../../schemas/order.schema';
import { LabBookingSchema } from '../../schemas/lab.schema';
import { RadiologyBookingSchema } from '../../schemas/radiology.schema';
import { HomeCareBookingSchema } from '../../schemas/home-care.schema';
import { Appointment, AppointmentSchema } from '../../schemas/appointment.schema';
import { JwtAuthGuard, CurrentUser, Roles, SelfService } from '../../common/auth.guard';

/** 765: review aspect codes — the only aspect values ever stored. */
export const ASPECT_CODES = ['accuracy', 'clarity', 'care', 'speed'];
import { UserRole } from '../../common/enums';
import { Permission, RequirePermissions } from '../../common/permissions';
import { EventsModule } from '../events/events.module';
import { EventBusService } from '../events/event-bus.service';
import { RateDto, RebookDto, CancelDto, TransitionDto } from './patient-ux.dto';
import { DurableEventsService, emitDurable } from '../durable-events/durable-events.service';

/** Reviews + Refund Requests + Rebook */
@Injectable()
export class PatientUxService {
  constructor(
    @InjectModel('Review') private reviews: Model<any>,
    @InjectModel('PatientUxRefund') private refunds: Model<any>,
    @InjectModel('Order') private orders: Model<any>,
    @InjectModel('LabBooking') private labs: Model<any>,
    @InjectModel('RadiologyBooking') private rads: Model<any>,
    @InjectModel('HomeCareBooking') private home: Model<any>,
    @InjectModel(Appointment.name) private appts: Model<any>,
    private events: EventEmitter2,
    private bus: EventBusService,
    @Optional() private readonly killSwitches?: KillSwitchesService,
    @Optional() private readonly durable?: DurableEventsService,
  ) {}

  private model(k: string): Model<any> {
    return k === 'pharmacy' ? this.orders : k === 'lab' ? this.labs : k === 'radiology' ? this.rads : k === 'nursing' ? this.home : this.appts;
  }

  /**
   * One view of a booking for rating: who the patient is, its state, and the provider being rated.
   * Pharmacy orders live in pharmacy_orders (current flow, provider = selected allocation's pharmacy)
   * or in the legacy cart `orders`.
   */
  private async bookingForReview(kind: string, id: string): Promise<{ patient: string; state: string; provider: string | null } | null> {
    if (kind === 'pharmacy') {
      const cur: any = await this.orders.db?.collection('pharmacy_orders').findOne({ id });
      if (cur) {
        const alloc: any = cur.selected_allocation_id ? await this.orders.db.collection('pharmacy_allocations').findOne({ id: cur.selected_allocation_id }) : null;
        return { patient: cur.patient_account_id, state: String(cur.status || '').toUpperCase(), provider: alloc?.pharmacy_account_id || null };
      }
    }
    const b: any = await this.model(kind).findOne({ id: { $eq: id } }).lean();
    if (!b) return null;
    return {
      patient: b.patient_id,
      state: String(b.state || b.status || '').toUpperCase(),
      provider: b.provider_id || b.provider_account_id || b.assigned_provider_id || b.doctor_id || b.pharmacy_id || null,
    };
  }

  async rate(user: any, body: { booking_kind: string; booking_id: string; rating: number; comment?: string; aspects?: any }) {
    // Issue 955: the admin kill switch stops new reviews before anything is stored.
    await this.killSwitches?.assertOn('reviews_enabled');
    if (!body.rating || body.rating < 1 || body.rating > 5) throw new BadRequestException('invalid_rating');
    const b = await this.bookingForReview(body.booking_kind, body.booking_id);
    if (!b) throw new NotFoundException();
    if (b.patient !== user.id) throw new BadRequestException('not_owner');

    // Only a finished service can be rated (each vertical's final state).
    const done: Record<string, string[]> = {
      pharmacy: ['DELIVERED', 'COMPLETED'],
      lab: ['REPORTED', 'RESULT_READY'],
      radiology: ['REPORT_READY', 'REPORT_PUBLISHED', 'COMPLETED'],
      nursing: ['COMPLETED'],
    };
    const allowed = done[body.booking_kind] || ['COMPLETED'];
    if (!allowed.includes(b.state)) throw new ForbiddenException(`rating_allowed_after_${allowed[0].toLowerCase()}`);

    const provider_id = b.provider;
    if (!provider_id) throw new BadRequestException('no_provider');

    // 765: aspects are stored as known codes only; free-form sentences are dropped.
    const aspects = Array.isArray(body.aspects)
      ? [...new Set(body.aspects.filter((a: any) => ASPECT_CODES.includes(a)))]
      : [];
    const status = body.rating < 3 ? 'pending_review' : 'approved';

    const review: any = await this.reviews.findOneAndUpdate(
      { booking_kind: { $eq: body.booking_kind }, booking_id: { $eq: body.booking_id } },
      { $set: { provider_id, patient_id: user.id, booking_kind: body.booking_kind, booking_id: body.booking_id, rating: body.rating, comment: body.comment, aspects, status } },
      { upsert: true, new: true }
    );
    // loyalty: one award per booking review (awardPoints is idempotent on the ref)
    this.events.emit('review.submitted', { user_id: user.id, review_id: `${body.booking_kind}:${body.booking_id}` });
    return review;
  }

  async requestRefund(user: any, body: { booking_kind: string; booking_id: string; reason: string; amount?: number }) {
    if (!body.reason) throw new BadRequestException('reason_required');
    const M = this.model(body.booking_kind);
    const b: any = await M.findOne({ id: { $eq: body.booking_id } }).lean();
    if (!b || b.patient_id !== user.id) throw new BadRequestException('not_owner');
    if (!['paid', 'partially_refunded'].includes(b.payment_status)) throw new BadRequestException('not_eligible_for_refund');
    const existing = await this.refunds.findOne({ booking_id: { $eq: body.booking_id }, status: 'requested' });
    if (existing) return existing.toObject();
    const rr = await this.refunds.create({ booking_kind: body.booking_kind, booking_id: body.booking_id, patient_id: user.id, reason: body.reason, amount: body.amount });
    await emitDurable(this.durable, this.events, 'refund.requested', rr.toObject(), `refund.requested:${rr.id}`);
    return rr.toObject();
  }

  async myRefunds(user: any) {
    return this.refunds.find({ patient_id: user.id }).sort({ createdAt: -1 }).lean();
  }

  /** ADMIN: list all refund requests with optional status filter. */
  async adminListRefunds(status?: string) {
    const filter: any = {};
    if (status) filter.status = status;
    return this.refunds.find(filter).sort({ createdAt: -1 }).limit(500).lean();
  }

  /** ADMIN: decide on a refund request (approve / reject). */
  async adminDecideRefund(admin: any, id: string, decision: 'approved' | 'rejected', note?: string, amount?: number) {
    const r: any = await this.refunds.findOne({ id: { $eq: id } });
    if (!r) throw new NotFoundException('refund_not_found');
    if (r.status !== 'requested') throw new BadRequestException('not_pending');
    r.status = decision;
    r.decided_at = new Date();
    r.decided_by = admin.id;
    if (note) r.admin_note = note;
    if (decision === 'approved' && amount) r.amount = amount;
    await r.save();
    // If approved, mark booking payment status (best-effort)
    if (decision === 'approved') {
      try {
        const M = this.model(r.booking_kind);
        await M.updateOne({ id: { $eq: r.booking_id } }, { $set: { payment_status: 'refunded', refunded_at: new Date(), refund_amount: r.amount } });
      } catch {}
    }
    // Persistent audit log entry (visible in admin events/audit feed)
    this.bus.emit({
      type: `refund.${decision}`,
      entity_type: 'refund_request',
      entity_id: r.id,
      actor_account_id: admin.id,
      actor_role: 'admin',
      patient_account_id: r.patient_id,
      reason_code: r.reason,
      meta: { booking_kind: r.booking_kind, booking_id: r.booking_id, amount: r.amount, note },
    }).catch(() => null);
    await emitDurable(this.durable, this.events, 'refund.decided', { id, decision }, `refund.decided:${id}:${decision}`);
    return r.toObject();
  }

  /** Re-book a previous booking (clones core fields). */
  async rebook(user: any, body: { booking_kind: string; booking_id: string; scheduled_at: string }) {
    const M = this.model(body.booking_kind);
    const prev: any = await M.findOne({ id: { $eq: body.booking_id }, patient_id: { $eq: user.id } }).lean();
    if (!prev) throw new NotFoundException();
    // Strip non-cloneable fields
    const clone: any = JSON.parse(JSON.stringify(prev));
    delete clone._id; delete clone.id; delete clone.createdAt; delete clone.updatedAt;
    delete clone.state; delete clone.status; delete clone.assignment;
    delete clone.payment_status; delete clone.paid_at; delete clone.transaction_id;
    clone.scheduled_at = body.scheduled_at ? new Date(body.scheduled_at) : new Date();
    clone.state = 'created'; clone.status = 'pending';
    const created = await M.create(clone);
    this.events.emit('booking.rebooked', { kind: body.booking_kind, original_id: body.booking_id, new_id: created.id });
    return { kind: body.booking_kind, id: created.id };
  }
}

@Controller('patient-ux')
@SelfService()
@UseGuards(JwtAuthGuard)
export class PatientUxController {
  constructor(private svc: PatientUxService) {}
  @Post('review') rate(@CurrentUser() u: any, @Body() b: RateDto) { return this.svc.rate(u, b); }
  // One refund path (owner decision 952): a refund is the cancellation of a booking (decision 26) or a return, both of
  // which refund through Moyasar. This queue only set payment_status 'refunded' with no money moved; no client used it.
  @Post('refund') refundDisabled(): never { throw new GoneException('refund_request_disabled_use_cancel_or_return'); }
  @Get('refund/mine') refunds(@CurrentUser() u: any) { return this.svc.myRefunds(u); }
  @Post('rebook') rebook(@CurrentUser() u: any, @Body() b: RebookDto) { return this.svc.rebook(u, b); }
}

/** Admin queue for refund requests (approve / reject). */
@Controller('admin/refunds')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminRefundsController {
  constructor(private svc: PatientUxService) {}
  @RequirePermissions(Permission.ORDER_REFUND)
  @Get() list() { return this.svc.adminListRefunds(); }
  @RequirePermissions(Permission.ORDER_REFUND)
  @Get('pending') pending() { return this.svc.adminListRefunds('requested'); }
  // Approving marked the booking 'refunded' without a Moyasar refund (one refund path, owner decision 952).
  @RequirePermissions(Permission.ORDER_REFUND)
  @Post(':id/decide') decideDisabled(): never { throw new GoneException('refund_decision_disabled_use_order_or_returns_page'); }
}

/**
 * Admin Manual Override Controller — used to manually intervene in orders / payments
 * when automated flows get stuck. Every action is logged to the persistent audit log.
 */
@Injectable()
export class AdminOverrideService {
  constructor(
    @InjectModel('Order') private orders: Model<any>,
    @InjectModel('LabBooking') private labs: Model<any>,
    @InjectModel('RadiologyBooking') private rads: Model<any>,
    @InjectModel('HomeCareBooking') private home: Model<any>,
    @InjectModel(Appointment.name) private appts: Model<any>,
    private bus: EventBusService,
  ) {}
  private modelFor(kind: string): Model<any> | null {
    switch (kind) {
      case 'pharmacy': return this.orders;
      case 'lab': return this.labs;
      case 'radiology': return this.rads;
      case 'nursing': case 'home_care': return this.home;
      case 'care': case 'consultation': return this.appts;
      default: return null;
    }
  }
  async forceCancel(admin: any, kind: string, id: string, reason: string) {
    const M = this.modelFor(kind);
    if (!M) throw new BadRequestException('invalid_kind');
    const doc: any = await M.findOne({ id: { $eq: id } });
    if (!doc) throw new NotFoundException('not_found');
    const before = { state: doc.state, status: doc.status, payment_status: doc.payment_status };
    doc.state = 'CANCELLED';
    doc.status = 'cancelled';
    doc.cancelled_at = new Date();
    doc.cancel_reason = `admin_override: ${reason}`;
    doc.admin_override_at = new Date();
    doc.admin_override_by = admin.id;
    await doc.save();
    this.bus.emit({
      type: 'admin.override.cancel',
      entity_type: kind === 'pharmacy' ? 'order' : 'booking',
      entity_id: id,
      actor_account_id: admin.id,
      actor_role: 'admin',
      reason_code: reason,
      patient_account_id: doc.patient_id,
      before,
      after: { state: 'CANCELLED', status: 'cancelled' },
      meta: { kind, reason },
    }).catch(() => null);
    return doc.toObject();
  }
  async forceTransition(admin: any, kind: string, id: string, state: string, reason: string) {
    const M = this.modelFor(kind);
    if (!M) throw new BadRequestException('invalid_kind');
    const doc: any = await M.findOne({ id: { $eq: id } });
    if (!doc) throw new NotFoundException('not_found');
    const before = { state: doc.state, status: doc.status };
    doc.state = state;
    doc.status = state.toLowerCase();
    doc.admin_override_at = new Date();
    doc.admin_override_by = admin.id;
    await doc.save();
    this.bus.emit({
      type: 'admin.override.transition',
      entity_type: kind === 'pharmacy' ? 'order' : 'booking',
      entity_id: id,
      actor_account_id: admin.id,
      actor_role: 'admin',
      reason_code: reason,
      patient_account_id: doc.patient_id,
      before,
      after: { state, status: state.toLowerCase() },
      meta: { kind, target_state: state, reason },
    }).catch(() => null);
    return doc.toObject();
  }
  async markPayment(admin: any, kind: string, id: string, payment_status: 'paid' | 'refunded' | 'failed', reason: string, amount?: number) {
    const M = this.modelFor(kind);
    if (!M) throw new BadRequestException('invalid_kind');
    const doc: any = await M.findOne({ id: { $eq: id } });
    if (!doc) throw new NotFoundException('not_found');
    const before = { payment_status: doc.payment_status, amount: doc.amount_total };
    doc.payment_status = payment_status;
    if (payment_status === 'refunded') { doc.refunded_at = new Date(); if (amount) doc.refund_amount = amount; }
    if (payment_status === 'paid') doc.paid_at = new Date();
    doc.admin_override_at = new Date();
    doc.admin_override_by = admin.id;
    await doc.save();
    this.bus.emit({
      type: `admin.override.payment_${payment_status}`,
      entity_type: 'payment',
      entity_id: id,
      actor_account_id: admin.id,
      actor_role: 'admin',
      reason_code: reason,
      patient_account_id: doc.patient_id,
      before,
      after: { payment_status, amount },
      meta: { kind, amount, reason },
    }).catch(() => null);
    return doc.toObject();
  }
}

@Controller('admin/override')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminOverrideController {
  constructor(private svc: AdminOverrideService) {}
  /** Force-cancel any order/booking. */
  @RequirePermissions(Permission.ORDER_CANCEL)
  @Post('cancel') cancel(@CurrentUser() u: any, @Body() body: CancelDto) {
    if (!body?.reason) throw new BadRequestException('reason_required');
    return this.svc.forceCancel(u, body.kind, body.id, body.reason);
  }
  /** Force any order/booking to a specific state (e.g., COMPLETED, DELIVERED). */
  @RequirePermissions(Permission.ORDER_REASSIGN)
  @Post('transition') transition(@CurrentUser() u: any, @Body() body: TransitionDto) {
    if (!body?.reason || !body?.state) throw new BadRequestException('reason_and_state_required');
    return this.svc.forceTransition(u, body.kind, body.id, body.state, body.reason);
  }
  /**
   * Marked a booking paid, refunded or failed by hand: "paid" with no Moyasar payment, "refunded" with no refund.
   * The patient pays only through Moyasar and refunds have one path (owner decision 952), so this is gone.
   */
  @RequirePermissions(Permission.ORDER_REFUND)
  @Post('payment') markPaymentDisabled(): never {
    throw new GoneException('manual_payment_status_disabled_moyasar_only');
  }
}

@Module({
  imports: [MongooseModule.forFeature([
    { name: 'Review', schema: ReviewSchema },
    // Distinct model name: insurance-engine also registers a 'RefundRequest' model (policy-window
    // refunds); sharing the name made Mongoose hand both modules the first-compiled schema,
    // silently stripping refund_percent/refund_amount on save. Collection kept for data continuity.
    { name: 'PatientUxRefund', schema: RefundRequestSchema, collection: 'refundrequests' },
    { name: 'Order', schema: OrderSchema },
    { name: 'LabBooking', schema: LabBookingSchema },
    { name: 'RadiologyBooking', schema: RadiologyBookingSchema },
    { name: 'HomeCareBooking', schema: HomeCareBookingSchema },
    { name: Appointment.name, schema: AppointmentSchema },
  ]), EventsModule],
  controllers: [PatientUxController, AdminRefundsController, AdminOverrideController],
  providers: [PatientUxService, AdminOverrideService],
  exports: [PatientUxService],
})
export class PatientUxModule {}
