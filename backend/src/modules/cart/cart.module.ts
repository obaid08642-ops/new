import { Module, Controller, Get, Post, Patch, Delete, Body, Param, UseGuards, Injectable, BadRequestException, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { RequireIdempotency } from '../../common/idempotency.interceptor';
import { Model } from 'mongoose';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { JwtAuthGuard, CurrentUser, SelfService } from '../../common/auth.guard';
import { Prescription, PrescriptionSchema } from '../../schemas/prescription.schema';
import { Medicine, MedicineSchema } from '../../schemas/medicine.schema';
import { publicMedicineFilter } from '../medicines/public-medicine-filter';
import { PrescriptionState } from '../../common/enums';
import { OrdersModule } from '../orders/orders.module';
import { OrdersService } from '../orders/orders.service';
import { UsersModule } from '../users/users.module';
import { UsersService } from '../users/users.service';
import { ProductRankingEventService } from '../product-ranking/product-ranking-event.service';
import { CatalogueRankingService } from '../catalogue-ranking/catalogue-ranking.service';
import { AddContractItemDto, UpdateContractItemDto, UpdDto, ClrDto, CheckoutDto } from './cart.dto';
import { CatalogueRegistrationService } from '../markets/catalogue/catalogue-registration.service';
import { effectiveRequiresPrescription } from '../markets/catalogue/catalogue-rx';
import { currentMarketContext } from '../markets/market-context';
import { MarketsModule } from '../markets/markets.module';

export type CartLineKind = 'lab' | 'radiology' | 'pharmacy' | 'doctor' | 'home_care';

@Schema({ timestamps: true, collection: 'unified_carts' })
export class UnifiedCart extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, unique: true, index: true }) patient_id: string;
  @Prop({ type: [Object], default: [] }) lines: Array<{
    line_id: string;
    kind: CartLineKind;
    service_id: string;
    name_ar: string;
    name_en?: string;
    price: number;
    qty: number;
    payment_method?: 'cash' | 'insurance';
    insurance_provider?: string;
    home_visit?: boolean;
    notes?: string;
    meta?: any;
  }>;
  @Prop({ default: 0 }) home_visit_fee: number;
  @Prop() last_action?: string;
}
export const UnifiedCartSchema = SchemaFactory.createForClass(UnifiedCart);

@Injectable()
export class CartService {
  constructor(
    @InjectModel('UnifiedCart') private model: Model<UnifiedCart>,
    @InjectModel(Medicine.name) private medicines: Model<Medicine>,
    private readonly orders: OrdersService,
    private readonly users: UsersService,
    @Optional() private readonly rankingEvents?: ProductRankingEventService,
    @Optional() private readonly catalogueRanking?: CatalogueRankingService,
    @Optional() private readonly catalogueRegs?: CatalogueRegistrationService,
  ) {}

  private async ensureCart(patient_id: string) {
    let c = await this.model.findOne({ patient_id });
    if (!c) c = await this.model.create({ patient_id, lines: [] });
    return c;
  }

  async get(user: any) {
    const c = await this.ensureCart(user.id);
    return this.summarize(c);
  }

  summarize(c: any) {
    const obj = c.toObject ? c.toObject() : c;
    const groups: Record<string, any> = {};
    for (const l of obj.lines || []) {
      groups[l.kind] = groups[l.kind] || { kind: l.kind, items: [], subtotal: 0, count: 0 };
      groups[l.kind].items.push(l);
      groups[l.kind].subtotal += (l.price || 0) * (l.qty || 1);
      groups[l.kind].count += l.qty || 1;
    }
    const subtotal = Object.values(groups).reduce((s: number, g: any) => s + g.subtotal, 0);
    const home_visit_fee = (obj.lines || []).some((l: any) => l.home_visit) ? 50 : 0;
    const total = subtotal + home_visit_fee;
    return { ...obj, groups: Object.values(groups), subtotal, home_visit_fee, total };
  }

  async addLine(user: any, line: any) {
    if (!line.service_id || !line.name_ar || !line.kind) throw new BadRequestException('invalid_line');
    const c = await this.ensureCart(user.id);
    const existing = c.lines.find((l: any) => l.service_id === line.service_id && l.kind === line.kind);
    if (existing) {
      existing.qty = (existing.qty || 1) + (line.qty || 1);
    } else {
      c.lines.push({
        line_id: uuidv4(),
        kind: line.kind,
        service_id: line.service_id,
        name_ar: line.name_ar,
        name_en: line.name_en,
        price: Number(line.price) || 0,
        qty: line.qty || 1,
        payment_method: line.payment_method || 'cash',
        insurance_provider: line.insurance_provider,
        home_visit: !!line.home_visit,
        notes: line.notes,
        meta: line.meta,
      });
    }
    c.last_action = 'add';
    await c.save();

    // labs, scans and nursing services count toward their own popularity ranking (the server counts it; nothing about the patient is kept)
    const rankedVertical = ({ lab: 'lab', radiology: 'radiology', home_care: 'nursing' } as Record<string, 'lab' | 'radiology' | 'nursing'>)[String(line.kind)];
    if (rankedVertical && line.service_id && this.catalogueRanking) void this.catalogueRanking.recordCartAdd(rankedVertical, String(line.service_id));

    if (line.kind === 'pharmacy' && line.service_id && this.rankingEvents) {
      this.rankingEvents.recordEvent({
        eventType: 'product_added_to_cart',
        drugId: line.service_id,
        quantity: line.qty || 1,
        userId: user?.id,
      }).catch(() => {});
    }

    return this.summarize(c);
  }

  /** Contract-facing pharmacy item path. Server resolves medicine identity, name, and price. */
  async addContractItem(user: any, body: { medicine_id?: string; manual_name?: string; quantity?: number }) {
    const quantity = Number(body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new BadRequestException('invalid_quantity');
    const medicineId = String(body?.medicine_id || '').trim();
    const manualName = String(body?.manual_name || '').trim();
    if ((medicineId && manualName) || (!medicineId && !manualName)) throw new BadRequestException('medicine_id_or_manual_name_required');
    if (medicineId) {
      // Only a public (medically approved) catalogue item can be added; anything else is not found.
      const medicine: any = await this.medicines.findOne({ ...publicMedicineFilter(), id: medicineId }).lean();
      if (!medicine) throw new NotFoundException('medicine_not_found');
      // FP-A-54: the request market's own Rx classification (registration override) wins over the concept's
      // global flag, so the checkout refusal below judges the line by the market it is sold in. No context or
      // no registration service wired keeps the concept flag exactly as before.
      let requiresPrescription = Boolean(medicine.requires_prescription);
      const ctx = currentMarketContext();
      if (ctx && this.catalogueRegs) {
        const overrides = await this.catalogueRegs.rxOverrides(ctx.market_id, [medicine.id]);
        requiresPrescription = effectiveRequiresPrescription(medicine.requires_prescription, overrides.get(String(medicine.id)));
      }
      return this.addLine(user, {
        kind: 'pharmacy', service_id: medicine.id, name_ar: medicine.name_ar,
        name_en: medicine.name_en, price: Number(medicine.price || 0), qty: quantity,
        meta: { source: 'catalog', requires_prescription: requiresPrescription },
      });
    }
    if (manualName.length > 160) throw new BadRequestException('invalid_manual_name');
    return this.addLine(user, {
      kind: 'pharmacy', service_id: `manual:${uuidv4()}`, name_ar: manualName,
      price: 0, qty: quantity, meta: { source: 'patient_manual', review_status: 'PENDING_REVIEW' },
    });
  }

  async updateLine(user: any, line_id: string, patch: any) {
    const c = await this.ensureCart(user.id);
    const idx = c.lines.findIndex((l: any) => l.line_id === line_id);
    if (idx < 0) throw new NotFoundException();
    const allowed = ['qty', 'payment_method', 'insurance_provider', 'home_visit', 'notes'];
    for (const k of allowed) if (patch[k] !== undefined) (c.lines[idx] as any)[k] = patch[k];
    if (patch.qty !== undefined && patch.qty <= 0) c.lines.splice(idx, 1);
    c.markModified('lines');
    c.last_action = 'update';
    await c.save();
    return this.summarize(c);
  }

  async removeLine(user: any, line_id: string) {
    const c = await this.ensureCart(user.id);
    c.lines = c.lines.filter((l: any) => l.line_id !== line_id);
    c.last_action = 'remove';
    await c.save();
    return this.summarize(c);
  }

  async clear(user: any, kind?: string) {
    const c = await this.ensureCart(user.id);
    c.lines = kind ? c.lines.filter((l: any) => l.kind !== kind) : [];
    c.last_action = 'clear';
    await c.save();
    return this.summarize(c);
  }

  /** Returns lines grouped by kind so caller can dispatch to each domain checkout endpoint. */
  async prepareCheckout(user: any) {
    const c = await this.ensureCart(user.id);
    return this.summarize(c);
  }

  /**
   * Contract-facing pharmacy checkout.  It deliberately accepts only cash
   * until a server-side payment-method resolver is available: an arbitrary
   * payment_method_id must never be converted to a paid order locally.
   */
  async checkoutContract(user: any, body: { refund_policy_accepted?: boolean; refund_policy_hash?: string; address_id?: string; payment_method_id?: string; cash?: boolean; coupon_code?: string; prescription_media_ids?: string[] }) {
    const addressId = String(body?.address_id || '').trim();
    if (!addressId) throw new BadRequestException('address_id_required');
    const requestedPayment = String(body?.payment_method_id || 'cash');
    if (requestedPayment !== 'cash') throw new BadRequestException('payment_method_not_supported');
    if (Array.isArray(body?.prescription_media_ids) && body.prescription_media_ids.length > 0) {
      throw new BadRequestException('prescription_media_not_supported');
    }

    const cart = await this.ensureCart(user.id);
    const lines = (cart.lines || []).filter((line: any) => line.kind === 'pharmacy');
    if (!lines.length) throw new BadRequestException('pharmacy_cart_empty');
    if ((cart.lines || []).some((line: any) => line.kind !== 'pharmacy')) {
      throw new BadRequestException('checkout_contains_unsupported_items');
    }
    // Genius SFDA enforcement: block any Rx medicine without doctor-verified prescription
    const hasRx = lines.some((l: any) => l.meta?.requires_prescription === true);
    if (hasRx) throw new BadRequestException('prescription_required_for_rx_medicines_use_doctor_prescription_flow');

    const profile: any = await this.users.getPatientProfile(user.id);
    const address = (profile?.addresses || []).find((entry: any) => String(entry?.id) === addressId);
    if (!address) throw new NotFoundException('address_not_found');
    if (!Number.isFinite(Number(address.lat)) || !Number.isFinite(Number(address.lng))) {
      throw new BadRequestException('address_coordinates_required');
    }

    const created: any = await this.orders.create(user, {
      items: lines.map((line: any) => line.meta?.source === 'patient_manual'
        ? { name_ar: line.name_ar, name_en: line.name_en, qty: line.qty }
        : { medicine_id: line.service_id, qty: line.qty }),
      delivery_address: { lat: Number(address.lat), lng: Number(address.lng), address: address.street || '', district: '', city: address.city || '' },
      payment_method: 'cash',
      coupon_code: body?.coupon_code,
      refund_policy_accepted: body?.refund_policy_accepted, refund_policy_hash: body?.refund_policy_hash,
    });

    cart.lines = [];
    cart.last_action = 'checkout';
    await cart.save();
    return { order_id: created.id, status: created.state, total: created.total };
  }
}

@Controller('cart')
@SelfService()
@UseGuards(JwtAuthGuard)
export class CartController {
  constructor(
    private svc: CartService,
    @InjectModel(Prescription.name) private prescriptions: Model<any>,
  ) {}
  @Get('') get(@CurrentUser() u: any) { return this.svc.get(u); }
  @Post('items') @RequireIdempotency()
  addContractItem(@Body() b: AddContractItemDto, @CurrentUser() u: any) { return this.svc.addContractItem(u, b); }
  @Patch('items/:lineId') @RequireIdempotency()
  updateContractItem(@Param('lineId') id: string, @Body() b: UpdateContractItemDto, @CurrentUser() u: any) { return this.svc.updateLine(u, id, { qty: b?.quantity }); }
  @Delete('items/:lineId') @RequireIdempotency()
  removeContractItem(@Param('lineId') id: string, @CurrentUser() u: any) { return this.svc.removeLine(u, id); }
  // F-6: POST /cart/lines is RETIRED. It fed svc.addLine the raw client body,
  // so a caller set its own price/name and — worse — meta.requires_prescription
  // on a pharmacy line, while the contract path (POST /cart/items →
  // addContractItem) resolves identity, price and the Rx flag server-side.
  // No in-repo client called the legacy route (patient-web's BFF allowlist
  // already refuses /cart/lines). addLine stays as the internal sink for the
  // contract path only; PATCH/DELETE /cart/lines/:lineId stay because
  // updateLine whitelists qty/payment fields and never touches price.
  @Patch('lines/:lineId') upd(@Param('lineId') id: string, @Body() b: UpdDto, @CurrentUser() u: any) { return this.svc.updateLine(u, id, b); }
  @Delete('lines/:lineId') rm(@Param('lineId') id: string, @CurrentUser() u: any) { return this.svc.removeLine(u, id); }
  @Post('clear') clr(@Body() b: ClrDto, @CurrentUser() u: any) { return this.svc.clear(u, b?.kind); }
  @Post('checkout') @RequireIdempotency()
  checkout(@Body() b: CheckoutDto, @CurrentUser() u: any) { return this.svc.checkoutContract(u, b); }
  @Get('checkout') chk(@CurrentUser() u: any) { return this.svc.prepareCheckout(u); }
  @Get('prescription')
  async prescription(@CurrentUser() u: any) {
    const prescription: any = await this.prescriptions.findOne({
      patient_id: u.id,
      state: { $nin: [PrescriptionState.DISPENSED, PrescriptionState.ARCHIVED] },
    }).sort({ createdAt: -1 }).lean();
    if (!prescription) return { prescription_id: null, medications: [] };
    return {
      prescription_id: prescription.id,
      date: prescription.createdAt || null,
      medications: (prescription.items || []).map((item: any) => ({
        id: item.substituted_to_medicine_id || item.medicine_id || null,
        name: item.medicine_name_ar || item.medicine_name_en || '',
        dose: item.dose || null,
        qty: item.quantity || 1,
        requiresRx: true,
        is_manual_entry: Boolean(item.is_manual_entry),
      })).filter((item: any) => item.name),
    };
  }
}

@Module({
  imports: [OrdersModule, UsersModule, MarketsModule, MongooseModule.forFeature([
    { name: 'UnifiedCart', schema: UnifiedCartSchema },
    { name: Prescription.name, schema: PrescriptionSchema },
    { name: Medicine.name, schema: MedicineSchema },
  ])],
  controllers: [CartController],
  providers: [CartService],
  exports: [CartService],
})
export class CartModule {}
