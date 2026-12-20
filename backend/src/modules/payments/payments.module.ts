import { Module, Injectable, Controller, Post, Get, Body, Param, Logger, BadRequestException, BadGatewayException, ForbiddenException, NotFoundException, ServiceUnavailableException, UseGuards, UseInterceptors, Req, HttpCode, Headers, Optional } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { toHalalas } from '../../common/money';
import { fromMinor, toMinor } from '../../common/money-minor';
import { currencyExponent } from '../../common/currency';
import { Transaction, TransactionSchema } from '../../schemas/transaction.schema';
import { DiagnosticsIntentDto, IntentMethodDto, RefundPaymentDto } from './payments.dto';
import { OrderSchema } from '../../schemas/order.schema';
import { LabBookingSchema } from '../../schemas/lab.schema';
import { DiagnosticOrder, DiagnosticOrderSchema } from '../../schemas/diagnostic-order.schema';
import { RadiologyBookingSchema } from '../../schemas/radiology.schema';
import { HomeCareBookingSchema } from '../../schemas/home-care.schema';
import { Appointment, AppointmentSchema } from '../../schemas/appointment.schema';
import { InsuranceServiceRequestSchema } from '../insurance-engine/insurance-engine.module';
import { JwtAuthGuard, CurrentUser, Public, SelfService, Roles } from '../../common/auth.guard';
import { WorkflowEngineModule, WorkflowEngineService } from '../workflow-engine/workflow-engine.module';
import { RealtimeService } from '../realtime/realtime.service';
import { RealtimeModule } from '../realtime/realtime.module';
import { FraudService } from '../finance-engine/finance-engine.module';
import { IdempotencyInterceptor } from '../../common/idempotency.interceptor';
import { paymentReturnBase } from '../../common/payment-return-url';
import { CircuitBreakerService } from '../../common/circuit-breaker.service';
import { externalFetch, externalUnavailable, runExternalCall, timedFetch } from '../../common/external-call';
import * as crypto from 'crypto';
import { backgroundProviders } from '../../common/process-role';
import { Request } from 'express';
import { UserRole } from '../../common/enums';
import { moyasarBase } from '../../common/moyasar-base';
import { isMoyasarWebhookAuthenticated } from '../../common/moyasar-webhook-auth';
import {
  CreateIntentRequest,
  PaymentGateway,
  PaymentProvider,
  VerifyResult,
  isProviderConfigured,
  selectGateway,
} from './payment-gateway';

import { Permission, RequirePermissions } from '../../common/permissions';
import { StepUp } from '../../common/step-up.guard';
import { DurableEventsService, emitDurable } from '../durable-events/durable-events.service';
import { paymentCompletedKey } from '../durable-events/payment-events.reconciler';
import { ScheduledOnce } from '../../common/scheduled-once';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';
import { currentMarketContext } from '../markets/market-context';
import { bookingMarketFields } from '../markets/payment-event-market';
import { currentPaymentGateway, gatewayByProviderId, paymentsConfigFor } from './payment-gateway-registry';
/**
 * Fallback for a failed or short-circuited payment-gateway operation.
 *
 * opossum runs the fallback after ANY failed attempt, not only on an open
 * circuit, so an already-typed reason is re-thrown as-is: the user-facing error
 * then says what actually happened. Anything else becomes the generic
 * "payment temporarily unavailable".
 */
function gatewayUnavailable() {
  return (...args: unknown[]) => {
    const err = args[args.length - 1];
    if (err instanceof ServiceUnavailableException || err instanceof BadGatewayException) throw err;
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (/timed out after/i.test(msg)) throw new ServiceUnavailableException('payment_gateway_timeout');
    throw new BadGatewayException('payment_gateway_unavailable');
  };
}

/**
 * F60 (plan item): one PaymentGateway contract, adapter chosen by
 * PAYMENT_PROVIDER. The adapter classes below are the real HTTP
 * implementations; payment-gateway.ts owns the contract and the selection.
 *
 * 15.7: every call goes through `runExternalCall`, which attaches a hard
 * abort (a breaker cannot cancel a socket) and a shared named breaker. The
 * work functions are args-driven on purpose — a breaker cached by name must
 * never execute the first caller's closure.
 */
export class StripeAdapter implements PaymentGateway {
  readonly name = 'stripe' as const;
  private base = 'https://api.stripe.com/v1';
  constructor(@Optional() private readonly breakers?: CircuitBreakerService) {}
  private headers() { return { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }; }
  async createIntent(o: CreateIntentRequest) {
    const run = async (body: URLSearchParams) => {
      const r = await externalFetch(`${this.base}/payment_intents`, { method: 'POST', headers: this.headers(), body });
      const j: any = await r.json();
      if (!r.ok) throw new BadGatewayException(j.error?.message || 'stripe_intent_failed');
      return { intent_id: j.id, client_secret: j.client_secret };
    };
    const body = new URLSearchParams({ amount: String(toMinor(o.amount, (o.currency || DEFAULT_CURRENCY).toUpperCase())), currency: (o.currency || 'sar').toLowerCase(), description: o.description || 'Nabd booking', 'automatic_payment_methods[enabled]': 'true' });
    return runExternalCall(this.breakers, `payment:${this.name}:create_intent`, run, [body], gatewayUnavailable());
  }
  async verify(id: string) {
    const run = async (intentId: string) => {
      const r = await externalFetch(`${this.base}/payment_intents/${intentId}`, { headers: this.headers() });
      const j: any = await r.json();
      const map: any = { succeeded: 'paid', requires_payment_method: 'failed', canceled: 'cancelled', processing: 'pending' };
      return { status: (map[j.status] || 'pending') as VerifyResult['status'], charge_id: j.latest_charge, raw: j };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:verify`, run, [id], gatewayUnavailable());
  }
  async refund(chargeId: string, amount?: number, currency?: string) {
    const run = async (charge: string, amt?: number, cur?: string) => {
      const body = new URLSearchParams({ charge, ...(amt ? { amount: String(toMinor(amt, (cur || DEFAULT_CURRENCY).toUpperCase())) } : {}) });
      const r = await externalFetch(`${this.base}/refunds`, { method: 'POST', headers: this.headers(), body });
      const j: any = await r.json();
      return { refunded: r.ok, raw: j };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:refund`, run, [chargeId, amount, currency], gatewayUnavailable());
  }
}

export class TapAdapter implements PaymentGateway {
  readonly name = 'tap' as const;
  private base = 'https://api.tap.company/v2';
  constructor(@Optional() private readonly breakers?: CircuitBreakerService) {}
  private headers() { return { Authorization: `Bearer ${process.env.TAP_API_KEY}`, 'Content-Type': 'application/json' }; }
  async createIntent(o: CreateIntentRequest) {
    const run = async (req: CreateIntentRequest) => {
      const body = JSON.stringify({ amount: fromMinor(toMinor(req.amount, (req.currency || DEFAULT_CURRENCY).toUpperCase()), (req.currency || DEFAULT_CURRENCY).toUpperCase()), currency: req.currency || DEFAULT_CURRENCY, description: req.description, source: { id: 'src_all' }, redirect: { url: process.env.PUBLIC_APP_URL || 'https://example.com/payment/return' } });
      const r = await externalFetch(`${this.base}/charges`, { method: 'POST', headers: this.headers(), body });
      const j: any = await r.json();
      if (!r.ok) throw new BadGatewayException(j.errors?.[0]?.description || 'tap_intent_failed');
      return { intent_id: j.id, checkout_url: j.transaction?.url };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:create_intent`, run, [o], gatewayUnavailable());
  }
  async verify(id: string) {
    const run = async (chargeId: string) => {
      const r = await externalFetch(`${this.base}/charges/${chargeId}`, { headers: this.headers() });
      const j: any = await r.json();
      const map: any = { CAPTURED: 'paid', INITIATED: 'pending', FAILED: 'failed', CANCELLED: 'cancelled' };
      return { status: (map[j.status] || 'pending') as VerifyResult['status'], charge_id: j.id, raw: j };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:verify`, run, [id], gatewayUnavailable());
  }
  async refund(id: string, amount?: number, currency?: string) {
    const run = async (chargeId: string, amt?: number, cur?: string) => {
      const c = (cur || DEFAULT_CURRENCY).toUpperCase();
      const r = await externalFetch(`${this.base}/refunds`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ charge_id: chargeId, amount: amt === undefined ? amt : fromMinor(toMinor(amt, c), c) }) });
      const j: any = await r.json();
      return { refunded: r.ok, raw: j };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:refund`, run, [id, amount, currency], gatewayUnavailable());
  }
}

export class MoyasarAdapter implements PaymentGateway {
  readonly name = 'moyasar' as const;
  private get base() { return moyasarBase(); }
  constructor(@Optional() private readonly breakers?: CircuitBreakerService) {}
  private headers() {
    const b = Buffer.from(`${process.env.MOYASAR_API_KEY}:`).toString('base64');
    return { Authorization: `Basic ${b}`, 'Content-Type': 'application/json' };
  }
  async createIntent(o: CreateIntentRequest) {
    const returned = paymentReturnBase();
    if ('error' in returned) throw new ServiceUnavailableException(returned.error); // production without an https return address: say so, never call Moyasar with a bad one
    // Moyasar's Payments API needs a card `source` collected client-side with the publishable key, so a server-created
    // hosted checkout is an Invoice (POST /invoices -> `url`). The payer pays on that page; Moyasar redirects to callback_url.
    const run = async (req: CreateIntentRequest) => {
      const base = returned.base;
      // #550: the return address names our transaction (`?ref=`); the provider appends its own id and status after it.
      const callback = req.return_ref ? `${base}${base.includes('?') ? '&' : '?'}ref=${encodeURIComponent(req.return_ref)}` : base;
      const body = JSON.stringify({ amount: toMinor(req.amount, (req.currency || DEFAULT_CURRENCY).toUpperCase()), currency: req.currency || DEFAULT_CURRENCY, description: req.description, callback_url: callback, success_url: callback, back_url: callback });
      const r = await externalFetch(`${this.base}/invoices`, { method: 'POST', headers: this.headers(), body });
      const j: any = await r.json();
      if (!r.ok) throw new BadGatewayException(j.message || 'moyasar_intent_failed');
      return { intent_id: j.id, checkout_url: j.url };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:create_intent`, run, [o], gatewayUnavailable());
  }
  /**
   * `id` is the invoice id. The invoice is paid when one of its payments is; the settled payment (not the invoice)
   * is what is refunded later, and its own amount/currency are what the server compares with the amount it asked for.
   */
  async verify(id: string) {
    const run = async (invoiceId: string) => {
      const r = await externalFetch(`${this.base}/invoices/${invoiceId}`, { headers: this.headers() });
      const j: any = await r.json();
      const payments: any[] = Array.isArray(j.payments) ? j.payments : [];
      const paid = payments.find((p) => p?.status === 'paid' || p?.status === 'captured');
      if (paid) return { status: 'paid' as VerifyResult['status'], charge_id: paid.id as string, raw: paid };
      const map: Record<string, VerifyResult['status']> = { failed: 'failed', expired: 'failed', canceled: 'cancelled', cancelled: 'cancelled' };
      // A declined card leaves the invoice open for another try, so its own status can still say "initiated": the last attempt
      // decides. The patient is told it failed (and can retry) instead of waiting on a payment that will never settle; a later
      // paid attempt on the same invoice still settles it (verify reads the paid payment first).
      const last = payments[payments.length - 1];
      // An expired checkout session is a failure with its own stable reason (the patient is told "the session expired, no money was taken", not "payment failed").
      if (j.status === 'expired' && !paid) return { status: 'failed' as VerifyResult['status'], raw: { ...j, last_payment_error: { message: 'payment_session_expired' } } };
      if (!map[j.status] && last?.status === 'failed') return { status: 'failed' as VerifyResult['status'], raw: { ...j, last_payment_error: { message: String(last?.source?.message || 'card_declined') } } };
      return { status: (map[j.status] || 'pending') as VerifyResult['status'], raw: j };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:verify`, run, [id], gatewayUnavailable());
  }
  async refund(id: string, amount?: number, currency?: string) {
    // Moyasar's documented route is singular: POST /payments/:id/refund.
    const run = async (paymentId: string, amt?: number, cur?: string) => {
      const body = JSON.stringify(amt ? { amount: toMinor(amt, (cur || DEFAULT_CURRENCY).toUpperCase()) } : {});
      const r = await externalFetch(`${this.base}/payments/${paymentId}/refund`, { method: 'POST', headers: this.headers(), body });
      const j: any = await r.json();
      return { refunded: r.ok, raw: j };
    };
    return runExternalCall(this.breakers, `payment:${this.name}:refund`, run, [id, amount, currency], gatewayUnavailable());
  }
}

const GATEWAY_FACTORIES: Partial<Record<PaymentProvider, (breakers?: CircuitBreakerService) => PaymentGateway>> = {
  stripe: (breakers) => new StripeAdapter(breakers),
  tap: (breakers) => new TapAdapter(breakers),
  moyasar: (breakers) => new MoyasarAdapter(breakers),
};

function selectAdapter(): PaymentGateway {
  return selectGateway(GATEWAY_FACTORIES);
}

const KIND_TO_MODEL: any = { pharmacy: 'Order', lab: 'LabBooking', radiology: 'RadiologyBooking', nursing: 'HomeCareBooking', consultation: Appointment.name, diagnostics: 'DiagnosticOrder' };
function normalizeKind(k: string) {
  const m: any = { orders: 'pharmacy', pharmacy: 'pharmacy', lab: 'lab', labs: 'lab', radiology: 'radiology', rads: 'radiology', nursing: 'nursing', 'home-care': 'nursing', homecare: 'nursing', consultation: 'consultation', appt: 'consultation', insurance: 'insurance', 'insurance-copay': 'insurance', copay: 'insurance', diagnostics: 'diagnostics', diagnostic: 'diagnostics' };
  return m[k];
}

@Injectable()
export class PaymentsService {
  private logger = new Logger('PaymentsService');
  private adapter: PaymentGateway;
  constructor(
    @InjectModel('Transaction') private txns: Model<any>,
    @InjectModel('Order') private orders: Model<any>,
    @InjectModel('LabBooking') private labs: Model<any>,
    @InjectModel('RadiologyBooking') private rads: Model<any>,
    @InjectModel('HomeCareBooking') private home: Model<any>,
    @InjectModel(Appointment.name) private appts: Model<any>,
    @InjectModel('InsuranceServiceRequest') private insReqs: Model<any>,
    @InjectModel('DiagnosticOrder') private diagOrders: Model<any>,
    private engine: WorkflowEngineService,
    private events: EventEmitter2,
    private realtime: RealtimeService,
    private readonly fraud: FraudService,
    @Optional() private readonly durable?: DurableEventsService,
  ) {
    this.adapter = selectAdapter();
    if (this.adapter.name === 'disabled') {
      this.logger.warn('No payment gateway configured (no STRIPE_SECRET_KEY / TAP_API_KEY / MOYASAR_API_KEY) — payment endpoints will return 503 payment_gateway_not_configured');
    } else {
      this.logger.log(`Payment adapter: ${this.adapter.name} (PAYMENT_PROVIDER=${process.env.PAYMENT_PROVIDER || 'auto'})`);
    }
  }

  /**
   * Step 8 PR 1: the gateway for the request's market (registry in payment-gateway-registry.ts).
   * Outside a market context — and for SA, whose registry entry is the boot adapter's behaviour
   * expressed as data — this is the boot-time deployment adapter, so existing paths are unchanged.
   * A non-SA market with no payments config throws market_payments_config_missing (fail-closed:
   * never charge another market through the Saudi gateway).
   */
  private resolveGateway(): PaymentGateway {
    return currentPaymentGateway(GATEWAY_FACTORIES) ?? this.adapter;
  }

  /**
   * Step 8 PR 2: the gateway a transaction was created through, recorded on the row as
   * `gateway` by createPaymentIntent. Verify and refund run on THAT gateway, not on
   * whatever the deployment or the request's market selects today — a payment taken
   * through one market's gateway must settle and refund through the same one.
   * Golden SA rule: when the recorded gateway is the boot adapter's own name, the boot
   * adapter instance itself is returned (identical behaviour, identical breaker), and
   * legacy rows with no recorded gateway — or a name with no adapter — keep the boot
   * adapter exactly as before this PR.
   */
  private adapterForTxn(t: any): PaymentGateway {
    const recorded = typeof t?.gateway === 'string' ? t.gateway : '';
    if (!recorded || recorded === this.adapter.name) return this.adapter;
    return gatewayByProviderId(recorded, GATEWAY_FACTORIES) ?? this.adapter;
  }

  /**
   * The payment methods a capabilities response advertises. With a market context they are the
   * market's own list from its config (empty while no gateway of that market is configured);
   * without one, the exact legacy list. The market list for SA is the legacy list (seed-pinned).
   */
  private advertisedMethods(): { id: string; kind: string }[] {
    const ctx = currentMarketContext();
    if (!ctx) {
      const configured = !!(process.env.MOYASAR_API_KEY || process.env.STRIPE_SECRET_KEY || process.env.TAP_API_KEY);
      return configured
        ? [{ id: 'card', kind: 'online' }, { id: 'apple-pay', kind: 'online' }, { id: 'google-pay', kind: 'online' }]
        : [];
    }
    const gateway = this.resolveGateway();
    if (gateway.name === 'disabled') return [];
    return paymentsConfigFor(ctx.market_id, ctx.config).methods.map((m) => ({ id: m.id, kind: m.kind }));
  }

  private modelFor(k: string): Model<any> {
    const kind = normalizeKind(k);
    if (!kind) throw new BadRequestException('invalid_booking_kind');
    if (kind === 'insurance') return this.insReqs;
    if (kind === 'diagnostics') return this.diagOrders;
    return kind === 'pharmacy' ? this.orders : kind === 'lab' ? this.labs : kind === 'radiology' ? this.rads : kind === 'nursing' ? this.home : this.appts;
  }

  /**
   * EG-10: the `payment.completed` payload, stamped with the BOOKING's market
   * (+ currency) read from the booking row — never the request/IP/header or
   * this transaction's stamp. No booking market stamp = no fields added, the
   * legacy payload byte-identical. A failed read also adds nothing: billing
   * re-derives from the booking before issuing, so a missed stamp here can
   * never produce a Saudi document for a non-SA booking.
   */
  private async paymentCompletedPayload(t: any): Promise<Record<string, any>> {
    let booking: any = null;
    try {
      booking = await this.modelFor(t.booking_kind).findOne({ id: { $eq: t.booking_id } }, { market_id: 1, currency: 1 }).lean();
    } catch { booking = null; }
    return {
      kind: t.booking_kind,
      id: t.booking_id,
      booking_kind: t.booking_kind,
      booking_id: t.booking_id,
      patient_id: t.patient_id,
      amount: t.amount,
      transaction_id: t.id,
      ...bookingMarketFields(booking, t.currency),
    };
  }


  private assertBookingOwnerOrAdmin(user: any, booking: any) {
    // issue 684: a family member who booked on the patient's behalf (booked_by_user_id) pays for it too
    if (!user?.id || (booking.patient_id !== user.id && booking.booked_by_user_id !== user.id && user.role !== 'admin')) {
      throw new BadRequestException('not_authorized');
    }
  }

  private assertTransactionVerifier(user: any, transaction: any) {
    if (!user?.id || (transaction.patient_id !== user.id && transaction.payer_id !== user.id && !['admin', 'system'].includes(user.role))) {
      // S-7: another patient's payment is none of this caller's business — 403,
      // never a 400 that tells them the record exists and is merely off-limits.
      throw new ForbiddenException('not_authorized');
    }
  }

  /**
   * S-5: a gateway "paid" settles only when the gateway's own record carries
   * the amount AND currency the server asked for. A "paid" for less is not a
   * payment — it is recorded as failed so it can never confirm the booking.
   */
  private gatewayAmountMatches(t: any, raw: any): boolean {
    // R11 P2: the integer shadow when the transaction has one, else the double converted exactly (never `round(x * 100)`).
    // The shadow is a x100 count, so it is the minor-unit count only for a 2-exponent currency (SAR/EGP); for a
    // 0/3-exponent currency the expected minor units are derived from the amount by that currency's exponent.
    const expectedCurrency = String(t.currency || DEFAULT_CURRENCY).toUpperCase();
    let exponent: number;
    try { exponent = currencyExponent(expectedCurrency); } catch { return false; }   // unknown currency never settles
    const amountMajor = Number(t.amount || 0);
    let expectedMinor: number;
    try {
      expectedMinor = exponent === 2 && Number.isSafeInteger(t.amount_halalas) ? t.amount_halalas : (Number.isFinite(amountMajor) ? toMinor(amountMajor, expectedCurrency) : NaN);
    } catch { return false; }
    if (!Number.isFinite(expectedMinor) || expectedMinor <= 0) return false;
    if (String(raw?.currency || '').toUpperCase() !== expectedCurrency) return false;
    const rawAmount = Number(raw?.amount);
    if (!Number.isFinite(rawAmount)) return false;
    // Moyasar and Stripe report minor units; Tap reports major units, converted exactly by the exponent.
    let actualMinor: number;
    try { actualMinor = this.adapter.name === 'tap' ? toMinor(rawAmount, expectedCurrency) : Math.round(rawAmount); } catch { return false; }
    return actualMinor === expectedMinor;
  }

  /**
   * Client-facing view of a transaction. The raw gateway payload and the
   * request idempotency key stay server-side (they can carry PSP card/source
   * detail and must never reach the browser or app).
   */
  private publicTxn(t: any) {
    if (!t) return t;
    const o = t.toObject ? t.toObject() : { ...t };
    // #553: an allow-list, not a deny-list: the provider's payload, charge id, the patient id and the idempotency key
    // stay server-side. The provider's payment id (`gateway_intent_id`) is not a secret: the provider puts it in the
    // return address anyway, and the result screen uses it. `client_secret` is kept only for Stripe Elements.
    const out: Record<string, unknown> = {};
    for (const k of ['id', 'booking_kind', 'booking_id', 'amount', 'currency', 'method', 'gateway', 'gateway_intent_id', 'status', 'checkout_url', 'paid_at', 'failure_reason', 'refunded_amount', 'createdAt', 'updatedAt']) {
      if (o[k] !== undefined) out[k] = o[k];
    }
    if (o.gateway === 'stripe' && o.client_secret) out.client_secret = o.client_secret;
    return out;
  }

  /**
   * #533/#534/#550: the stored status of one payment, read-only (no provider call, no write, no event), for the
   * patient who owns it. `ref` is our transaction id or the provider's payment id from the return address.
   * Another patient's payment answers 404, like a missing one. `POST /payments/verify/:txn` stays the explicit refresh.
   */
  async paymentStatus(user: any, ref: string) {
    const id = String(ref || '').trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new NotFoundException('txn_not_found');
    const t: any = await this.txns.findOne({ $or: [{ id: { $eq: id } }, { gateway_intent_id: { $eq: id } }, { gateway_charge_id: { $eq: id } }] }).lean();
    if (!t || (t.patient_id !== user?.id && t.payer_id !== user?.id && !['admin', 'super_admin'].includes(user?.role))) throw new NotFoundException('txn_not_found');
    return this.publicTxn(t);
  }

  // ── Governed pharmacy orders (pharmacy_orders collection) ─────────────────
  // The broadcast→offer→selection flow stores orders in `pharmacy_orders` with
  // patient_account_id / pricing_snapshot, not in the legacy `orders` collection.
  private async governedPharmacyOrder(id: string): Promise<any | null> {
    if (!this.txns.db) return null;
    return this.txns.db.collection('pharmacy_orders').findOne({ id });
  }

  /**
   * Server-side due amount for a governed pharmacy order. For insurance orders
   * the patient only ever pays the recorded co-pay (and only AFTER explicitly
   * accepting it); a rejected decision becomes payable only after the patient
   * accepted self-pay (which switches payment_method to card).
   */
  private pharmacyDueAmount(order: any): number {
    const total = Math.round(Number(order.pricing_snapshot?.totals?.total || 0) * 100) / 100;
    if (!(total > 0)) throw new BadRequestException('selected_quote_required');
    const method = String(order.payment_method || '').toLowerCase();
    if (method === 'cod') throw new BadRequestException('cod_orders_do_not_require_online_payment');
    if (method === 'insurance') {
      const decision = order.insurance_decision;
      if (!decision) throw new BadRequestException('insurance_decision_pending');
      if (decision.outcome === 'full') throw new BadRequestException('covered_by_insurance_no_payment_due');
      if (decision.outcome === 'rejected') throw new BadRequestException('insurance_rejected_acceptance_required');
      if (decision.patient_acceptance?.kind !== 'co-pay') throw new BadRequestException('copay_acceptance_required');
      const share = Math.round(Number(decision.patient_share || 0) * 100) / 100;
      if (!(share > 0)) throw new BadRequestException('invalid_amount');
      return share;
    }
    // Online payment is created only after the patient accepted the final quote.
    if (!order.quote_accepted_at) throw new BadRequestException('final_quote_acceptance_required');
    return total;
  }

  /** Public payment capabilities advertised for a governed pharmacy order. */
  async getPharmacyCapabilities(user: any, orderId: string) {
    const order = await this.governedPharmacyOrder(orderId);
    if (!order) throw new NotFoundException('booking_not_found');
    if (order.patient_account_id !== user?.id && user?.role !== 'admin') throw new BadRequestException('not_authorized');
    if (!order.selected_offer_id || !order.pricing_snapshot?.hash) throw new BadRequestException('selected_quote_required');
    // #553: a paid order advertises nothing more to pay.
    if (order.payment_status === 'paid') throw new BadRequestException('booking_already_paid');
    const amount = this.pharmacyDueAmount(order);
    const methods = this.advertisedMethods();
    // The pharmacy's own estimate from the offer the patient selected (null when it gave none); never computed here.
    const offer: any = await this.txns.db!.collection('pharmacy_offers').findOne({ id: order.selected_offer_id }, { projection: { _id: 0, 'fulfillment.eta_minutes': 1 } });
    const eta = offer?.fulfillment?.eta_minutes;
    return {
      booking_id: order.id,
      amount,
      currency: String(order.pricing_snapshot?.totals?.currency || DEFAULT_CURRENCY),
      methods,
      eta_minutes: typeof eta === 'number' && Number.isFinite(eta) ? eta : null,
    };
  }

  /** Public payment capabilities for a consultation appointment (card path).
   *  Mirrors getPharmacyCapabilities: server-computed amount, gateway-driven
   *  methods, owner-checked. P0-02: this endpoint was referenced by mobile +
   *  web but had no handler (404 blocked all card checkouts). */
  async getConsultationCapabilities(user: any, appointmentId: string) {
    const appt: any = await this.appts.findOne({ id: appointmentId }).lean();
    if (!appt) throw new NotFoundException('booking_not_found');
    if (appt.patient_id !== user?.id && appt.booked_by_user_id !== user?.id && user?.role !== 'admin') throw new BadRequestException('not_authorized');
    if (appt.payment_status === 'paid') throw new BadRequestException('booking_already_paid');
    if (appt.payment_method && appt.payment_method !== 'card') throw new BadRequestException('card_payment_not_applicable');
    const amount = Math.round(Number(appt.total_price ?? 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('invalid_booking_amount');
    const methods = this.advertisedMethods();
    return {
      booking_id: appt.id,
      amount,
      currency: currentMarketContext()?.currency || DEFAULT_CURRENCY,
      purpose: 'consultation_card_payment',
      methods,
    };
  }

  /**
   * After a pharmacy transaction is verified paid: mark the governed order and
   * emit the gateway-paid event that PharmacyPaymentEvidenceService turns into
   * the fulfillment-gate evidence record. All quote-binding metadata is read
   * from the order document server-side — never from client or gateway input.
   */
  /**
   * F74: project a paid diagnostics parent onto its child bookings so each
   * service confirms without its own listener. Best-effort; never fails payment.
   */
  private async confirmDiagnosticChildren(t: any): Promise<void> {
    const parent: any = await this.diagOrders.findOne({ id: t.booking_id }).lean();
    if (!parent || !Array.isArray(parent.lines)) return;
    for (const line of parent.lines) {
      try {
        if (!line?.booking_id) continue;
        if (line.kind === 'lab') {
          await this.labs.updateOne({ id: line.booking_id }, { $set: { payment_status: 'paid', transaction_id: t.id, paid_at: t.paid_at } });
        } else if (line.kind === 'radiology') {
          await this.rads.updateOne({ id: line.booking_id }, { $set: { payment_status: 'paid', transaction_id: t.id, paid_at: t.paid_at } });
        }
      } catch { /* per-child projection retries on next event */ }
    }
  }

  private async finalizeGovernedPharmacyPaid(t: any): Promise<boolean> {    const order = await this.governedPharmacyOrder(t.booking_id);
    if (!order) return false;
    // Idempotent replay: verify/retry/webhook paths can all report the same
    // paid transaction. Skip the write AND the evidence event when this exact
    // transaction already finalized the order — otherwise every retry
    // re-emits 'moyasar.payment.paid' and replays fulfillment processing.
    if (order.payment_status === 'paid' && order.transaction_id === t.id) {
      return true;
    }
    // Q-21: payment also leaves the pending state — otherwise a paid order is
    // stuck at cash_card_payment_pending / waiting_copay (and the governed view
    // at FINAL_QUOTE_ACCEPTED) although only payment_status moved. Other states
    // (e.g. already confirmed, cancelled) are left untouched.
    const set: any = { payment_status: 'paid', transaction_id: t.id, paid_at: t.paid_at };
    if (['cash_card_payment_pending', 'waiting_copay'].includes(String(order.status))) {
      set.status = 'confirmed';
    }
    await this.txns.db.collection('pharmacy_orders').updateOne(
      { id: order.id },
      { $set: set },
    );
    // Awaited: the fulfilment gate reads this evidence, so verify answers only once it is written. A listener error is
    // logged and never fails the payment, which is already recorded above.
    await this.events.emitAsync('moyasar.payment.paid', {
      id: String(t.gateway_charge_id || t.gateway_intent_id || t.id),
      event_id: `txn_${t.id}`,
      amount_halalas: Number.isSafeInteger(t.amount_halalas) ? t.amount_halalas : toHalalas(Number(t.amount)),
      currency: String(order.pricing_snapshot?.totals?.currency || DEFAULT_CURRENCY),
      metadata: {
        order_id: order.id,
        selected_offer_id: order.selected_offer_id,
        selected_offer_version: Number(order.selected_offer_version),
        quote_snapshot_hash: String(order.pricing_snapshot?.hash || ''),
        payer_account_id: order.patient_account_id,
      },
    }).catch((e: any) => this.logger.error(`pharmacy payment evidence not written order=${order.id} txn=${t.id}: ${e?.message}`));
    return true;
  }

  async createPaymentIntent(user: any, type: string, id: string, idempotencyKey: string, method?: string) {
    // The booking id reaches queries as a plain string ($eq below), never an operator object from a request body.
    if (typeof id !== 'string' || !id.trim()) throw new BadRequestException('booking_id_required');
    const requestKey = String(idempotencyKey || '').trim();
    if (!requestKey || requestKey.length > 128) throw new BadRequestException('idempotency_key_required');
    // Fail fast when no gateway is configured: never create a transaction record.
    const gateway = this.resolveGateway();
    if (gateway.name === 'disabled') throw new ServiceUnavailableException('payment_gateway_not_configured');
    const kind = normalizeKind(type);
    // Governed pharmacy orders live in pharmacy_orders — resolve them first.
    let booking: any;
    let governedPharmacy = false;
    if (kind === 'pharmacy') {
      booking = await this.governedPharmacyOrder(id);
      if (booking) governedPharmacy = true;
    }
    if (!booking) {
      const M = this.modelFor(type);
      booking = await M.findOne({ id: { $eq: id } }).lean();
    }
    if (!booking) throw new NotFoundException('booking_not_found');
    if (governedPharmacy) {
      if (booking.patient_account_id !== user?.id && user?.role !== 'admin') throw new BadRequestException('not_authorized');
      if (['cancelled', 'expired'].includes(String(booking.status))) throw new BadRequestException('payment_order_not_collectable');
      if (!booking.selected_offer_id || !booking.pricing_snapshot?.hash) throw new BadRequestException('selected_quote_required');
    } else {
      this.assertBookingOwnerOrAdmin(user, booking);
    }
    // S4/S7 double-payment prevention: never create a new charge for an already-paid booking.
    // (fraud.detectDuplicatePayments only alerts AFTER the fact — this stops it upfront.)
    if (booking.payment_status === 'paid') throw new BadRequestException('booking_already_paid');
    // insurance copay intents charge the patient's copay share, not the full price
    let amount = governedPharmacy
      ? this.pharmacyDueAmount(booking)
      : kind === 'insurance' ? (booking.copay_amount || 0)
        // a consultation charges what its capabilities and screen show: total_price (fee + platform fee), never the bare fee
        : kind === 'consultation' ? Number(booking.total_price ?? booking.price ?? 0)
          : (booking.total || booking.totals?.total || booking.price || 0);
    // Insured lab / radiology / nursing bookings: once the insurer decided, the patient pays the share the ordering approval
    // computed (insurance_copay), the same figure the pay-share screen shows — never the booking total.
    if (['lab', 'radiology', 'nursing'].includes(String(kind)) && booking.payment_method === 'insurance'
        && ['approved', 'partial_approval'].includes(String(booking.insurance_status))) {
      amount = Number(booking.insurance_copay || 0);
    }
    // Pharmacy insurance orders: after provider approval the patient pays only the
    // provider-set copay — never the full order total (E1 S1/S2).
    if (kind === 'pharmacy' && booking.payment_method === 'insurance'
        && ['APPROVED', 'PARTIAL_APPROVAL'].includes(booking.insurance_status)) {
      amount = Number(booking.insurance_copay || 0);
    }
    // Split wallet+card orders: the wallet portion was already debited at order
    // creation — charge only the remaining card portion (E1 S1 split payment).
    if (kind === 'pharmacy' && Number(booking.wallet_applied || 0) > 0) {
      amount = Math.max(0, Math.round((amount - Number(booking.wallet_applied)) * 100) / 100);
    }
    if (amount <= 0) throw new BadRequestException('invalid_amount');
    // Q-6: the patient's chosen method is read and checked against what this booking allows. A gateway intent charges a
    // card (or a card wallet: apple-pay, google-pay, as the web checkout sends); an insurance booking's co-pay keeps its own method. Cash / COD never reach the gateway (owner decision 25).
    const storedMethod = String(booking.payment_method || 'card').toLowerCase();
    const CARD_METHODS = ['card', 'apple-pay', 'google-pay'];
    const normalizedMethod = method ? String(method).toLowerCase() : storedMethod;
    const allowedMethods = new Set([...CARD_METHODS, ...(storedMethod === 'insurance' ? ['insurance'] : [])]);
    if (!allowedMethods.has(normalizedMethod)) throw new BadRequestException('invalid_payment_method');
    const existing: any = await this.txns.findOne({ booking_kind: kind, booking_id: { $eq: id }, status: { $in: ['initiating', 'pending', 'authorized'] } }).lean();
    if (existing) return this.publicTxn(existing);

    // Persist an active reservation before calling the PSP. The partial unique
    // index is the cross-process guard: a second request cannot create another
    // live gateway intent for the same booking during an in-flight request.
    let txn: any;
    try {
      txn = await this.txns.create({ booking_kind: kind, booking_id: id, patient_id: booking.patient_id || booking.patient_account_id, ...(user?.id && user.id !== (booking.patient_id || booking.patient_account_id) ? { payer_id: user.id } : {}), amount, gateway: gateway.name, method: normalizedMethod, status: 'initiating', idempotency_key: requestKey });
    } catch (error: any) {
      if (error?.code === 11000) {
        const active: any = await this.txns.findOne({ booking_kind: kind, booking_id: { $eq: id }, status: { $in: ['initiating', 'pending', 'authorized'] } }).lean();
        if (active) return this.publicTxn(active);
      }
      throw error;
    }
    let intent: { intent_id: string; client_secret?: string; checkout_url?: string };
    try {
      intent = await gateway.createIntent({ amount, currency: currentMarketContext()?.currency || DEFAULT_CURRENCY, description: `Nabd ${kind} #${id.slice(0, 8)}`, metadata: { booking_id: id, kind }, return_ref: txn.id });
    } catch (error: any) {
      // Fail-closed gateway (no keys configured) must surface as 503, not 502:
      // mark the reservation failed and rethrow the original 503.
      if (error instanceof ServiceUnavailableException) {
        await this.txns.updateOne({ id: txn.id }, { $set: { status: 'failed', failure_reason: 'payment_gateway_not_configured' } });
        throw error;
      }
      // Never expose raw PSP responses or credentials to clients. Keep the detail in server logs for operations.
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Payment gateway intent failed adapter=${gateway.name} booking=${id} reason=${reason}`);
      await this.txns.updateOne({ id: txn.id }, { $set: { status: 'failed', failure_reason: 'payment_gateway_unavailable' } });
      throw new BadGatewayException({ code: 'payment_gateway_unavailable', message: 'الدفع غير متاح حالياً' });
    }
    const persisted: any = await this.txns.findOneAndUpdate(
      { id: txn.id, status: 'initiating' },
      { $set: { status: 'pending', gateway_intent_id: intent.intent_id, client_secret: intent.client_secret, checkout_url: intent.checkout_url } },
      { new: true },
    );
    return this.publicTxn(persisted);
  }

  async verifyPayment(user: any, transactionId: string) {
    const t = await this.txns.findOne({ id: transactionId });
    if (!t) throw new NotFoundException('txn_not_found');
    // Gateway verification can mutate booking and ledger state. Only the owning
    // patient, an admin, or the signature-authenticated internal webhook path may trigger it.
    this.assertTransactionVerifier(user, t);
    // Replays (patient re-verify, webhook redelivery) of an already-paid
    // transaction must not re-run the paid side effects: payment.completed
    // drives booking confirmation, wallet and ledger listeners.
    // A refund (payment_refunded webhook, admin refund) is a later state of a paid payment: never re-read it as pending.
    if (['paid', 'refunded', 'partially_refunded'].includes(t.status)) return this.publicTxn(t);
    const result = await this.adapterForTxn(t).verify(t.gateway_intent_id);
    const settled = result.status === 'paid' && this.gatewayAmountMatches(t, result.raw);
    if (result.status === 'paid' && !settled) {
      t.status = 'failed';
      t.failure_reason = 'gateway_amount_mismatch';
    } else {
      t.status = result.status;
    }
    if (result.charge_id) t.gateway_charge_id = result.charge_id;
    if (settled) {
      t.paid_at = new Date();
      if (!(t.booking_kind === 'pharmacy' && await this.finalizeGovernedPharmacyPaid(t))) {
      await this.modelFor(t.booking_kind).updateOne({ id: { $eq: t.booking_id } }, { $set: { payment_status: 'paid', transaction_id: t.id, paid_at: t.paid_at } });
      }
      // F74: a paid diagnostics parent confirms every child booking too.
      if (t.booking_kind === 'diagnostics') await this.confirmDiagnosticChildren(t).catch((e: any) => { this.logger?.warn?.(`diagnostic_children_confirm_failed txn=${t.id} ${e?.message ?? e}`); return null; });
      // Persist the paid state before announcing it: listeners (insurance copay settlement) re-read the
      // transaction as status 'paid' and silently skip it while the save is still in flight.
      t.webhook_payload = result.raw;
      await t.save();
      // For online/home services we emit an event so the workflow engine (provider-jobs / booking-flow)
      // can transition CONFIRMED when payment is required pre-confirmation.
      await emitDurable(this.durable, this.events, 'payment.completed', await this.paymentCompletedPayload(t), paymentCompletedKey(t.id));
      this.realtime.emitToUser(t.patient_id, 'payment.updated', { transaction_id: t.id, status: 'paid', booking_id: t.booking_id });
      // E1 S15: a second PAID payment for the same booking is a double charge — alert admins
      await this.fraud.detectDuplicatePayments(t.booking_id).catch((e: any) => { this.logger?.warn?.(`duplicate_payment_detect_failed booking=${t.booking_id} ${e?.message ?? e}`); return null; });
    } else if (t.status === 'failed') {
      t.failure_reason = t.failure_reason || (result.raw as any)?.last_payment_error?.message || 'gateway_failure';
      await emitDurable(this.durable, this.events, 'payment.failed', {
        kind: t.booking_kind,
        id: t.booking_id,
        booking_kind: t.booking_kind,
        booking_id: t.booking_id,
        patient_id: t.patient_id,
        amount: t.amount,
        transaction_id: t.id,
        reason: t.failure_reason
      }, `payment.failed:${t.id}`);
      this.realtime.emitToUser(t.patient_id, 'payment.updated', { transaction_id: t.id, status: 'failed', booking_id: t.booking_id });
      // E1 S15: repeated failures in a short window = card testing / bot activity
      await this.fraud.checkPaymentVelocity(t.patient_id).catch(() => false);
    }
    t.webhook_payload = result.raw;
    await t.save();
    return this.publicTxn(t);
  }

  async retryPayment(user: any, type: string, id: string, idempotencyKey: string) {
    const kind = normalizeKind(type);
    const booking: any = await this.modelFor(type).findOne({ id }).lean();
    if (!booking) throw new NotFoundException('booking_not_found');
    // Authorize before cancelling an existing transaction.
    this.assertBookingOwnerOrAdmin(user, booking);
    if (booking.payment_status === 'paid') throw new BadRequestException('booking_already_paid');
    await this.txns.updateMany(
      { booking_kind: kind, booking_id: id, status: { $in: ['pending', 'failed'] } },
      { $set: { status: 'cancelled' } },
    );
    return this.createPaymentIntent(user, type, id, idempotencyKey);
  }

  async refundPayment(user: any, transactionId: string, amount?: number, reason?: string) {
    // E5-F2: refunds are ADMIN-ONLY (consistent with moyasar refund E1-F3).
    // Any provider/pharmacy/doctor could previously refund ANY transaction id —
    // a sabotage vector (griefing patients' paid bookings). Providers escalate
    // to admin; patients use the approval flow (/refunds/request).
    // SEC-4: the controller permission admits super_admin/owner too; the service check must not exclude them.
    if (user.role !== 'admin' && user.role !== 'super_admin') throw new BadRequestException('not_authorized');
    const { txn } = await this.refundTransactionAsSystem(transactionId, amount, reason);
    return this.publicTxn(txn);
  }

  /**
   * Money back to the card at the gateway for one paid transaction. Callers decide who may refund:
   * the admin endpoint above, and RefundExecutor (approved refund requests, cancellation policy),
   * which before this only wrote a ledger row for card payments kept in `transactions`.
   */
  async refundTransactionAsSystem(transactionId: string, amount?: number, reason?: string, opts: { skipGateway?: boolean } = {}): Promise<{ txn: any; gateway_refund_id?: string }> {
    const existing = await this.txns.findOne({ id: transactionId });
    if (!existing) throw new NotFoundException();
    if (existing.status !== 'paid' && existing.status !== 'partially_refunded') throw new BadRequestException('cannot_refund');
    const refundable = Math.max(0, Number(existing.amount || 0) - Number(existing.refunded_amount || 0));
    const value = amount === undefined ? Math.round(refundable * 100) / 100 : Math.round(Number(amount) * 100) / 100;
    if (!(value > 0) || value > refundable + 0.001) throw new BadRequestException('refund_exceeds_paid');
    // SEC-4 atomic reservation: the cumulative cap is claimed in ONE conditional update BEFORE the gateway
    // call, so two concurrent partial refunds cannot both pass the cap (the old read-then-gateway-then-save
    // lost updates and relied on the gateway as the only backstop). A gateway failure rolls the claim back.
    const t: any = await this.txns.findOneAndUpdate(
      {
        id: transactionId,
        status: { $in: ['paid', 'partially_refunded'] },
        $expr: { $lte: [{ $add: [{ $ifNull: ['$refunded_amount', 0] }, value] }, { $add: ['$amount', 0.001] }] },
      },
      [{
        $set: {
          refunded_amount: { $round: [{ $add: [{ $ifNull: ['$refunded_amount', 0] }, value] }, 2] },
          status: {
            $cond: [
              { $gte: [{ $add: [{ $ifNull: ['$refunded_amount', 0] }, value] }, { $subtract: ['$amount', 0.001] }] },
              'refunded', 'partially_refunded',
            ],
          },
          refunded_at: new Date(),
          refund_reason: reason,
        },
      }],
      { returnDocument: 'after', updatePipeline: true },
    );
    if (!t) throw new BadRequestException('refund_exceeds_paid');
    const rollback = async () => {
      await this.txns.updateOne({ id: transactionId }, [{
        $set: {
          refunded_amount: { $round: [{ $max: [0, { $subtract: [{ $ifNull: ['$refunded_amount', 0] }, value] }] }, 2] },
          status: {
            $cond: [
              { $lte: [{ $subtract: [{ $ifNull: ['$refunded_amount', 0] }, value] }, 0.001] },
              'paid', 'partially_refunded',
            ],
          },
        },
      }], { updatePipeline: true }).catch(() => undefined);
    };
    let r: any;
    try {
      // skipGateway: the gateway already made this refund (a crashed finance execution is being completed): only our own records are brought up to date
      r = opts.skipGateway ? { refunded: true, raw: {} } : await this.adapterForTxn(t).refund(t.gateway_charge_id || t.gateway_intent_id, value, t.currency || DEFAULT_CURRENCY);
    } catch (e) {
      await rollback();
      throw e;
    }
    if (!r.refunded) {
      await rollback();
      throw new BadRequestException('refund_failed');
    }
    if (t.status === 'refunded') await this.modelFor(t.booking_kind).updateOne({ id: { $eq: t.booking_id } }, { $set: { payment_status: 'refunded' } });
    this.realtime.emitToUser(t.patient_id, 'payment.updated', { transaction_id: t.id, status: t.status });
    const raw: any = (r as any).raw || {};
    // Every card refund passes here: the tax document (a credit note) follows it, once per refund.
    const refundRef = raw?.id || raw?.refund_id || `${t.id}:${t.refunded_amount}`;
    await emitDurable(this.durable, this.events, 'payment.refund.card', { booking_kind: t.booking_kind, booking_id: t.booking_id, amount: value, refund_ref: refundRef }, `payment.refund.card:${refundRef}`);
    return { txn: t, gateway_refund_id: raw?.id || raw?.refund_id };
  }

  /**
   * E1 S3: capture an authorized-only payment (auth-then-capture flow).
   * Moyasar: POST /payments/:id/capture. Admin/provider initiated.
   */
  async capturePayment(user: any, transactionId: string) {
    if (user.role !== 'admin' && user.role !== 'super_admin') throw new BadRequestException('not_authorized');
    const t = await this.txns.findOne({ id: transactionId });
    if (!t) throw new NotFoundException('txn_not_found');
    if (t.status !== 'authorized') throw new BadRequestException(`cannot_capture_status_${t.status}`);
    if (t.gateway !== 'moyasar') throw new BadRequestException('capture_supported_for_moyasar_only');
    const key = process.env.MOYASAR_SECRET_KEY || process.env.MOYASAR_SECRET || process.env.MOYASAR_API_KEY;
    if (!key) throw new BadRequestException('payment_gateway_not_configured');
    // Sent once; on a timeout the transaction stays `authorized` and a later verify/reconciliation reads the real status.
    const r = await timedFetch(`${moyasarBase()}/payments/${t.gateway_charge_id || t.gateway_intent_id}/capture`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }, { label: 'payments.capture', timeoutCode: 'payment_gateway_timeout' });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      t.webhook_payload = j;
      await t.save();
      throw new BadRequestException(`capture_failed: ${j?.message || r.status}`);
    }
    t.status = 'paid';
    t.paid_at = new Date();
    t.webhook_payload = j;
    await t.save();
    if (!(t.booking_kind === 'pharmacy' && await this.finalizeGovernedPharmacyPaid(t))) {
      await this.modelFor(t.booking_kind).updateOne({ id: t.booking_id }, { $set: { payment_status: 'paid', transaction_id: t.id, paid_at: t.paid_at } });
    }
    await emitDurable(this.durable, this.events, 'payment.completed', await this.paymentCompletedPayload(t), paymentCompletedKey(t.id));
    this.realtime.emitToUser(t.patient_id, 'payment.updated', { transaction_id: t.id, status: 'paid', booking_id: t.booking_id });
    return this.publicTxn(t);
  }

  async listForBooking(user: any, type: string, id: string) {
    const kind = normalizeKind(type);
    // E5-F2 IDOR fix: transactions expose payment metadata — only the booking
    // owner (patient) or staff roles may list them.
    const booking: any = await this.modelFor(type).findOne({ id }).lean();
    if (!booking) throw new NotFoundException('booking_not_found');
    const staffRoles = ['admin', 'finance'];
    // the person who booked and paid for someone else's visit (a guardian) sees the payment they made and its refund
    const isBooker = !!booking.booked_by_user_id && booking.booked_by_user_id === user.id;
    if (booking.patient_id !== user.id && !isBooker && !staffRoles.includes(user.role)) {
      throw new BadRequestException('not_authorized');
    }
    return this.txns.find({ booking_kind: kind, booking_id: id }, { webhook_payload: 0, idempotency_key: 0 }).sort({ createdAt: -1 }).lean();
  }

  async handleWebhook(provider: string, payload: any, signature?: string, rawBody?: string) {
    const raw = rawBody ?? JSON.stringify(payload ?? {});
    // S-5: Moyasar documents no signature header — its body secret_token is the
    // proof. The older HMAC path still works; anything with neither is refused.
    const authenticated = provider === 'moyasar'
      ? isMoyasarWebhookAuthenticated(payload, signature, raw)
      : this.verifyWebhookSignature(provider, signature, raw);
    if (!authenticated) {
      throw new BadRequestException('invalid_webhook_signature');
    }
    // Look up by gateway_intent_id or gateway_charge_id present in payload.
    // Moyasar's native body nests the payment id in data.id (payload.id is the
    // event id); the Stripe shape nests it in data.object.id.
    // The hosted checkout is an invoice, so the payment object carries our intent id as data.invoice_id.
    const ids = [payload.data?.invoice_id, payload.data?.id, payload.data?.object?.id, payload.id, payload.payment_intent]
      .filter((v): v is string => typeof v === 'string' && v.length > 0);
    if (!ids.length) return { ok: false, reason: 'no_intent_id' };
    const t = await this.txns.findOne({ $or: [{ gateway_intent_id: { $in: ids } }, { gateway_charge_id: { $in: ids } }] });
    if (!t) return { ok: false, reason: 'no_match' };
    // Step 8 PR 2: the receiver is routed by the gateway recorded on the transaction.
    // A webhook that arrives under another provider's name never settles this payment
    // (legacy rows with no recorded gateway keep the pre-registry behaviour).
    if (typeof t.gateway === 'string' && t.gateway && t.gateway !== provider) {
      return { ok: false, reason: 'gateway_mismatch' };
    }
    await this.verifyPayment({ id: t.patient_id, role: 'system' }, t.id);
    return { ok: true };
  }

  /** Only a configured Moyasar HMAC over the raw request body may trigger payment mutation. */
  private verifyWebhookSignature(provider: string, signature: string | undefined, rawBody: string): boolean {
    if (provider !== 'moyasar') return false;
    const secret = process.env.MOYASAR_WEBHOOK_SECRET;
    if (!secret || !signature) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const received = Buffer.from(signature, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    return received.length === expectedBuffer.length && crypto.timingSafeEqual(received, expectedBuffer);
  }
}

@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentsController {
  constructor(private svc: PaymentsService) {}
  @SelfService()
  @Post('intent/:type/:id')
  @UseInterceptors(IdempotencyInterceptor)
  intent(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: IntentMethodDto, @Headers('idempotency-key') key: string) { return this.svc.createPaymentIntent(u, t, id, key, b?.method); }
  @SelfService()
  @Post('intent/diagnostics')
  @UseInterceptors(IdempotencyInterceptor)
  diagnosticsIntent(@CurrentUser() u: any, @Body() b: DiagnosticsIntentDto, @Headers('idempotency-key') key: string) {
    return this.svc.createPaymentIntent(u, 'diagnostics', b.order_id, key, b.method);
  }
  @SelfService()
  @Post('verify/:txn') verify(@CurrentUser() u: any, @Param('txn') txn: string) { return this.svc.verifyPayment(u, txn); }
  @SelfService()
  @Post('retry/:type/:id')
  @UseInterceptors(IdempotencyInterceptor)
  retry(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Headers('idempotency-key') key: string) { return this.svc.retryPayment(u, t, id, key); }
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.ORDER_REFUND)
  @StepUp()
  @Post('refund/:txn') refund(@CurrentUser() u: any, @Param('txn') txn: string, @Body() b: RefundPaymentDto) { return this.svc.refundPayment(u, txn, b.amount, b.reason); }
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.FINANCE_PAYOUT_APPROVE)
  @StepUp()
  @Post('capture/:txn') capture(@CurrentUser() u: any, @Param('txn') txn: string) { return this.svc.capturePayment(u, txn); }
  @Get('pharmacy/:orderId/capabilities') pharmacyCapabilities(@CurrentUser() u: any, @Param('orderId') orderId: string) { return this.svc.getPharmacyCapabilities(u, orderId); }
  @Get('consultation/:id/capabilities') consultationCapabilities(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.getConsultationCapabilities(u, id); }
  @Get('status/:ref') status(@CurrentUser() u: any, @Param('ref') ref: string) { return this.svc.paymentStatus(u, ref); }
  @Get('booking/:type/:id') list(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string) { return this.svc.listForBooking(u, t, id); }
}

@Controller('payments/webhook')
export class PaymentsWebhookController {
  constructor(private svc: PaymentsService) {}
  @Public()
  @Post(':provider') @HttpCode(200) async webhook(
    @Param('provider') p: string,
    @Body() b: Record<string, unknown>,
    @Headers('moyasar-signature') signature: string,
    @Req() req: Request,
  ) {
    const rawBody = (req as any).rawBody || JSON.stringify(b);
    return this.svc.handleWebhook(p, b, signature, rawBody);
  }
}

export function paymentWindowMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.PAYMENT_WINDOW_MINUTES);
  return Number.isFinite(n) && n >= 5 && n <= 1440 ? n : 30;
}

/**
 * A consultation paid by card stays PENDING (and keeps its slot) until the payment arrives. When the patient abandons
 * the checkout, or the card keeps failing, nothing ever freed that slot. This sweeper asks the gateway one last time,
 * then cancels the unpaid booking and its open payment attempts and announces `payment.abandoned`.
 */
@Injectable()
export class PaymentAbandonService {
  private readonly logger = new Logger('PaymentAbandon');
  private running = false;

  constructor(
    @InjectModel('Transaction') private readonly txns: Model<any>,
    @InjectModel(Appointment.name) private readonly appts: Model<any>,
    private readonly payments: PaymentsService,
    private readonly events: EventEmitter2,
    @Optional() private readonly durable?: DurableEventsService,
  ) {}

  @Cron('*/5 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async sweepScheduled() {
    if (this.running) return;
    this.running = true;
    try { await this.sweep(); } catch (e: any) { this.logger.warn(`abandoned-payment sweep failed: ${String(e?.message || e).slice(0, 200)}`); } finally { this.running = false; }
  }

  async sweep(now: Date = new Date()): Promise<{ released: string[]; settled: string[] }> {
    const cutoff = new Date(now.getTime() - paymentWindowMinutes() * 60_000);
    const stale: any[] = await this.appts.find(
      { status: 'PENDING', payment_method: 'card', payment_status: { $ne: 'paid' }, createdAt: { $lt: cutoff } },
      { id: 1, patient_id: 1 },
    ).limit(100).lean();
    const released: string[] = [];
    const settled: string[] = [];
    for (const appt of stale) {
      const open: any[] = await this.txns.find({ booking_kind: 'consultation', booking_id: { $eq: appt.id }, status: { $in: ['initiating', 'pending', 'authorized'] } }).lean();
      for (const t of open) {
        // The patient may have paid and the webhook been lost: the gateway answer settles it before anything is cancelled.
        await this.payments.verifyPayment({ id: t.patient_id, role: 'system' }, t.id).catch(() => null);
      }
      const fresh: any = await this.appts.findOne({ id: appt.id }, { status: 1, payment_status: 1 }).lean();
      if (!fresh || fresh.status !== 'PENDING' || fresh.payment_status === 'paid') { settled.push(appt.id); continue; }
      await this.txns.updateMany(
        { booking_kind: 'consultation', booking_id: { $eq: appt.id }, status: { $in: ['initiating', 'pending', 'authorized', 'failed'] } },
        { $set: { status: 'cancelled', failure_reason: 'payment_abandoned' } },
      );
      await emitDurable(this.durable, this.events, 'payment.abandoned', { booking_kind: 'consultation', booking_id: appt.id, patient_id: appt.patient_id }, `payment.abandoned:${appt.id}`);
      released.push(appt.id);
    }
    if (released.length) this.logger.log(`released ${released.length} unpaid consultation slot(s)`);
    return { released, settled };
  }
}

@Module({
  imports: [
    WorkflowEngineModule, RealtimeModule,
    MongooseModule.forFeature([
      { name: 'Transaction', schema: TransactionSchema },
      { name: 'Order', schema: OrderSchema },
      { name: 'LabBooking', schema: LabBookingSchema },
      { name: 'RadiologyBooking', schema: RadiologyBookingSchema },
      { name: 'HomeCareBooking', schema: HomeCareBookingSchema },
      { name: Appointment.name, schema: AppointmentSchema },
      { name: 'InsuranceServiceRequest', schema: InsuranceServiceRequestSchema },
      { name: 'DiagnosticOrder', schema: DiagnosticOrderSchema },
    ]),
  ],
  controllers: [PaymentsController, PaymentsWebhookController],
  providers: [PaymentsService, IdempotencyInterceptor, ...backgroundProviders([PaymentAbandonService])],
  exports: [PaymentsService],
})
export class PaymentsModule {}
