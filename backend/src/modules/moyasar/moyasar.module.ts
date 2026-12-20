import { isAllowedCallbackUrl } from '../../common/callback-url';
import { halalaShadowPlugin } from '../../common/halala-shadow';
import { minorShadowPlugin } from '../../common/minor-shadow';
import { toHalalas } from '../../common/money';
import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import {
  Module,
  Injectable,
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  Logger,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  HttpCode,
  Headers,
  Req,
  Query,
  Res,
  UseInterceptors,
  Optional,
} from '@nestjs/common';
import type { Response } from 'express';
import { RefundDto, CreateMoyasarPaymentDto } from './moyasar.dto';
import { InjectModel, InjectConnection, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Model, Document, Connection } from 'mongoose';
import { JwtAuthGuard, CurrentUser, Public, Roles, SelfService } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { IdempotencyInterceptor } from '../../common/idempotency.interceptor';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import { moyasarBase } from '../../common/moyasar-base';
import { isMoyasarWebhookAuthenticated } from '../../common/moyasar-webhook-auth';
import { PaymentsModule, PaymentsService } from '../payments/payments.module';
import { timedFetch } from '../../common/external-call';

import { Permission, RequirePermissions } from '../../common/permissions';
import { StepUp } from '../../common/step-up.guard';
import { DurableEventsService, emitDurable } from '../durable-events/durable-events.service';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';
import { currentMarketContext } from '../markets/market-context';
import { paymentsConfigFor } from '../payments/payment-gateway-registry';
// ── Schemas ──────────────────────────────────────────────────────────────────

@Schema({ timestamps: true, collection: 'moyasar_payments' })
export class MoyasarPayment {
  @Prop({ required: true, index: true }) booking_id: string;
  @Prop({ required: true }) booking_kind: string;
  @Prop({ required: true }) patient_id: string;
  @Prop({ required: true }) amount: number; // in SAR (stored as SAR, sent as halalas)
  @Prop({ default: DEFAULT_CURRENCY }) currency: string;
  @Prop() moyasar_id?: string; // Moyasar payment ID
  @Prop({
    default: 'initiated',
    enum: ['initiated', 'paid', 'failed', 'refunded', 'partially_refunded', 'authorized', 'canceled', 'expired'],
  })
  status: string;
  @Prop() payment_url?: string; // redirect URL for hosted checkout
  @Prop() source_type?: string; // creditcard, mada, applepay
  @Prop({ type: Object }) source?: Record<string, any>;
  @Prop() failure_reason?: string;
  @Prop() paid_at?: Date;
  @Prop() refunded_at?: Date;
  @Prop({ default: 0 }) refunded_amount: number;
  /** R11 P1: integer halalas next to the doubles (halalaShadowPlugin). */
  @Prop() amount_halalas?: number;
  @Prop() refunded_amount_halalas?: number;
  @Prop({ type: Object }) raw_response?: Record<string, any>;
  @Prop() callback_url?: string;
  @Prop() description?: string;
}

export type MoyasarPaymentDocument = MoyasarPayment & Document;
export const MoyasarPaymentSchema = SchemaFactory.createForClass(MoyasarPayment);
halalaShadowPlugin(MoyasarPaymentSchema, ['amount', 'refunded_amount']);
minorShadowPlugin(MoyasarPaymentSchema, ['amount', 'refunded_amount']);
MoyasarPaymentSchema.index({ booking_id: 1, status: 1 });
MoyasarPaymentSchema.index({ patient_id: 1, createdAt: -1 });
MoyasarPaymentSchema.index({ moyasar_id: 1 }, { sparse: true });

// ── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class MoyasarService {
  private readonly logger = new Logger('MoyasarService');
  private readonly apiKey: string;
  private get baseUrl() { return moyasarBase(); }

  constructor(
    @InjectModel(MoyasarPayment.name)
    private readonly paymentModel: Model<MoyasarPaymentDocument>,
    @InjectConnection() private readonly conn: Connection,
    private readonly events: EventEmitter2,
    @Optional() private readonly payments?: PaymentsService,
    @Optional() private readonly durable?: DurableEventsService,
  ) {
    this.apiKey = process.env.MOYASAR_API_KEY || process.env.MOYASAR_SECRET_KEY || process.env.MOYASAR_SECRET || '';
    if (!this.apiKey) {
      this.logger.warn('MOYASAR_API_KEY not set — payment calls will run in sandbox mode');
    }
  }

  /**
   * E1-F2: the server — never the client — decides how much a booking costs.
   * Resolves { amount, patient_id } from the actual booking document.
   */
  private async resolveBookingAmount(bookingKind: string, bookingId: string): Promise<{ amount: number; patient_id: string | null }> {
    const kindMap: Record<string, { collection: string; amounts: string[] }> = {
      pharmacy: { collection: 'orders', amounts: ['total', 'totals.total', 'amount'] },
      order: { collection: 'orders', amounts: ['total', 'totals.total', 'amount'] },
      orders: { collection: 'orders', amounts: ['total', 'totals.total', 'amount'] },
      consultation: { collection: 'appointments', amounts: ['total_price', 'price', 'amount'] },
      appointment: { collection: 'appointments', amounts: ['total_price', 'price', 'amount'] },
      lab: { collection: 'labbookings', amounts: ['total', 'total_price', 'price', 'amount'] },
      labs: { collection: 'labbookings', amounts: ['total', 'total_price', 'price', 'amount'] },
      radiology: { collection: 'radiologybookings', amounts: ['total', 'total_price', 'price', 'amount'] },
      nursing: { collection: 'homecarebookings', amounts: ['total', 'total_price', 'price', 'amount'] },
      'home-care': { collection: 'homecarebookings', amounts: ['total', 'total_price', 'price', 'amount'] },
      homecare: { collection: 'homecarebookings', amounts: ['total', 'total_price', 'price', 'amount'] },
      insurance: { collection: 'insuranceservicerequests', amounts: ['copay_amount', 'price'] },
      'insurance-copay': { collection: 'insuranceservicerequests', amounts: ['copay_amount', 'price'] },
      copay: { collection: 'insuranceservicerequests', amounts: ['copay_amount', 'price'] },
    };
    const cfg = kindMap[bookingKind];
    if (!cfg) throw new BadRequestException('invalid_booking_kind');
    // bookingId is DTO-validated as a string; pin with $eq so query
    // operators can never be injected into the filter.
    const doc: any = await this.conn.collection(cfg.collection).findOne({ id: { $eq: bookingId } } as any);
    if (!doc) throw new NotFoundException('booking_not_found');
    let amount = 0;
    for (const path of cfg.amounts) {
      const val = path.split('.').reduce((o: any, k: string) => (o != null ? o[k] : undefined), doc);
      if (Number(val) > 0) { amount = Number(val); break; }
    }
    if (!(amount > 0)) throw new BadRequestException('booking_has_no_payable_amount');
    return { amount: Math.round(amount * 100) / 100, patient_id: doc.patient_id || doc.user_id || null };
  }

  private assertSandboxAllowed(): void {
    if (process.env.NODE_ENV === 'production') throw new ServiceUnavailableException('payment_gateway_not_configured');
  }

  /**
   * Step 8 PR 3: this module's own routes are the Moyasar gateway's direct surface, so
   * they serve only markets whose payment config actually routes through Moyasar.
   * Inside a market context that lists other gateways, creating or refunding a Moyasar
   * payment here would charge a market through a gateway it never configured — refused
   * with the registry's own error. Outside a market context, and for SA (whose config
   * lists Moyasar), behaviour is exactly as before. Read paths (sync, webhook, callback)
   * are NOT gated: they only describe Moyasar payments that already exist.
   */
  private assertMoyasarServesCurrentMarket(): void {
    const ctx = currentMarketContext();
    if (!ctx) return;
    const payments = paymentsConfigFor(ctx.market_id, ctx.config);
    if (!(payments.gateways as string[]).includes('moyasar')) {
      throw new ServiceUnavailableException(
        `payment_gateway_not_for_market: "moyasar" is not one of market ${ctx.market_id}'s gateways (${payments.gateways.join(', ')})`,
      );
    }
  }

  private authHeaders(): Record<string, string> {
    const b64 = Buffer.from(`${this.apiKey}:`).toString('base64');
    return {
      Authorization: `Basic ${b64}`,
      'Content-Type': 'application/json',
    };
  }

  /** Create a Moyasar payment (hosted checkout flow) */
  async createPayment(params: {
    bookingId: string;
    bookingKind: string;
    patientId: string;
    amount: number; // SAR — converted to halalas before sending to API
    description?: string;
    callbackUrl?: string;
    metadata?: Record<string, any>;
    /** Internal flows with user-chosen amounts (wallet top-up) set this explicitly. */
    skipBookingValidation?: boolean;
  }): Promise<MoyasarPaymentDocument> {
    this.assertMoyasarServesCurrentMarket();
    // Order d (2026-11-13): a caller-supplied return address must be one of our own origins; the default below is built from PUBLIC_APP_URL.
    if (params.callbackUrl !== undefined && params.callbackUrl !== null && params.callbackUrl !== '' && !isAllowedCallbackUrl(params.callbackUrl)) {
      throw new BadRequestException('callback_url_not_allowed');
    }
    // E1-F2: amount comes from the booking document, not the request body.
    if (!params.skipBookingValidation) {
      const resolved = await this.resolveBookingAmount(params.bookingKind, params.bookingId);
      if (!resolved.patient_id || resolved.patient_id !== params.patientId) {   // a booking with no owner is not payable by just any signed-in user
        throw new ForbiddenException('not_your_booking');
      }
      params.amount = resolved.amount;
    }
    if (!(Number(params.amount) > 0) || !Number.isFinite(Number(params.amount))) throw new BadRequestException('invalid_amount');
    const amountHalalas = toHalalas(params.amount);   // R11 P2: exact, not round(x * 100)
    const callbackUrl =
      params.callbackUrl ||
      (process.env.PUBLIC_APP_URL || '') + '/api/v1/moyasar/callback';

    // Return existing pending payment to avoid duplicate charges
    const existing = await this.paymentModel.findOne({
      booking_id: { $eq: params.bookingId },
      status: { $in: ['initiated', 'authorized'] },
    });
    if (existing) return existing;

    const requestBody = {
      amount: amountHalalas,
      currency: DEFAULT_CURRENCY,
      description:
        params.description ||
        `Nabd ${params.bookingKind} #${params.bookingId.slice(0, 8)}`,
      callback_url: callbackUrl,
      success_url: callbackUrl,
      back_url: callbackUrl,
      metadata: {
        booking_id: params.bookingId,
        booking_kind: params.bookingKind,
        patient_id: params.patientId,
        ...(params.metadata || {}),
      },
    };

    let moyasarResponse: any;

    if (this.apiKey) {
      try {
        // One attempt only: a POST without an idempotency key is never repeated. A timeout is a 504 and no local
        // payment row is written; the hosted checkout charges nothing until the patient completes it.
        // Hosted checkout = Invoice: the Payments API needs a card `source` collected client-side with the publishable key.
        const resp = await timedFetch(`${this.baseUrl}/invoices`, {
          method: 'POST',
          headers: this.authHeaders(),
          body: JSON.stringify(requestBody),
        }, { label: 'moyasar.createPayment', timeoutCode: 'payment_gateway_timeout' });
        moyasarResponse = await resp.json();
        if (!resp.ok) {
          throw new BadRequestException(
            moyasarResponse?.message || 'moyasar_create_failed',
          );
        }
      } catch (e: any) {
        this.logger.error('Moyasar createPayment error', e?.message);
        if (e instanceof GatewayTimeoutException) throw e;
        throw new BadRequestException(e?.message || 'payment_create_failed');
      }
    } else {
      // Sandbox / dev mode when no API key is configured — never in production,
      // where a missing key must fail closed instead of issuing a fake payment.
      this.assertSandboxAllowed();
      moyasarResponse = {
        id: `sandbox_${Date.now()}`,
        status: 'initiated',
        source: {
          transaction_url: `nabd://payment/sandbox?booking=${params.bookingId}&amount=${amountHalalas}`,
        },
      };
      this.logger.warn(
        'Running in sandbox payment mode — set MOYASAR_API_KEY for live payments',
      );
    }

    const payment = await this.paymentModel.create({
      booking_id: params.bookingId,
      booking_kind: params.bookingKind,
      patient_id: params.patientId,
      amount: params.amount,
      currency: DEFAULT_CURRENCY,
      moyasar_id: moyasarResponse?.id,
      status: moyasarResponse?.status || 'initiated',
      payment_url: moyasarResponse?.url ?? moyasarResponse?.source?.transaction_url,
      description: params.description,
      callback_url: callbackUrl,
      raw_response: moyasarResponse,
    });

    return payment;
  }

  /** Fetch and sync a single payment's status from Moyasar */
  async syncPaymentStatus(moyasarId: string): Promise<MoyasarPaymentDocument | null> {
    this.assertMoyasarId(moyasarId);
    const payment = await this.paymentModel.findOne({ moyasar_id: { $eq: moyasarId } });
    if (!payment) return null;

    const isSandbox = !this.apiKey || moyasarId.startsWith('sandbox_');
    if (!isSandbox) {
      try {
        // A read: safe to repeat (at most 2 more times). On a timeout the payment keeps its status and the
        // next reconciliation pass asks again.
        const resp = await timedFetch(`${this.baseUrl}/invoices/${encodeURIComponent(moyasarId)}`, {
          headers: this.authHeaders(),
        }, { label: 'moyasar.syncPaymentStatus', retries: 2, timeoutCode: 'payment_gateway_timeout' });
        const invoice: any = await resp.json();
        // The invoice settles through one of its payments; that payment carries the status, source and amount.
        const settled = Array.isArray(invoice?.payments)
          ? invoice.payments.find((x: any) => ['paid', 'refunded'].includes(x?.status)) ?? invoice.payments[invoice.payments.length - 1]
          : undefined;
        const data: any = settled ? { ...settled, invoice_id: invoice.id } : invoice;

        const statusMap: Record<string, string> = {
          paid: 'paid',
          failed: 'failed',
          authorized: 'authorized',
          initiated: 'initiated',
          refunded: 'refunded',
          // a checkout the patient cancelled, or that ran out: never left as "initiated" (the return page must not read them as still pending)
          canceled: 'canceled',
          cancelled: 'canceled',
          expired: 'expired',
        };

        payment.status = statusMap[data?.status] ?? payment.status;
        if (data?.source?.type) payment.source_type = data.source.type;
        if (data?.source) payment.source = data.source;
        payment.raw_response = data;

        if (data?.status === 'paid' && !payment.paid_at) {
          payment.paid_at = new Date();
        }
        if (data?.status === 'failed' && data?.source?.message) {
          payment.failure_reason = data.source.message;
        }

        await payment.save();
      } catch (e: any) {
        this.logger.error('Moyasar syncStatus error', e?.message);
      }
    }

    return payment;
  }

  /** Refund a payment fully or partially */
  async refundPayment(
    moyasarId: string,
    amount?: number,
  ): Promise<{ ok: boolean; refund?: any; sandbox?: boolean }> {
    this.assertMoyasarServesCurrentMarket();
    this.assertMoyasarId(moyasarId);
    const isSandbox = !this.apiKey || moyasarId.startsWith('sandbox_');
    if (isSandbox) {
      // Without a key in production, marking a payment refunded would record a
      // refund that never reached Moyasar.
      this.assertSandboxAllowed();
    }
    const existing = await this.paymentModel.findOne({ moyasar_id: { $eq: moyasarId } });
    if (!existing) {
      if (isSandbox) return { ok: true, sandbox: true };
      throw new BadRequestException('payment_not_found');
    }
    // SEC-4: only a paid (or partly refunded) payment can be refunded, and never past the cumulative
    // ceiling of what was paid. An omitted amount means the REMAINING refundable balance, not the full
    // amount again after a partial refund.
    if (existing.status !== 'paid' && existing.status !== 'partially_refunded') {
      throw new BadRequestException('cannot_refund');
    }
    const refundableMinor = Math.max(0, Math.round(Number(existing.amount || 0) * 100) - Math.round(Number(existing.refunded_amount || 0) * 100));
    const refundable = refundableMinor / 100;
    const valueMinor = amount === undefined ? refundableMinor : Math.round(Number(amount) * 100);
    const value = valueMinor / 100;
    if (!(value > 0) || value > refundable + 0.001) throw new BadRequestException('refund_exceeds_paid');
    // Atomic reservation of the cumulative cap before any gateway call (same pattern as payments refund):
    // concurrent partial refunds cannot both pass, and local refunded_amount can never exceed amount.
    const payment: any = await this.paymentModel.findOneAndUpdate(
      {
        moyasar_id: { $eq: moyasarId },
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
        },
      }],
      { returnDocument: 'after', updatePipeline: true },
    );
    if (!payment) throw new BadRequestException('refund_exceeds_paid');
    if (isSandbox) return { ok: true, sandbox: true };

    const rollback = async () => {
      await this.paymentModel.updateOne({ moyasar_id: { $eq: moyasarId } }, [{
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
    try {
      const amountHalalas = toHalalas(value);
      // moyasar_id is the invoice; the refund goes to the payment that settled it (recorded by syncPaymentStatus).
      const raw: any = payment.raw_response;
      const settledPaymentId: string = raw?.invoice_id && typeof raw?.id === 'string' ? raw.id : moyasarId;
      // Never repeated: a second POST could refund twice. On a timeout the reservation is rolled back and
      // the payment stays `paid` until syncPaymentStatus reads `refunded` from Moyasar, so check it before asking again.
      const resp = await timedFetch(`${this.baseUrl}/payments/${encodeURIComponent(settledPaymentId)}/refund`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ amount: amountHalalas }),
      }, { label: 'moyasar.refund', timeoutCode: 'refund_gateway_timeout' });
      const data: any = await resp.json();
      if (!resp.ok) throw new BadRequestException(data?.message || 'refund_failed');

      await emitDurable(this.durable, this.events, 'payment.refund', {
        actor_id: 'admin', transaction_id: payment.moyasar_id,
        booking_id: payment.booking_id, booking_kind: payment.booking_kind,
        patient_id: payment.patient_id, amount: value,
      }, `payment.refund:moyasar:${payment.moyasar_id}:${payment.refunded_amount}`);

      return { ok: true, refund: data };
    } catch (e: any) {
      await rollback();
      this.logger.error('Refund error', e?.message);
      if (e instanceof GatewayTimeoutException) throw e;
      throw new BadRequestException(e?.message || 'refund_failed');
    }
  }

  private assertMoyasarId(id: string): void {
    if (typeof id !== 'string' || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) {
      throw new BadRequestException('invalid_moyasar_payment_id');
    }
  }

  /** Verify Moyasar webhook HMAC-SHA256 signature.
   *  F60: the signature is required in EVERY environment. A missing secret used
   *  to be accepted outside production, which meant a staging deployment with
   *  no secret set would accept forged payment webhooks and could mark an
   *  order paid. A webhook that cannot be authenticated is never trusted. */
  verifyWebhookSignature(payload: string, signature?: string): boolean {
    const secret = process.env.MOYASAR_WEBHOOK_SECRET || '';
    if (!secret) {
      this.logger.error('MOYASAR_WEBHOOK_SECRET is not set — rejecting webhook (fail-closed)');
      return false;
    }
    if (!signature) return false;
    const hmac = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    try {
      const a = Buffer.from(hmac, 'hex');
      const b = Buffer.from(signature, 'hex');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  /** Process an inbound Moyasar webhook event */
  async handleWebhook(payload: any, signature?: string, rawBody?: string): Promise<{ ok: boolean }> {
    // S-5: Moyasar documents no signature header — the body secret_token is the
    // proof. The older HMAC path still works. Anything with neither is refused.
    const raw = rawBody ?? JSON.stringify(payload ?? {});
    if (!isMoyasarWebhookAuthenticated(payload, signature, raw)) {
      throw new BadRequestException('invalid_signature');
    }
    // The native Moyasar body nests the payment in `data` (its top-level id is the event id); the
    // older shape sends the payment object itself as the body.
    const moyasarId: string | undefined = payload?.data?.id ?? payload?.id;
    if (moyasarId) {
      await this.syncPaymentStatus(moyasarId);
    }
    // S-5: this legacy receiver and the canonical /payments/webhook/moyasar must
    // agree on what "paid" means, so a valid webhook settles the canonical
    // transaction here too (amount and currency re-checked from the gateway).
    if (this.payments) {
      await this.payments.handleWebhook('moyasar', payload, signature, raw);
    }
    return { ok: true };
  }

  /** Look up a stored payment by its Moyasar id (no gateway call). */
  async findByMoyasarId(moyasarId: string): Promise<MoyasarPayment | null> {
    this.assertMoyasarId(moyasarId);
    return this.paymentModel.findOne({ moyasar_id: { $eq: moyasarId } }, { _id: 0, __v: 0, raw_response: 0 }).lean();
  }

  /** Get all payments for a specific booking */
  async getPaymentsByBooking(bookingId: string): Promise<MoyasarPayment[]> {
    return this.paymentModel
      .find({ booking_id: bookingId }, { _id: 0, __v: 0, raw_response: 0 })
      .sort({ createdAt: -1 })
      .lean();
  }

  /** Get paginated payment history for a patient */
  async getPaymentsByUser(
    patientId: string,
    page = 1,
    limit = 20,
  ): Promise<{ payments: MoyasarPayment[]; total: number; page: number; limit: number }> {
    const filter = { patient_id: patientId };
    const [total, payments] = await Promise.all([
      this.paymentModel.countDocuments(filter),
      this.paymentModel
        .find(filter, { _id: 0, __v: 0, raw_response: 0 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);
    return { payments, total, page, limit };
  }
}

// ── Controller ────────────────────────────────────────────────────────────────

/** Client-facing view of a Moyasar payment: the raw gateway response stays server-side. */
function publicPayment(p: any): any {
  if (!p) return p;
  const o = typeof p.toObject === 'function' ? p.toObject() : { ...p };
  delete o.raw_response;
  delete o._id;
  delete o.__v;
  return o;
}

@Controller('moyasar')
@SelfService()
export class MoyasarController {
  constructor(private readonly svc: MoyasarService) {}

  /** Initiate a new payment for a booking */
  @Post('payments')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(IdempotencyInterceptor)
  createPayment(
    @CurrentUser() user: any,
    @Body()
    body: CreateMoyasarPaymentDto,
  ) {
    return this.svc.createPayment({
      bookingId: body.booking_id,
      bookingKind: body.booking_kind,
      patientId: user.id,
      amount: body.amount,
      description: body.description,
      callbackUrl: body.callback_url,
    }).then(publicPayment);
  }

  /** Retrieve all payments linked to a booking (owner or admin only) */
  @Get('payments/booking/:bookingId')
  @UseGuards(JwtAuthGuard)
  async getByBooking(@CurrentUser() user: any, @Param('bookingId') bookingId: string) {
    const payments = await this.svc.getPaymentsByBooking(bookingId);
    if (user.role !== 'admin' && payments.some((p: any) => !p.patient_id || p.patient_id !== user.id)) {   // a payment with no owner is not anybody's to read
      throw new ForbiddenException('not_your_booking');
    }
    return payments;
  }

  /** Retrieve the authenticated patient's payment history */
  @Get('payments/me')
  @UseGuards(JwtAuthGuard)
  getMyPayments(@CurrentUser() user: any) {
    return this.svc.getPaymentsByUser(user.id);
  }

  /** Pull the latest status from Moyasar and persist it */
  @Get('payments/sync/:moyasarId')
  @UseGuards(JwtAuthGuard)
  async syncStatus(@CurrentUser() user: any, @Param('moyasarId') id: string) {
    // Owner check before contacting Moyasar: any signed-in user could otherwise
    // read (and trigger a write of) another patient's payment by id.
    const existing = await this.svc.findByMoyasarId(id);
    if (!existing) throw new NotFoundException('payment_not_found');
    if (user?.role !== 'admin' && existing.patient_id !== user?.id) {
      throw new ForbiddenException('not_your_payment');
    }
    const synced = await this.svc.syncPaymentStatus(id);
    return publicPayment(synced);
  }

  /**
   * Refund a payment (full or partial) — ADMIN ONLY.
   * E1-F3: previously any authenticated user (incl. patients) could refund
   * any payment by id. Patients must use POST /refunds/request (approval flow).
   */
  @RequirePermissions(Permission.ORDER_REFUND)
  @StepUp()
  @Post('payments/:moyasarId/refund')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.ADMIN)
  refund(
    @Param('moyasarId') id: string,
    @Body() body: RefundDto,
  ) {
    return this.svc.refundPayment(id, body.amount);
  }

  /** Moyasar webhook receiver (public — body secret_token or HMAC signature, fail-closed) */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(@Body() body: Record<string, unknown>, @Headers('x-moyasar-signature') signature: string, @Req() req: any) {
    const rawBody = req?.rawBody || JSON.stringify(body);
    return this.svc.handleWebhook(body, signature, rawBody);
  }

  /**
   * Moyasar redirect callback after the hosted checkout.
   *
   * F60-b: this used to answer `{ ok: true }` and nothing else, so a card payment
   * the patient completed only reached the platform when the app later polled
   * /payments/sync. If the patient never returned to the app, the order stayed
   * pending forever even though the money moved. The callback now reconciles the
   * payment with the gateway before responding, then redirects the patient to a
   * real result page carrying the status.
   */
  @Public()
  @Get('callback')
  async callback(@Query('id') moyasarId?: string, @Query('status') status?: string, @Res() res?: Response) {
    // Reconcile with the gateway: a hosted page can be abandoned, so trust the
    // provider's view of the payment, not the query string the browser sent.
    const synced = moyasarId ? await this.svc.syncPaymentStatus(moyasarId).catch(() => null) : null;
    // An id we do not hold (or no id) gets "pending", never the status the browser sent: a forged link must not draw "paid" on the result page.
    // The result screens verify with the server by id, so a genuine return still lands on its real state.
    void status;
    const settled = String(synced?.status || 'pending');
    // The patient lands back in the app: hand them a real result page, not JSON.
    const target = process.env.PAYMENT_RESULT_URL || 'https://nabd.plus/payments/result';
    const back = `${target}?status=${encodeURIComponent(settled)}${moyasarId ? `&id=${encodeURIComponent(moyasarId)}` : ''}`;
    if (res && typeof res.redirect === 'function') return res.redirect(back);
    return { ok: true, status: settled, moyasar_id: moyasarId, redirect: back };
  }
}

// ── Module ────────────────────────────────────────────────────────────────────

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MoyasarPayment.name, schema: MoyasarPaymentSchema },
    ]),
    PaymentsModule,
  ],
  controllers: [MoyasarController],
  providers: [MoyasarService],
  exports: [MoyasarService],
})
export class MoyasarModule {}
