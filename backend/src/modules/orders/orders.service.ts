import { postWalletEntry } from '../../common/wallet-ledger';
import axios from 'axios';
import { withRefunds } from './order-refund';
import { escapeRegex } from '../../common/slug.util';
// Use the CommonJS runtime export directly; namespace imports can be non-constructable in production bundles.
const PDFDocument = require('pdfkit');
import { Injectable, BadRequestException, NotFoundException, ForbiddenException, Inject, ServiceUnavailableException, Optional } from '@nestjs/common';
import { Model } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { countDeliveredOrder } from './ordered-count';
import { Connection } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Order, OrderDocument, PharmacyBid } from '../../schemas/order.schema';
import { Medicine, MedicineDocument } from '../../schemas/medicine.schema';
import { Delivery, DeliveryDocument } from '../../schemas/delivery.schema';
import { OrderState, ORDER_TRANSITIONS, UserRole, DeliveryState } from '../../common/enums';
import { EVENTS } from '../../common/events';
import { DispatchService } from './dispatch.service';
import { WorkflowEngineService } from '../workflow-engine/workflow-engine.module';
import { OrderRepository } from "./repositories/order.repository";
import { MedicineRepository } from "./repositories/medicine.repository";
import { DeliveryRepository } from "./repositories/delivery.repository";
import { PharmacyBidRepository } from "./repositories/pharmacybid.repository";
import { CouponService, LoyaltyRedeemService, RefundExecutor, CancellationPolicy } from '../finance-engine/finance-engine.module';
import { ProductRankingEventService } from '../product-ranking/product-ranking-event.service';
import { DurableEventsService, emitDurable } from '../durable-events/durable-events.service';
import { roundSar } from '../../common/money';
import { applyOrdersMarketScope, resolveOrdersMarketScope } from '../markets/orders-market-scope';

const round2 = (n: number) => roundSar(Number(n));

@Injectable()
export class OrdersService {
  constructor(
    @Inject('OrderRepository') private orderModel: OrderRepository,
    @Inject('MedicineRepository') private medModel: MedicineRepository,
    @Inject('DeliveryRepository') private delModel: DeliveryRepository,
    @Inject('PharmacyBidRepository') private bidModel: PharmacyBidRepository,
    private events: EventEmitter2,
    private dispatchSvc: DispatchService,
    private engine: WorkflowEngineService,
    @InjectConnection() private readonly conn: Connection,
    private readonly coupons: CouponService,
    private readonly loyaltyRedeem: LoyaltyRedeemService,
    private readonly refundExec: RefundExecutor,
    private readonly cancelPolicy: CancellationPolicy,
    @Optional() private readonly rankingEvents?: ProductRankingEventService,
    @Optional() private readonly durable?: DurableEventsService,
  ) {}

  /** Legacy /orders mutations must never operate on a pharmacy order. */
  private async assertNotCanonicalPharmacyOrder(order: any): Promise<void> {
    const isPharmacy = Boolean(
      order?.service_kind === 'pharmacy' ||
      order?.order_type === 'pharmacy' ||
      order?.type === 'pharmacy' ||
      order?.pharmacy_id ||
      (order?.basket_review_status && order.basket_review_status !== 'none') ||
      order?.insurance_details ||
      (Array.isArray(order?.items) && order.items.some((item: any) => item?.is_manual_entry || item?.is_substitute)),
    );
    if (isPharmacy) throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
  }

  // ============ CREATE ============
  /**
   * NEW FLOW (Geo Dispatch):
   *  - Patient submits items + delivery_address (with lat/lng)
   *  - NO pharmacy_id from client — system auto-selects
   *  - Backend dispatches: nearest pharmacy with best inventory match
   *  - If best pharmacy has <100% items, splits remaining into sub-order to next-best pharmacy
   */
  async create(patient: any, data: any) {
    // This route has no server-owned non-pharmacy discriminator and its implementation
    // performs legacy dispatch, auto-selection, PII persistence, and client-shaped pricing.
    // Reject before any lookup, write, dispatch, or fallback; canonical PharmacyOrder is required.
    throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
    /*
    const requestedKind = String(data.service_kind || data.order_type || data.type || '').toLowerCase();
    if (requestedKind === 'pharmacy' || requestedKind === 'medicine' || data.pharmacy_id) {
      throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
    }
    const inputItems = data.items || data.cartItems;
    if (!inputItems || inputItems.length === 0) throw new BadRequestException('Empty cart');
    // A1: the patient wallet is gone — wallet/wallet_split can no longer pay.
    if (['wallet', 'wallet_split'].includes(String(data.payment_method))) {
      throw new BadRequestException('payment_method_not_supported');
    }
    if (!data.delivery_address?.lat || !data.delivery_address?.lng) {
      throw new BadRequestException('Delivery location (lat/lng) required for dispatch');
    }
    const origin = { lat: data.delivery_address.lat, lng: data.delivery_address.lng };
    const deliveryMode = data.delivery_mode === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
    data.items = inputItems;

    // 1. Resolve items + handle manual entries (batch-fetch to avoid N+1)
    const knownIds = data.items.map((it: any) => it.medicine_id).filter(Boolean);
    const meds: any[] = knownIds.length ? await this.medModel.find({ id: { $in: knownIds } }).lean() : [];
    const medById = new Map<string, any>(meds.map((m: any) => [m.id, m]));
    const items: any[] = [];
    let subtotal = 0;
    for (const it of data.items) {
      let med: any = it.medicine_id ? medById.get(it.medicine_id) || null : null;
      const qty = Math.max(1, it.qty || 1);
      const price = med?.price ?? it.price ?? 0;
      if (!med && it.name_ar) {
        med = await this.medModel.create({
          name_ar: it.name_ar, name_en: it.name_en, active_ingredient: it.active_ingredient,
          price, category: 'medications', verified: false, source: 'patient',
          created_by_user_id: patient.id, created_by_role: patient.role,
        });
        this.events.emit(EVENTS.MEDICINE_PENDING_REVIEW, { medicine_id: med.id, by_role: patient.role });
      }
      if (!med) continue;
      items.push({ medicine_id: med.id, name_ar: med.name_ar, name_en: med.name_en, qty, price, image: med.image, is_manual_entry: !it.medicine_id });
      subtotal += price * qty;
    }
    const delivery_fee = deliveryMode === 'PICKUP' ? 0 : 15;

    // 2. Run dispatch
    const result = await this.dispatchSvc.dispatch(origin, items.map((i) => ({ medicine_id: i.medicine_id, qty: i.qty })));

    // 3. Create primary order
    const order = await this.orderModel.create({
      patient_id: patient.id,
      patient_name: patient.full_name,
      patient_phone: patient.phone,
      pharmacy_id: result.selected_pharmacy_id || undefined,
      prescription_id: data.prescription_id,
      items: result.ok && result.missing_items.length > 0
        ? items.filter((it) => result.fulfilled_items.some((f) => f.medicine_id === it.medicine_id))
        : items,
      subtotal: (result.ok && result.missing_items.length > 0
        ? items.filter((it) => result.fulfilled_items.some((f) => f.medicine_id === it.medicine_id))
        : items).reduce((s, it) => s + it.price * it.qty, 0),
      delivery_fee,
      delivery_mode: deliveryMode,
      total: 0, // set below
      delivery_address: data.delivery_address,
      notes: data.notes,
      payment_method: data.payment_method || 'cash',
      payment_status: 'pending',
      insurance_status: data.insurance_status || (data.hasInsurance || data.payment_method === 'insurance' ? 'PENDING' : 'NONE'),
      insurance_copay: data.total_copay || 0,
      basket_review_status: items.some(i => i.is_manual_entry) ? 'pending_pharmacy_review' : 'none',
      state: OrderState.CREATED,
      state_history: [{ from: '', to: OrderState.CREATED, by_user_id: patient.id, by_role: patient.role, at: new Date() }],
      dispatch: {
        current_radius_km: result.radius_used,
        attempts: result.attempts,
        selected_pharmacy_id: result.selected_pharmacy_id || undefined,
        selection_reason: result.ok ? `Auto-selected nearest pharmacy with highest item availability (${result.best_candidate?.available_count}/${items.length} items within ${result.radius_used}km)` : 'No pharmacy could fulfill any items — escalated to admin',
        started_at: new Date(),
      },
      is_split: false,
    });
    // ── E1: server-computed pricing — the client NEVER sets the total ──────
    // (Previously `data.totalAmount` from the request body was trusted, letting
    //  a patient underpay by sending any total. Now discounts are validated
    //  server-side and the total is always computed here.)
    const preTotal = round2(order.subtotal + delivery_fee);
    let couponDiscount = 0;
    let loyaltyDiscount = 0;
    let loyaltyPointsUsed = 0;
    const categories = items.map((i: any) => i.category).filter(Boolean);

    if (data.coupon_code) {
      const v = await this.coupons.validate(patient.id, String(data.coupon_code), { order_total: preTotal, categories });
      if (!v.valid) throw new BadRequestException(`coupon_invalid: ${v.reason}`);
      couponDiscount = v.discount;
    }
    if (Number(data.loyalty_points) > 0) {
      const q = await this.loyaltyRedeem.quote(patient.id, preTotal - couponDiscount);
      loyaltyPointsUsed = Math.min(Math.floor(Number(data.loyalty_points)), q.max_points_for_order);
      loyaltyDiscount = round2(loyaltyPointsUsed * q.point_value_sar);
    }

    order.total = Math.max(0, round2(preTotal - couponDiscount - loyaltyDiscount));
    (order as any).coupon_code = couponDiscount > 0 ? String(data.coupon_code).toUpperCase() : undefined;
    (order as any).coupon_discount = couponDiscount;
    (order as any).loyalty_points_used = loyaltyPointsUsed;
    (order as any).loyalty_discount = loyaltyDiscount;
    (order as any).price_before_discounts = preTotal;
    await order.save();

    // Mutations AFTER the order exists — compensated on failure
    try {
      if (couponDiscount > 0) {
        await this.coupons.apply(patient.id, String(data.coupon_code), order.id, { order_total: preTotal, categories });
      }
      if (loyaltyPointsUsed > 0) {
        await this.loyaltyRedeem.redeem(patient.id, order.id, loyaltyPointsUsed, preTotal - couponDiscount);
      }
      // A1: wallet payment removed — the guard at the top of create() rejects
      // wallet/wallet_split before an order exists, so no wallet debit can occur.
    } catch (e) {
      // Compensate: release coupon + re-credit points, then surface the error
      try { await this.coupons.release(order.id); } catch {}
      try { await this.loyaltyRedeem.refundRedemption(patient.id, order.id); } catch {}
      throw e;
    }

    await emitDurable(this.durable, this.events, EVENTS.ORDER_CREATED, { order_id: order.id, patient_id: patient.id }, `${EVENTS.ORDER_CREATED}:${order.id}`);
    await this.engine.announceCreated({ kind: 'pharmacy', entity_id: order.id, actor_account_id: patient.id, actor_role: 'patient', patient_account_id: patient.id, meta: { pharmacy_id: result.selected_pharmacy_id, items: items.length, total: order.total } });

    // 4. If no dispatch possible -> escalate
    if (!result.ok) {
      // Re-read to avoid stale __v after transitions emit save() in event handlers
      const fresh = await this.orderModel.findOne({ id: order.id });
      if (fresh) {
        fresh.state = OrderState.ESCALATED_TO_ADMIN;
        fresh.escalated = true;
        fresh.state_history.push({ from: OrderState.CREATED, to: OrderState.ESCALATED_TO_ADMIN, by_user_id: 'system', by_role: 'system', reason: 'no-pharmacy-available', at: new Date() } as any);
        await fresh.save();
        this.events.emit(EVENTS.ORDER_ESCALATED, { order_id: fresh.id });
      }
      return this.getById(order.id);
    }

    // 5. Transition primary order to PHARMACY_RECEIVED
    await this.transition(order.id, OrderState.VALIDATED, patient);
    await this.transition(order.id, OrderState.PHARMACY_RECEIVED, { id: 'system', role: 'system' });
    this.events.emit(EVENTS.ORDER_RECEIVED_BY_PHARMACY, { order_id: order.id, pharmacy_id: result.selected_pharmacy_id });

    // 6. If split needed -> create sub-order for remaining items
    if (result.missing_items.length > 0) {
      const missingFullItems = items.filter((it) => result.missing_items.some((m) => m.medicine_id === it.medicine_id));
      const splitResult = await this.dispatchSvc.dispatchSplit(
        origin,
        missingFullItems.map((i) => ({ medicine_id: i.medicine_id, qty: i.qty })),
        [result.selected_pharmacy_id!],
      );
      const sub = await this.orderModel.create({
        patient_id: patient.id, patient_name: patient.full_name, patient_phone: patient.phone,
        pharmacy_id: splitResult.selected_pharmacy_id || undefined,
        items: splitResult.ok ? missingFullItems.filter((it) => splitResult.fulfilled_items.some((f) => f.medicine_id === it.medicine_id)) : missingFullItems,
        subtotal: missingFullItems.reduce((s, it) => s + it.price * it.qty, 0),
        delivery_fee: 0, // bundled with the primary order
        delivery_mode: deliveryMode,
        total: missingFullItems.reduce((s, it) => s + it.price * it.qty, 0),
        delivery_address: data.delivery_address, notes: data.notes,
        state: splitResult.ok ? OrderState.PHARMACY_RECEIVED : OrderState.ESCALATED_TO_ADMIN,
        state_history: [{ from: '', to: OrderState.CREATED, by_user_id: patient.id, by_role: patient.role, at: new Date() }],
        dispatch: {
          current_radius_km: splitResult.radius_used,
          attempts: [],
          selected_pharmacy_id: splitResult.selected_pharmacy_id || undefined,
          selection_reason: 'Split-order fallback to next nearest pharmacy',
          started_at: new Date(),
        },
        is_split: true, parent_order_id: order.id,
      });
      // Re-fetch parent before final save to dodge stale __v
      await this.orderModel.updateOne(
        { id: order.id },
        { $set: { sub_order_ids: [sub.id], is_split: true } },
      );
      await emitDurable(this.durable, this.events, EVENTS.ORDER_CREATED, { order_id: sub.id, patient_id: patient.id, split_from: order.id }, `${EVENTS.ORDER_CREATED}:${sub.id}`);
    }

    return this.getById(order.id);
    */
  }

  // ============ STATE MACHINE TRANSITIONS ============
  async transition(orderId: string, to: OrderState, by: any, reason?: string) {
    const order = await this.orderModel.findOne({ id: orderId });
    if (!order) throw new NotFoundException();
    await this.assertNotCanonicalPharmacyOrder(order);
    const allowed = ORDER_TRANSITIONS[order.state] || [];
    if (by.role !== UserRole.ADMIN && by.role !== 'system' && !allowed.includes(to)) {
      throw new BadRequestException(`Invalid transition ${order.state} → ${to}`);
    }
    const from = order.state;
    return await this.engine.apply({
      kind: 'pharmacy', entity_id: order.id, from_domain: from, to_domain: to,
      actor_account_id: by.id, actor_role: by.role, patient_account_id: order.patient_id, reason,
      mutate: async () => {
        order.state = to;
        order.state_history.push({ from, to, by_user_id: by.id, by_role: by.role, reason, at: new Date() } as any);
        if (to === OrderState.REJECTED) {
          order.rejection_reason = reason; order.rejected_by = by.id;
          this.events.emit(EVENTS.ORDER_REJECTED, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
          order.escalated = true;
          order.state_history.push({ from: to, to: OrderState.ESCALATED_TO_ADMIN, by_user_id: 'system', by_role: 'system', reason: 'auto-escalate-on-reject', at: new Date() } as any);
          order.state = OrderState.ESCALATED_TO_ADMIN;
          this.events.emit(EVENTS.ORDER_ESCALATED, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        }
        if (to === OrderState.READY_FOR_DISPATCH) {
          const existingDel = await this.delModel.findOne({ order_id: order.id });
          if (!existingDel) await this.delModel.create({ order_id: order.id, pharmacy_id: order.pharmacy_id, state: DeliveryState.UNASSIGNED });
          this.events.emit(EVENTS.ORDER_READY, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        }
        if (to === OrderState.ASSIGNED_TO_DELIVERY) this.events.emit(EVENTS.ORDER_ASSIGNED, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        if (to === OrderState.OUT_FOR_DELIVERY) this.events.emit(EVENTS.ORDER_OUT_FOR_DELIVERY, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        if (to === OrderState.DELIVERED) {
          this.events.emit(EVENTS.ORDER_DELIVERED, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
          // A chronic refill is fulfilled only after this verified delivery state.
          // Do not infer a package quantity or a next-refill date without a
          // dispensed-quantity contract from the pharmacy.
          await this.conn.collection('medicationreminders').updateOne(
            { patient_id: order.patient_id, refill_pending_order_id: order.id },
            { $set: { order_id: order.id, refill_fulfilled_at: new Date() }, $unset: { refill_pending_order_id: 1 } },
          );

          // "Most ordered": +1 on each distinct product of a delivered order (DELIVERED is reached once per order).
          await countDeliveredOrder(this.conn, order.items);

          // Continuous Dynamic Re-Ranking: Ingest completed purchases
          if (Array.isArray(order.items) && this.rankingEvents) {
            for (const it of order.items) {
              if (it.medicine_id) {
                this.rankingEvents.recordEvent({
                  eventType: 'purchase_completed',
                  drugId: it.medicine_id,
                  pharmacyId: order.pharmacy_id || 'global',
                  quantity: it.qty || 1,
                  userId: order.patient_id,
                }).catch(() => {});
              }
            }
          }
        }
        if (to === OrderState.CANCELLED) this.events.emit(EVENTS.ORDER_CANCELLED, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        if (to === OrderState.ACCEPTED) {
          this.events.emit(EVENTS.ORDER_ACCEPTED, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
          if (order.pharmacy_id) await this.dispatchSvc.deductStock(order.pharmacy_id, order.items.map((it: any) => ({ medicine_id: it.medicine_id, qty: it.qty })));
        }
        if (to === OrderState.PREPARING) this.events.emit(EVENTS.ORDER_PREPARING, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        if (to === OrderState.PARTIALLY_FULFILLED) this.events.emit(EVENTS.ORDER_PARTIAL, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        if (to === OrderState.PHARMACY_RECEIVED) this.events.emit(EVENTS.ORDER_RECEIVED_BY_PHARMACY, { order_id: order.id, patient_id: order.patient_id, pharmacy_id: order.pharmacy_id });
        await order.save();
        return order.toObject();
      },
    });
  }

  // ============ QUERIES ============
  private assertOrderAccess(order: any, user?: any) {
    if (!user) return;
    const role = String(user.role || '').toLowerCase();
    if (role === UserRole.ADMIN || role === 'admin' || role === 'super_admin') return;
    if (role === UserRole.PATIENT && order.patient_id === user.id) return;
    if (['pharmacy', 'provider'].includes(role) && order.pharmacy_id === user.id) return;
    // Patient-owned order identifiers must not reveal existence to unrelated users.
    throw new NotFoundException('order_not_found');
  }

  async getById(id: string, user?: any) {
    const q = this.orderModel.findOne({ id }, { _id: 0, __v: 0 });
    const o = typeof (q as any)?.lean === 'function' ? await (q as any).lean() : await q;
    if (!o) throw new NotFoundException();
    this.assertOrderAccess(o, user);
    // Hydrate sub-orders
    if ((o as any).is_split && (o as any).sub_order_ids?.length) {
      const qSubs = this.orderModel.find({ id: { $in: (o as any).sub_order_ids } }, { _id: 0, __v: 0 });
      const subs = typeof (qSubs as any)?.lean === 'function' ? await (qSubs as any).lean() : await qSubs;
      (o as any).sub_orders = subs;
    }
    // the patient who owns the order sees its refund status; staff reads are unchanged
    const owner = String((o as any).patient_id || '');
    if (user?.id && owner && owner === String(user.id)) {
      try { return (await withRefunds(this.conn as never, owner, [o as any]))[0]; } catch { return o; }   // an unreadable refund record never hides the order
    }
    return o;
  }
  /**
   * The patient's own orders, each with its `refund` (null, or { state, amount, partial, method, reason, requested_at, refunded_at }: PD-819, the refund tab of the app).
   * `refundsOnly` keeps only the orders that have a refund of any state.
   */
  async listMine(patient_id: string, type?: string, refundsOnly = false) {
    const q: any = { patient_id, parent_order_id: { $exists: false } };
    if (type) {
      q.type = type;
    }
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const query = this.orderModel.find(q, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(100);
    const rows: any[] = typeof (query as any)?.lean === 'function' ? await (query as any).lean() : await query;
    try {
      const withRefund = await withRefunds(this.conn as never, patient_id, rows);
      return refundsOnly ? withRefund.filter((o) => o.refund !== null) : withRefund;
    } catch (e) {
      // the orders list never fails because the refund records could not be read; the refund tab itself has nothing to show without them
      if (refundsOnly) throw e;
      return rows;
    }
  }
  async listForPharmacy(pharmacy_id: string, state?: OrderState) {
    const q: any = { pharmacy_id };
    if (state) q.state = state;
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const query = this.orderModel.find(q, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(200);
    return typeof (query as any)?.lean === 'function' ? (query as any).lean() : query;
  }
  async listAll(state?: OrderState, search?: string) {
    const q: any = {};
    if (state) q.state = state;
    if (search) q.$or = [{ id: search }, { patient_phone: { $regex: escapeRegex(String(search)), $options: 'i' } }];
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const query = this.orderModel.find(q, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(500);
    return typeof (query as any)?.lean === 'function' ? (query as any).lean() : query;
  }
  async listEscalated() {
    const q: any = { escalated: true, state: { $ne: OrderState.DELIVERED } };
    applyOrdersMarketScope(q, resolveOrdersMarketScope());
    const query = this.orderModel.find(q, { _id: 0, __v: 0 });
    return typeof (query as any)?.lean === 'function' ? (query as any).lean() : query;
  }

  // ============ PHARMACY ACTIONS ============
  async accept(orderId: string, by: any) { return this.transition(orderId, OrderState.ACCEPTED, by); }
  async reject(orderId: string, by: any, reason: string) {
    // On rejection, attempt re-dispatch to next best pharmacy automatically
    const order = await this.orderModel.findOne({ id: orderId });
    if (!order) throw new NotFoundException();
    const rejectedPharm = order.pharmacy_id;
    await this.transition(orderId, OrderState.REJECTED, by, reason);
    if (order.delivery_address?.lat && order.delivery_address?.lng) {
      const result = await this.dispatchSvc.dispatchSplit(
        { lat: order.delivery_address.lat, lng: order.delivery_address.lng },
        order.items.map((it: any) => ({ medicine_id: it.medicine_id, qty: it.qty })),
        rejectedPharm ? [rejectedPharm] : [],
      );
      if (result.ok) {
        order.pharmacy_id = result.selected_pharmacy_id!;
        order.escalated = false;
        order.state = OrderState.CREATED;
        order.state_history.push({ from: OrderState.ESCALATED_TO_ADMIN, to: OrderState.CREATED, by_user_id: 'system', by_role: 'system', reason: 're-dispatch-after-rejection', at: new Date() } as any);
        await order.save();
        await this.transition(orderId, OrderState.PHARMACY_RECEIVED, { id: 'system', role: 'system' });
      }
    }
    return this.getById(orderId);
  }
  async markPreparing(orderId: string, by: any) { return this.transition(orderId, OrderState.PREPARING, by); }
  async markReady(orderId: string, by: any) { return this.transition(orderId, OrderState.READY_FOR_DISPATCH, by); }
  async markPartial(orderId: string, by: any, unavailableMedicineIds: string[]) {
    const o = await this.orderModel.findOne({ id: orderId });
    if (!o) throw new NotFoundException();
    const oldTotal = Number(o.total || 0);
    o.items = o.items.map((it: any) => ({ ...it, unavailable: unavailableMedicineIds.includes(it.medicine_id) } as any));
    o.subtotal = o.items.filter((it: any) => !it.unavailable).reduce((s: number, it: any) => s + it.price * it.qty, 0);
    o.total = o.subtotal + (o.delivery_fee || 0);
    await o.save();
    const result = await this.transition(orderId, OrderState.PARTIALLY_FULFILLED, by);

    // E1 S18: paid order shrank → refund the difference (idempotent per total)
    const diff = round2(oldTotal - Number(o.total || 0));
    if (diff > 0 && o.payment_status === 'paid') {
      try {
        await this.refundExec.execute({
          refund_id: `partial_${orderId}_${String(o.total).replace('.', '_')}`,
          booking_kind: 'pharmacy', booking_id: orderId, patient_id: o.patient_id,
          amount: diff, reason: 'partial fulfillment — unavailable items refunded', actor_id: by.id,
        });
      } catch (e: any) {
        // Never block the operational transition; flag for admin follow-up
        await emitDurable(this.durable, this.events, 'refund.execution_failed', { order_id: orderId, amount: diff, error: e?.message }, `refund.execution_failed:${orderId}:${diff}`);
      }
    }
    return result;
  }
  /**
   * E1 S3/S6 — cancellation with a real financial workflow:
   *  1. Stage-based policy decides fees + stock restoration (who bears the cost).
   *  2. Paid orders are REALLY refunded via the gateway (previously the check
   *     `state === 'PAID'` could never be true — paid cancels NEVER refunded).
   *  3. Wallet-paid portions go back to the wallet; loyalty points are
   *     re-credited; coupon usage is released. All idempotent.
   */
  async cancel(orderId: string, by: any, reason: string) {
    const order = await this.orderModel.findOne({ id: orderId });
    if (!order) throw new NotFoundException();
    await this.assertNotCanonicalPharmacyOrder(order);
    this.assertOrderAccess(order, by);

    const policy = await this.cancelPolicy.forOrder(order.state as string, by.role, order.delivery_fee || 0);
    if (!policy.allowed) {
      throw new BadRequestException(`Cannot cancel order at this stage (${policy.block_reason || 'not_allowed'})`);
    }

    const wasPaid = order.payment_status === 'paid'
      || !!(await this.conn.collection('moyasar_payments').findOne({ booking_id: orderId, status: 'paid' } as any));

    if (wasPaid) {
      // Card portion (via gateway) — wallet portion is refunded separately below
      const cardPaid: any = await this.conn.collection('moyasar_payments').findOne({ booking_id: orderId, status: 'paid' } as any);
      const cardAmount = cardPaid ? Number(cardPaid.amount || 0) - Number(cardPaid.refunded_amount || 0) : 0;
      const refundViaGateway = round2(Math.max(0, cardAmount - policy.fee_sar));
      if (refundViaGateway > 0) {
        await this.refundExec.execute({
          refund_id: `cancel_${orderId}`,
          booking_kind: 'pharmacy',
          booking_id: orderId,
          patient_id: order.patient_id,
          amount: refundViaGateway,
          reason: reason || `cancellation by ${by.role}`,
          actor_id: by.id,
        });
      }
      // Wallet portion → back to the wallet (idempotent via referenceId)
      let walletApplied = Number((order as any).wallet_applied || 0);
      if (walletApplied <= 0) {
        // Legacy fallback: orders created before wallet_applied was persisted (strict schema
        // dropped it) — recover the debited amount from the wallet ledger itself.
        const debits = await this.conn.collection('wallet_transactions')
          .find({ referenceType: 'booking', referenceId: orderId, type: 'debit' } as any).toArray();
        walletApplied = round2(debits.reduce((s: number, t: any) => s + Number(t.amount || 0), 0));
      }
      if (walletApplied > 0) {
        // through the wallet ledger, once per cancelled order (idempotency key), never by changing the balance in place
        await postWalletEntry(this.conn, {
          ownerId: order.patient_id, ownerType: 'patient', amount: walletApplied, type: 'credit',
          referenceType: 'refund', referenceId: `cancel_${orderId}`,
          description: `استرداد محفظة لإلغاء الطلب #${orderId.slice(0, 8)}`,
        });
      }
      const upd: any = { refund_status: 'REFUNDED', payment_status: 'refunded', refunded_at: new Date() };
      if (policy.fee_sar > 0) {
        upd.cancellation_fee = policy.fee_sar;
        upd.cancellation_fee_reason = policy.fee_reason;
      }
      await this.orderModel.updateOne({ id: orderId }, { $set: upd } as any);
    }

    // Loyalty points re-credit + coupon release (idempotent)
    try { await this.loyaltyRedeem.refundRedemption(order.patient_id, orderId); } catch { /* never block cancel */ }
    try { await this.coupons.release(orderId); } catch { /* never block cancel */ }

    // Stock restoration when the pharmacy had already accepted (deducted stock)
    if (policy.restore_stock && order.pharmacy_id) {
      try {
        await this.dispatchSvc.restoreStock(order.pharmacy_id, order.items.map((it: any) => ({ medicine_id: it.medicine_id, qty: it.qty })));
      } catch { /* stock restore must never block the cancellation itself */ }
    }

    return this.transition(orderId, OrderState.CANCELLED, by, reason);
  }

  // REAL PDF GENERATION LOGIC
  async generatePdf(orderId: string, user?: any): Promise<Buffer> {
    const order = await this.orderModel.findOne({ id: orderId });
    if (!order) throw new NotFoundException();
    this.assertOrderAccess(order, user);

    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const buffers: any[] = [];
      doc.on('data', buffers.push.bind(buffers));
      doc.on('error', reject);
      doc.on('end', () => {
        resolve(Buffer.concat(buffers));
      });

      // Header
      doc.fontSize(24).fillColor('#004D40').text('Nabd Plus - Medical Report', { align: 'center' });
      doc.moveDown();
      
      // Patient & Order Info
      doc.fontSize(12).fillColor('#333333');
      doc.text(`Order ID: ${order.id}`);
      doc.text(`Date: ${new Date().toLocaleDateString()}`);
      doc.moveDown(2);

      if (!order.results || order.results.length === 0) {
        doc.fontSize(14).fillColor('#666666').text('No results available yet.', { align: 'center' });
      } else {
        // Table Header
        const tableTop = doc.y;
        doc.font('Helvetica-Bold');
        doc.text('Test Name', 50, tableTop);
        doc.text('Result', 250, tableTop);
        doc.text('Reference', 350, tableTop);
        doc.text('Status', 450, tableTop);
        doc.moveTo(50, tableTop + 15).lineTo(500, tableTop + 15).stroke();
        
        let y = tableTop + 25;
        doc.font('Helvetica');

        // Render each structured result
        order.results.forEach((res: any) => {
          const isAbnormal = res.isAbnormal === true;
          
          doc.fillColor('#333333').text(res.name || 'Unknown', 50, y);
          doc.fillColor(isAbnormal ? '#D32F2F' : '#333333').text(String(res.result || '-'), 250, y);
          doc.fillColor('#666666').text(res.reference || '-', 350, y);
          doc.fillColor(isAbnormal ? '#D32F2F' : '#4CAF50').text(isAbnormal ? 'Abnormal' : 'Normal', 450, y);
          
          y += 20;
          doc.moveTo(50, y - 5).lineTo(500, y - 5).strokeColor('#EEEEEE').stroke();
        });
      }

      // Footer
      doc.fontSize(10).fillColor('#999999').text('Generated securely by Nabd+.', 50, 750, { align: 'center' });
        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }


  // ============ DELIVERY ============
  async assignDelivery(orderId: string, driver_id: string, by: any) {
    const o = await this.orderModel.findOne({ id: orderId });
    if (!o) throw new NotFoundException();
    await this.assertNotCanonicalPharmacyOrder(o);
    let del = await this.delModel.findOne({ order_id: orderId });
    if (!del) del = await this.delModel.create({ order_id: orderId, pharmacy_id: o.pharmacy_id });
    del.driver_id = driver_id; del.state = DeliveryState.ASSIGNED;
    await del.save();
    o.delivery_id = del.id; await o.save();
    this.events.emit(EVENTS.DELIVERY_ASSIGNED, { order_id: orderId, driver_id });
    return this.transition(orderId, OrderState.ASSIGNED_TO_DELIVERY, by);
  }

  async updateDelivery(orderId: string, state: DeliveryState, location?: any, user?: any) {
    const order = await this.orderModel.findOne({ id: orderId });
    if (!order) throw new NotFoundException();
    await this.assertNotCanonicalPharmacyOrder(order);
    // B5-M7: the route is DELIVERY/ADMIN-gated, but the assigned driver was never checked —
    // any driver could re-state and re-locate another driver's delivery (the controller did
    // not even receive the user). Only the delivery's own driver, or an admin, may update it.
    const role = String(user?.role || '').toLowerCase();
    if (role !== 'admin' && role !== 'super_admin') {
      const assigned = await this.delModel.findOne({ order_id: orderId });
      if (!user || !assigned || assigned.driver_id !== user.id) throw new ForbiddenException('delivery_not_assigned');
    }
    const del = await this.delModel.findOneAndUpdate(
      { order_id: orderId },
      { $set: { state, ...(location ? { current_location: location } : {}) } },
      { new: true },
    );
    this.events.emit(EVENTS.DELIVERY_UPDATED, { order_id: orderId, state });
    return del;
  }

  // Reorder — keep items, re-dispatch via geo
  async reorder(orderId: string, patient: any) {
    const o = await this.orderModel.findOne({ id: orderId, patient_id: patient.id });
    if (!o) throw new NotFoundException();
    await this.assertNotCanonicalPharmacyOrder(o);
    return this.create(patient, {
      items: o.items.map((it: any) => ({ medicine_id: it.medicine_id, qty: it.qty })),
      delivery_address: o.delivery_address,
      delivery_mode: o.delivery_mode,
      payment_method: o.payment_method,
    });
  }

  /**
   * Partial Reorder — re-dispatch using a CUSTOM modified list of items
   * (patient may add/remove/change quantities before re-ordering).
   * Optionally overrides delivery_address. Falls back to original address.
   */
  async reorderPartial(orderId: string, patient: any, body: { items: any[]; delivery_address?: any; notes?: string }) {
    const o = await this.orderModel.findOne({ id: orderId, patient_id: patient.id });
    if (!o) throw new NotFoundException();
    await this.assertNotCanonicalPharmacyOrder(o);
    if (!Array.isArray(body.items) || body.items.length === 0) throw new BadRequestException('items_required');
    return this.create(patient, {
      items: body.items.map((it: any) => ({
        medicine_id: it.medicine_id,
        qty: Math.max(1, parseInt(it.qty, 10) || 1),
        name_ar: it.name_ar,
        name_en: it.name_en,
        price: it.price,
      })),
      delivery_address: body.delivery_address || o.delivery_address,
      delivery_mode: o.delivery_mode,
      payment_method: o.payment_method,
      notes: body.notes,
    });
  }

  // ============ Basket Review (patient side) ============
  async patientApproveBasket(patient: any, id: string) {
    const o = await this.orderModel.findOne({ id, patient_id: patient.id });
    if (!o) throw new NotFoundException('order_not_found');
    await this.assertNotCanonicalPharmacyOrder(o);
    if ((o as any).basket_review_status !== 'submitted_for_patient_approval') throw new ForbiddenException('not_submitted');
    (o as any).basket_review_status = 'patient_approved';
    (o as any).basket_decided_at = new Date();
    await o.save();
    this.events.emit('order.basket.approved', { order_id: id, by: patient.id });
    return o.toObject();
  }

  async patientRejectBasket(patient: any, id: string, reason?: string) {
    const o = await this.orderModel.findOne({ id, patient_id: patient.id });
    if (!o) throw new NotFoundException('order_not_found');
    await this.assertNotCanonicalPharmacyOrder(o);
    if ((o as any).basket_review_status !== 'submitted_for_patient_approval') throw new ForbiddenException('not_submitted');
    (o as any).basket_review_status = 'patient_rejected';
    (o as any).basket_decided_at = new Date();
    o.state = OrderState.CANCELLED;
    (o as any).cancel_reason = reason || 'patient_rejected_basket';
    (o as any).cancelled_at = new Date();
    await o.save();
    this.events.emit('order.basket.rejected', { order_id: id, by: patient.id, reason });
    return o.toObject();
  }

  // ============ PHARMACY GEO-BIDDING ============
  async placeBid(_user: any, _body: { prescription_request_id: string; items: any[]; total_price: number; expires_in_mins?: number }): Promise<never> {
    throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
    /*
    if (!['admin', 'pharmacy'].includes(user.role)) throw new ForbiddenException();

    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + (body.expires_in_mins || 60));

    const bid = await this.bidModel.create({
      id: require('uuid').v4(),
      prescription_request_id: body.prescription_request_id,
      pharmacy_id: user.id,
      items: body.items,
      total_price: body.total_price,
      expires_at: expiresAt,
      status: 'pending',
    });

    this.events.emit('pharmacy.bid_placed', { bid_id: bid.id, pharmacy_id: user.id, request_id: body.prescription_request_id });
    return bid;
    */
  }

  async acceptBid(_user: any, _bidId: string): Promise<never> {
    throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
    /*
    const bid = await this.bidModel.findOne({ id: bidId });
    if (!bid) throw new NotFoundException('bid_not_found');
    if (bid.status !== 'pending') throw new BadRequestException('bid_is_not_pending');

    // Update this bid to accepted
    await this.bidModel.updateOne({ id: bidId }, { $set: { status: 'accepted' } });

    // Reject other bids for the same request
    await this.bidModel.updateMany(
      { prescription_request_id: bid.prescription_request_id, id: { $ne: bidId } },
      { $set: { status: 'rejected' } }
    );

    // Update the corresponding order/booking in the system
    const order = await this.orderModel.findOne({ id: bid.prescription_request_id });
    if (order) {
      order.pharmacy_id = bid.pharmacy_id;
      order.state = OrderState.ACCEPTED;
      order.state_history.push({ from: order.state, to: OrderState.ACCEPTED, by_user_id: user.id, by_role: user.role, at: new Date(), reason: 'bid_accepted' });
      
      // Update order items & pricing from accepted bid
      const orderItems: any[] = [];
      let subtotal = 0;
      for (const it of bid.items) {
        if (it.available) {
          orderItems.push({
            medicine_id: it.medicine_id || 'manual',
            name_ar: it.alternative_name || it.name_ar,
            qty: 1,
            price: it.price,
            is_substitute: !!it.alternative_name,
            substituted_from: it.alternative_name ? it.name_ar : undefined,
          });
          subtotal += it.price;
        }
      }
      order.items = orderItems;
      order.subtotal = subtotal;
      order.total = subtotal + order.delivery_fee;
      await order.save();
    }

    this.events.emit('pharmacy.bid_accepted', { bid_id: bidId, order_id: bid.prescription_request_id });
    return { ok: true };
    */
  }

  async listBids(_user: any, _prescriptionRequestId: string): Promise<never> {
    throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
  }

  async listPharmacyBids(_user: any): Promise<never> {
    throw new ServiceUnavailableException('canonical_pharmacy_flow_required');
  }

  async getTracking(id: string, user: any) {
    // Try regular orders first (repository returns a Mongoose query).
    const qOrder = this.orderModel.findOne({ id });
    let order: any = typeof (qOrder as any)?.lean === 'function' ? await (qOrder as any).lean() : await qOrder;
    // Fallback to pharmacy_orders (native collection: no lean, different owner fields).
    if (!order) {
      order = await this.conn.collection('pharmacy_orders').findOne({ id });
    }
    if (!order) throw new NotFoundException();
    const ownerId = user?.id;
    const isOwner =
      order.patient_id === ownerId ||
      order.patient_account_id === ownerId ||
      order.pharmacy_id === ownerId;
    if (!isOwner && !['admin', 'super_admin'].includes(user?.role)) {
      throw new ForbiddenException();
    }

    let delivery = null;
    if (order.delivery_id) {
      const qDel = this.delModel.findOne({ id: order.delivery_id });
      const del = typeof (qDel as any)?.lean === 'function' ? await (qDel as any).lean() : await qDel;
      if (del) {
        delivery = {
          state: del.state,
          eta_minutes: del.eta_minutes,
          driver_id: del.driver_id,
          location: del.current_location,
        };
      }
    }

    // Pharmacy orders shape their own fields (status, embedded delivery); map them
    // onto the tracking view instead of returning nulls.
    if (!delivery && order.delivery && typeof order.delivery === 'object') {
      const d = order.delivery;
      delivery = {
        state: order.status,
        eta_minutes: null,
        driver_id: null,
        courier_name: d.courier_name ?? null,
        courier_phone: d.courier_phone ?? null,
        courier_vehicle: d.courier_vehicle ?? null,
        courier_eta: d.courier_eta ?? null,
        dispatched_at: d.dispatched_at ?? null,
        delivered_at: d.delivered_at ?? null,
      };
    }

    const pharmacy = order.pharmacy_id
      ? await this.conn.collection('provider_profiles').findOne({ id: order.pharmacy_id }, { projection: { name_ar: 1, name_en: 1 } })
      : null;
    return {
      order_id: order.id,
      state: order.state ?? order.status ?? null,
      updated_at: order.updatedAt,
      delivery_mode: order.delivery_mode || order.fulfillment || 'DELIVERY',
      total: order.total ?? order.totals?.total ?? null,
      pharmacy_name: pharmacy?.name_ar || pharmacy?.name_en || null,
      delivery,
    };
  }

  // ============ INSURANCE APPROVAL (PROVIDER) ============
  async updateInsuranceApproval(id: string, payload: { status?: string; totalCopay?: number; items?: any[] }, user: any) {
    const order = await this.orderModel.findOne({ id });
        if (!order) throw new NotFoundException('Order not found');
    await this.assertNotCanonicalPharmacyOrder(order);
    const { status, totalCopay, items } = payload;
    
    if (status) {
      order.insurance_status = status;
      if (['PENDING_INSURANCE', 'APPROVED', 'PARTIAL_APPROVAL', 'REJECTED'].includes(status)) {
        await this.transition(id, status as OrderState, user);
      }
    }
    
    if (totalCopay !== undefined) {
      order.insurance_copay = totalCopay;
    }

    if (items && Array.isArray(items)) {
      for (const itemPayload of items) {
        const item = order.items.find((i: any) => i.medicine_id === itemPayload.medicine_id);
        if (item) {
          if (itemPayload.isCovered !== undefined) (item as any).isCovered = itemPayload.isCovered;
          if (itemPayload.rejectReason !== undefined) (item as any).rejectReason = itemPayload.rejectReason;
          if (itemPayload.cashPrice !== undefined) (item as any).cashPrice = itemPayload.cashPrice;
        }
      }
      order.markModified('items');
    }
    
    await order.save();
    return order.toObject();
  }

  // ============ PATIENT CASH OPT-IN ============
  async optInCash(id: string, itemId: string, payload: { optInCash?: boolean }, user: any) {
    const order = await this.orderModel.findOne({ id, patient_id: user.id });
    if (!order) throw new NotFoundException('Order not found');
    await this.assertNotCanonicalPharmacyOrder(order);

    const item = order.items.find((i: any) => i.medicine_id === itemId);
    if (!item) throw new NotFoundException('Item not found');

    (item as any).optInCash = payload.optInCash ?? true;
    order.markModified('items');
    
    await order.save();
    return order.toObject();
  }
}
