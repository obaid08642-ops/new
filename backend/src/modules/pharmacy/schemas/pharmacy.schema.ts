/**
 * Phase 2A — Pharmacy Domain Schemas
 * ----------------------------------------------------------------
 * All new collections are namespaced under `pharmacy_*`. No breaking
 * changes to existing Phase 1B/1C schemas. The pre-existing
 * `provider_capabilities_pharmacy` collection (PharmacyInventoryItem)
 * remains the source of truth for stock per pharmacy.
 */
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { InsuranceDetails, InsuranceDetailsSchema } from '../../../schemas/insurance.schema';
import { DEFAULT_CURRENCY } from '../../../common/market-defaults';

// ============ ORDER STATES ============
export enum PharmacyOrderState {
  DRAFT = 'draft',
  INTAKE_PROCESSING = 'intake_processing',
  READY_FOR_SPLIT = 'ready_for_split',
  // Phase 2A-rework: broadcast-first flow
  BROADCASTING = 'broadcasting',                    // round in flight, awaiting "I Have All"
  AWAITING_FULL_ACCEPTANCE = 'awaiting_full_acceptance', // some partials in, still expanding
  NEGOTIATING_SUBSTITUTES = 'negotiating_substitutes',   // chat phase for missing items
  ALLOCATING = 'allocating',
  PARTIALLY_ALLOCATED = 'partially_allocated',
  FULLY_ALLOCATED = 'fully_allocated',
  OFFER_SELECTION_PENDING = 'offer_selection_pending',
  CASH_CARD_PAYMENT_PENDING = 'cash_card_payment_pending',
  COD_DUE_ON_DELIVERY = 'cod_due_on_delivery',
  INSURANCE_DECISION_PENDING = 'insurance_decision_pending',
  WAITING_COPAY = 'waiting_copay',
  MANUAL_REVIEW = 'manual_review',
  CONFIRMED = 'confirmed',
  IN_FULFILLMENT = 'in_fulfillment',
  OUT_FOR_DELIVERY = 'out_for_delivery',
  DELIVERED = 'delivered',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

export enum PharmacyAllocationState {
  PENDING_REVIEW = 'pending_review',
  PARTIALLY_CONFIRMED = 'partially_confirmed',
  CONFIRMED = 'confirmed',
  PREPARING = 'preparing',
  READY_FOR_PICKUP = 'ready_for_pickup',
  OUT_FOR_DELIVERY = 'out_for_delivery',
  DELIVERED = 'delivered',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

export enum PrescriptionIntakeState {
  QUEUED = 'queued',
  PROCESSING = 'processing',
  PARSED = 'parsed',
  FAILED = 'failed',
  MANUAL_REVIEW = 'manual_review',
  COMPLETED = 'completed',
}

export enum AllocationItemAction {
  AVAILABLE = 'available',
  SUBSTITUTE = 'substitute',
  UNAVAILABLE = 'unavailable',
}

// Item-level match status on the master order
export enum OrderItemMatchStatus {
  UNRESOLVED = 'unresolved',
  MATCHED = 'matched',
  MANUAL = 'manual',
}

// ============ STATE TRANSITION TABLES (enforced by services) ============
export const ORDER_TRANSITIONS: Record<PharmacyOrderState, PharmacyOrderState[]> = {
  [PharmacyOrderState.DRAFT]: [PharmacyOrderState.INTAKE_PROCESSING, PharmacyOrderState.READY_FOR_SPLIT, PharmacyOrderState.BROADCASTING, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.INTAKE_PROCESSING]: [PharmacyOrderState.READY_FOR_SPLIT, PharmacyOrderState.BROADCASTING, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.READY_FOR_SPLIT]: [PharmacyOrderState.BROADCASTING, PharmacyOrderState.ALLOCATING, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.BROADCASTING]: [PharmacyOrderState.AWAITING_FULL_ACCEPTANCE, PharmacyOrderState.OFFER_SELECTION_PENDING, PharmacyOrderState.ALLOCATING, PharmacyOrderState.NEGOTIATING_SUBSTITUTES, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.AWAITING_FULL_ACCEPTANCE]: [PharmacyOrderState.BROADCASTING, PharmacyOrderState.OFFER_SELECTION_PENDING, PharmacyOrderState.ALLOCATING, PharmacyOrderState.NEGOTIATING_SUBSTITUTES, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.NEGOTIATING_SUBSTITUTES]: [PharmacyOrderState.ALLOCATING, PharmacyOrderState.PARTIALLY_ALLOCATED, PharmacyOrderState.FULLY_ALLOCATED, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.ALLOCATING]: [PharmacyOrderState.PARTIALLY_ALLOCATED, PharmacyOrderState.FULLY_ALLOCATED, PharmacyOrderState.NEGOTIATING_SUBSTITUTES, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.PARTIALLY_ALLOCATED]: [PharmacyOrderState.FULLY_ALLOCATED, PharmacyOrderState.NEGOTIATING_SUBSTITUTES, PharmacyOrderState.CONFIRMED, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.FULLY_ALLOCATED]: [PharmacyOrderState.OFFER_SELECTION_PENDING, PharmacyOrderState.CONFIRMED, PharmacyOrderState.MANUAL_REVIEW, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.OFFER_SELECTION_PENDING]: [PharmacyOrderState.CASH_CARD_PAYMENT_PENDING, PharmacyOrderState.COD_DUE_ON_DELIVERY, PharmacyOrderState.INSURANCE_DECISION_PENDING, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.CASH_CARD_PAYMENT_PENDING]: [PharmacyOrderState.CONFIRMED, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.COD_DUE_ON_DELIVERY]: [PharmacyOrderState.CONFIRMED, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.INSURANCE_DECISION_PENDING]: [PharmacyOrderState.WAITING_COPAY, PharmacyOrderState.CONFIRMED, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.WAITING_COPAY]: [PharmacyOrderState.CONFIRMED, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.MANUAL_REVIEW]: [PharmacyOrderState.READY_FOR_SPLIT, PharmacyOrderState.BROADCASTING, PharmacyOrderState.CANCELLED, PharmacyOrderState.CONFIRMED],
  [PharmacyOrderState.CONFIRMED]: [PharmacyOrderState.IN_FULFILLMENT, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.IN_FULFILLMENT]: [PharmacyOrderState.OUT_FOR_DELIVERY, PharmacyOrderState.DELIVERED, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.OUT_FOR_DELIVERY]: [PharmacyOrderState.DELIVERED, PharmacyOrderState.CANCELLED],
  [PharmacyOrderState.DELIVERED]: [PharmacyOrderState.COMPLETED],
  [PharmacyOrderState.COMPLETED]: [],
  [PharmacyOrderState.CANCELLED]: [],
};

export const ALLOCATION_TRANSITIONS: Record<PharmacyAllocationState, PharmacyAllocationState[]> = {
  [PharmacyAllocationState.PENDING_REVIEW]: [PharmacyAllocationState.PARTIALLY_CONFIRMED, PharmacyAllocationState.CONFIRMED, PharmacyAllocationState.REJECTED, PharmacyAllocationState.CANCELLED, PharmacyAllocationState.EXPIRED],
  [PharmacyAllocationState.PARTIALLY_CONFIRMED]: [PharmacyAllocationState.CONFIRMED, PharmacyAllocationState.REJECTED, PharmacyAllocationState.CANCELLED],
  [PharmacyAllocationState.CONFIRMED]: [PharmacyAllocationState.PREPARING, PharmacyAllocationState.CANCELLED],
  [PharmacyAllocationState.PREPARING]: [PharmacyAllocationState.READY_FOR_PICKUP, PharmacyAllocationState.CANCELLED],
  [PharmacyAllocationState.READY_FOR_PICKUP]: [PharmacyAllocationState.OUT_FOR_DELIVERY, PharmacyAllocationState.DELIVERED, PharmacyAllocationState.CANCELLED],
  [PharmacyAllocationState.OUT_FOR_DELIVERY]: [PharmacyAllocationState.DELIVERED, PharmacyAllocationState.CANCELLED],
  [PharmacyAllocationState.DELIVERED]: [],
  [PharmacyAllocationState.REJECTED]: [],
  [PharmacyAllocationState.CANCELLED]: [],
  [PharmacyAllocationState.EXPIRED]: [],
};

// ============ PHARMACY ORDER (master) ============
@Schema({ timestamps: true, collection: 'pharmacy_orders' })
export class PharmacyOrder extends Document {
  // Written by the services but previously undeclared: strict mode silently dropped these (tools/audit/schemadrift.js).
  @Prop() payment_method?: string;                 // cash | cod | card | insurance (offer selection / COD)
  @Prop() payment_status?: string;                 // paid | refunded | partially_refunded | covered_by_insurance
  @Prop() refund_status?: string;
  @Prop() coverage_mode?: string;                  // cash | insurance
  @Prop() quote_accepted_at?: Date;                // patient accepted the final quote
  @Prop() final_quote_idempotency_key?: string;
  @Prop() cod_registered_at?: Date;
  @Prop() cod_idempotency_key?: string;
  @Prop({ type: Object }) insurance_decision?: Record<string, any>;
  @Prop() insurance_rejection_cancellation_key?: string;
  @Prop({ type: Object }) delivery?: { method?: string; courier_name?: string; courier_phone?: string; courier_vehicle?: string; courier_eta?: Date; dispatched_at?: Date; delivered_at?: Date };
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) patient_account_id: string;
  @Prop({ required: true, default: PharmacyOrderState.DRAFT, enum: Object.values(PharmacyOrderState), index: true }) status: PharmacyOrderState;
  @Prop() intake_id?: string;

  // Items embedded as full objects (denormalized for atomic reads).
  @Prop({ type: [Object], default: [] }) items: Array<{
    id: string;
    raw_name: string;
    name_ar?: string;
    name_en?: string;
    generic_name?: string;
    dosage?: string;
    form?: string;
    frequency?: string;
    duration?: string;
    qty: number;
    match_status: OrderItemMatchStatus;
    matched_sku?: string;
    matched_inventory_id?: string;
    unit_price?: number;
    confidence?: number;
    substituted_from?: string;
    intake_source?: 'ocr' | 'voice' | 'text' | 'manual';
    notes?: string;
    /** Journeys 74: the patient's photo of the box (manual request). */
    photo_uri?: string;
  }>;

  @Prop({ type: Object }) delivery_address?: {
    city?: string; district?: string; street?: string; short_address?: string;
    geo?: { lat: number; lng: number }; notes?: string;
  };
  @Prop() patient_notes?: string;
  @Prop() prescription_id?: string;
  /** Owner decision 1: the family member this is for; the booker (patient_id) is unchanged. Absent = for the booker. */
  @Prop({ type: String, required: false, index: true }) family_member_id?: string;
  /** The refund policy the patient agreed to before paying (common/refund-policy-acceptance.ts): the tick, its time and the policy version. */
  @Prop({ type: Object, required: false }) refund_policy_acceptance?: { accepted: boolean; at: Date; version: string; hash?: string; service?: string };
  /** P17-17.5: UTM campaign attribution (utm_source/medium/campaign/term/content). */
  @Prop({ type: Object, required: false }) attribution?: Record<string, string>;
  @Prop({ type: Object }) manual_request?: { name?: string; details?: string | null; qty?: number; photo_uri?: string };
  /** F73: draft fulfillment + payment mode. */
  @Prop({ type: String, enum: ['delivery', 'pickup'], default: 'delivery' }) fulfillment?: 'delivery' | 'pickup';
  /** The delivery fee source of the chosen offer (delivery_mode is declared below, F's). */
  @Prop({ type: String, default: null }) delivery_fee_source?: string | null;
  /** The earlier order a patient's "refill" repeats (set on the new draft by PharmacyRefillService). */
  @Prop({ type: String }) refill_of?: string;
  @Prop({ type: String, enum: ['cash', 'insurance'], default: 'cash' }) payment_mode?: 'cash' | 'insurance';
  @Prop() insurance_policy_id?: string;
  @Prop() delivery_address_id?: string;
  @Prop({ type: [Object], default: [] }) prescription_attachments?: Array<{
    type: 'image' | 'pdf' | 'voice' | 'text';
    uri?: string; base64?: string; intake_id?: string;
  }>;

  @Prop({ type: Object, default: { subtotal: 0, delivery_fee: 0, total: 0, currency: DEFAULT_CURRENCY } })
  totals: { subtotal: number; delivery_fee: number; total: number; currency: string };

  // Pricing breakdown
  @Prop({ default: 0 }) service_fee: number;
  @Prop({ default: 0 }) home_visit_fee: number;
  @Prop({ default: 0 }) transportation_fee: number;
  @Prop({ default: 0 }) total_price: number;

  @Prop({ type: InsuranceDetailsSchema }) insurance_details?: InsuranceDetails;

  /** Provider-submitted basket (Blueprint V1.2 flow) with quoted prices */
  @Prop({ type: [Object], default: [] }) pharmacy_basket?: Array<any>;
  /** Insurance evaluation outcome recorded by the provider (approved/rejected/partial + copay) */
  @Prop() insurance_status?: string;
  @Prop({ default: 0 }) copay?: number;
  @Prop({ type: Object }) insurance_evaluation?: any;

  @Prop({ type: [String], default: [], index: true }) allocations: string[];
  @Prop({ default: 0 }) splits_count: number;
  @Prop({ default: 'single', enum: ['single', 'multi'] }) split_strategy: 'single' | 'multi';

  @Prop() scheduled_at?: Date;
  // Immutable reference to the offer chosen explicitly by the patient.
  @Prop({ index: true }) selected_offer_id?: string;
  @Prop() selected_offer_version?: number;
  @Prop() selected_allocation_id?: string;
  @Prop() offer_selection_idempotency_key?: string;
  /** who delivers and whose the delivery fee is: 'platform' | 'pharmacy_own', copied from the chosen offer at checkout (common/tax-registration.ts) */
  @Prop({ enum: ['platform', 'pharmacy_own'] }) delivery_mode?: string;
  @Prop({ type: Object }) pricing_snapshot?: { offer_id: string; offer_version: number; totals: { subtotal: number; delivery_fee: number; total: number; currency: string }; captured_at: Date };

  // EXPLAINABILITY: full snapshot of the split decision
  @Prop({ type: Object }) split_decision?: {
    ran_at: Date;
    total_candidates_considered: number;
    candidates_ranked: Array<{
      pharmacy_account_id: string;
      pharmacy_name?: string;
      distance_km?: number;
      coverage_full: number;
      coverage_partial: number;
      total_score: number;
      breakdown: Record<string, number>;
      included: boolean;
      reason_excluded?: string;
    }>;
    rounds: Array<{
      round: number;
      remaining_items_before: number;
      selected_pharmacy_account_id: string;
      items_assigned: string[];
      items_remaining_after: number;
    }>;
    final_uncovered_items: string[];
    splits_count: number;
    notes?: string;
  };

  @Prop({ type: [Object], default: [] }) timeline: Array<{ ts: Date; event: string; by?: string; meta?: any }>;
  @Prop() cancellation_reason?: string;
  /** 22.5 — counts edits after the order was sent to pharmacies (1 = never edited); offers quoted for an older version must be requoted. */
  @Prop({ default: 1 }) edit_revision?: number;
  /** 22.5 — an order split off this one when the chosen pharmacy could not fill everything (and the other way round). */
  @Prop() split_child_order_id?: string;
  /** 22.5 — set by whoever is creating the split order, so only one request does. */
  @Prop() split_claim?: Date;
  @Prop() parent_order_id?: string;
  @Prop() split_from_offer_id?: string;
}
export const PharmacyOrderSchema = SchemaFactory.createForClass(PharmacyOrder);
PharmacyOrderSchema.index({ patient_account_id: 1, status: 1, createdAt: -1 });

// ============ PHARMACY ALLOCATION (per pharmacy sub-order) ============
@Schema({ timestamps: true, collection: 'pharmacy_allocations' })
export class PharmacyAllocation extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) order_id: string;
  @Prop({ required: true, index: true }) pharmacy_account_id: string;
  /** Immutable binding to the quote explicitly selected by the patient. */
  @Prop({ required: true, index: true }) offer_id: string;
  @Prop({ required: true }) offer_version: number;
  @Prop({ required: true, default: PharmacyAllocationState.PENDING_REVIEW, enum: Object.values(PharmacyAllocationState), index: true }) status: PharmacyAllocationState;
  /**
   * Whether this allocation took stock out of the pharmacy inventory. Reservation only happens when the
   * pharmacy has inventory tracking on, so releases must follow this flag (else a cancel adds phantom stock).
   * Cleared once released so a second release path cannot add it back twice.
   */
  @Prop() stock_reserved?: boolean;

  // Item-level decisions taken by the pharmacist.
  @Prop({ type: [Object], default: [] }) items: Array<{
    id: string;
    order_item_id: string;
    action: AllocationItemAction;
    inventory_id?: string;
    sku?: string;
    name?: string;
    qty_requested: number;
    qty_offered: number;
    unit_price?: number;
    substitute_for_sku?: string;
    substitute_reason?: string;
    // P13-R2: a substitute is a patient decision, never automatic. The
    // pharmacist stores a proposal; sku/price/totals change only on accept.
    substitute_status?: 'proposed' | 'accepted' | 'rejected';
    substitute_proposal?: { sku: string; name?: string; unit_price?: number; qty_offered?: number; reason?: string };
    notes?: string;
    updated_at?: Date;
  }>;

  @Prop({ type: Object, default: { subtotal: 0, delivery_fee: 0, total: 0, currency: DEFAULT_CURRENCY } })
  totals: { subtotal: number; delivery_fee: number; total: number; currency: string };

  @Prop() distance_km?: number;

  // Dynamic SLA — based on item count / complexity
  @Prop() estimated_preparation_minutes?: number;
  @Prop() estimated_ready_at?: Date;

  // Pending review timeout (default 12 minutes per spec)
  @Prop() review_expires_at?: Date;

  @Prop({ type: Object }) delivery?: {
    method?: 'pharmacy_delivery' | 'pickup';
    courier_name?: string;
    courier_phone?: string;
    courier_vehicle?: string;
    eta?: Date;
    delivered_at?: Date;
  };

  @Prop({ type: [Object], default: [] }) timeline: Array<{ ts: Date; event: string; by?: string; meta?: any }>;
  @Prop() notes_from_provider?: string;
  @Prop({ type: Object }) match_breakdown?: any; // snapshot from SmartSplit
  @Prop() cancellation_reason?: string;
  @Prop() rejection_reason?: string;
}
export const PharmacyAllocationSchema = SchemaFactory.createForClass(PharmacyAllocation);
PharmacyAllocationSchema.index({ pharmacy_account_id: 1, status: 1, createdAt: -1 });
PharmacyAllocationSchema.index({ order_id: 1, pharmacy_account_id: 1 });

// ============ PRESCRIPTION INTAKE (raw upload + parse result) ============
@Schema({ timestamps: true, collection: 'pharmacy_prescription_intakes' })
export class PrescriptionIntake extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) patient_account_id: string;
  @Prop({ required: true, enum: ['image', 'pdf', 'voice', 'text'] }) type: string;
  @Prop() source_uri?: string;
  @Prop() source_base64?: string;
  @Prop() raw_text?: string;
  @Prop() parser?: string;
  @Prop() parser_provider_used?: string;
  @Prop({ type: [String], default: [] }) parser_attempted: string[];
  @Prop({ required: true, default: PrescriptionIntakeState.QUEUED, enum: Object.values(PrescriptionIntakeState), index: true }) status: PrescriptionIntakeState;
  @Prop({ type: [Object], default: [] }) parsed_items: any[];
  @Prop({ type: [Object], default: [] }) unresolved_items: any[];
  @Prop({ default: 0 }) confidence: number;
  @Prop() error?: string;
  @Prop() processed_at?: Date;
}
export const PrescriptionIntakeSchema = SchemaFactory.createForClass(PrescriptionIntake);
PrescriptionIntakeSchema.index({ patient_account_id: 1, status: 1, createdAt: -1 });

// ============ SUBSTITUTE MAP (generic ↔ brand) ============
@Schema({ timestamps: true, collection: 'pharmacy_substitute_map' })
export class PharmacySubstituteMap extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) brand_sku: string;
  @Prop({ required: true, index: true }) generic_name: string;
  @Prop({ type: [Object], default: [] }) substitute_brands: Array<{ sku: string; name_ar?: string; name_en?: string }>;
  @Prop() dosage?: string;
  @Prop() form?: string;
  @Prop({ default: 'manual', enum: ['manual', 'imported'] }) source: string;
}
export const PharmacySubstituteMapSchema = SchemaFactory.createForClass(PharmacySubstituteMap);
PharmacySubstituteMapSchema.index({ generic_name: 1, dosage: 1 });

// ============ LOW STOCK ALERTS ============
@Schema({ timestamps: true, collection: 'pharmacy_low_stock_alerts' })
export class PharmacyLowStockAlert extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) pharmacy_account_id: string;
  @Prop({ required: true }) inventory_item_id: string;
  @Prop({ required: true }) sku: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: 0 }) current_stock: number;
  @Prop({ default: 0 }) threshold: number;
  @Prop({ default: 'open', enum: ['open', 'acknowledged', 'restocked'], index: true }) status: string;
  @Prop() raised_at?: Date;
  @Prop() resolved_at?: Date;
}
export const PharmacyLowStockAlertSchema = SchemaFactory.createForClass(PharmacyLowStockAlert);
PharmacyLowStockAlertSchema.index({ pharmacy_account_id: 1, status: 1 });

// ============ EXPORT ALL ============
// ============ BROADCAST (Phase 2A-rework: broadcast-first workflow) ============
@Schema({ timestamps: true, collection: 'pharmacy_broadcasts' })
export class PharmacyBroadcast extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, unique: true, index: true }) order_id: string;
  @Prop({ required: true }) patient_account_id: string;
  @Prop({ default: 1 }) current_round: number;
  @Prop({ default: 3 }) current_radius_km: number;
  @Prop({ default: 8 }) max_radius_km: number;
  @Prop({ type: [Number], default: [3, 5, 8] }) round_radii_km: number[];
  @Prop({ default: false }) extended_stage?: boolean;
  /** Set by the expiry command when enough live offers exist (`pharmacy_broadcast_stop_after_offers`): the broadcast no longer widens while they last. */
  @Prop() widening_stopped_at?: Date;
  // Atomic full-acceptance lock: first pharmacy to claim sets this.
  @Prop({ default: 'open', enum: ['open', 'locked', 'fallback_split', 'closed'], index: true }) lock_state: string;
  @Prop() locked_to_pharmacy_account_id?: string;
  @Prop() locked_at?: Date;
  // Per-pharmacy responses keyed by pharmacy_account_id
  @Prop({ type: [Object], default: [] }) responses: Array<{
    pharmacy_account_id: string;
    pharmacy_name?: string;
    distance_km?: number;
    response: 'have_all' | 'partial' | 'declined' | 'no_response';
    items: Array<{
      order_item_id: string;
      have: 'yes' | 'no' | 'alternative';
      qty_available?: number;
      unit_price?: number;
      alternative?: { sku?: string; name?: string; active_ingredient?: string; brand?: string; dosage?: string; form?: string; image_uri?: string; notes?: string };
    }>;
    eta_minutes?: number;
    delivery_fee?: number;
    responded_at: Date;
  }>;
  @Prop({ type: [String], default: [] }) notified_pharmacies: string[];
  /** Absolute persisted deadline for the current round; absent legacy records fail closed. */
  @Prop({ index: true }) round_expires_at?: Date;
  /** Short fencing lease used only by the explicit expiry command; never a scheduler trigger. */
  @Prop({ type: Object }) expiry_claim?: { token: string; claimed_at: Date; lease_expires_at: Date };
  @Prop({ type: [Object], default: [] }) timeline: Array<{ ts: Date; event: string; meta?: any }>;
}
export const PharmacyBroadcastSchema = SchemaFactory.createForClass(PharmacyBroadcast);
PharmacyBroadcastSchema.index({ lock_state: 1, current_round: 1 });
PharmacyBroadcastSchema.index({ lock_state: 1, round_expires_at: 1, id: 1 });

// ============ PROVIDER OFFER (patient selects exactly one submitted quote) ==========
@Schema({ timestamps: true, collection: 'pharmacy_offers' })
export class PharmacyOffer extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) order_id: string;
  @Prop({ required: true, index: true }) broadcast_id: string;
  @Prop({ required: true, index: true }) patient_account_id: string;
  @Prop({ required: true, index: true }) pharmacy_account_id: string;
  @Prop({ required: true, enum: ['draft', 'submitted', 'selected', 'expired', 'cancelled'], default: 'draft', index: true }) status: string;
  @Prop({ required: true, default: 1 }) version: number;
  @Prop({ type: [Object], default: [] }) items: Array<{
    order_item_id: string; action: 'available' | 'unavailable' | 'substitute';
    qty_requested: number; qty_offered: number; inventory_item_id?: string;
    sku?: string; name_ar?: string; name_en?: string; unit_price?: number; currency?: string;
    inventory_price_updated_at?: Date;
    above_catalogue_price?: boolean;
    catalogue_price?: number;
  }>;
  @Prop({ type: Object, required: true }) totals: { subtotal: number; delivery_fee: number; total: number; currency: string };
  @Prop({ maxlength: 500 }) provider_note?: string;
  @Prop({ required: true, index: true }) quote_expires_at: Date;
  @Prop() expired_at?: Date;
  /** 22.5 — the patient edited the order after this quote was made: it is a draft again and must be requoted before it can be chosen. */
  @Prop() requote_required?: boolean;
  /** Short fencing lease used by a durable command when a quote becomes due. */
  @Prop({ type: Object }) expiry_claim?: { token: string; claimed_at: Date; lease_expires_at: Date };
  @Prop() estimated_preparation_minutes?: number;
  /** Server-calculated delivery-policy result; providers cannot set price, ETA, or option. */
  @Prop({ type: Object }) fulfillment?: {
    policy_status: 'configured' | 'unavailable_read_only';
    delivery_option?: 'delivery' | 'pickup' | null;
    eta_minutes?: number | null;
    delivery_fee_source?: string;
    /** Who delivers: the pharmacy's own couriers or the platform (null for pickup). The fee is the one the patient pays. */
    delivery_mode?: 'pharmacy_own' | 'platform' | null;
    delivery_fee?: number;
  };
  @Prop({ default: 'provider_capabilities_pharmacy' }) pricing_source: string;
  @Prop() created_by?: string;
  @Prop() updated_by?: string;
  @Prop() submitted_at?: Date;
  @Prop() selected_at?: Date;
  @Prop() selected_by_patient_account_id?: string;
  @Prop() allocation_id?: string;
  @Prop({ type: [Object], default: [] }) timeline: Array<{ ts: Date; event: string; by?: string; meta?: any }>;
}
export const PharmacyOfferSchema = SchemaFactory.createForClass(PharmacyOffer);
// P13-R1: one offer per order and pharmacy. `version` is a revision counter on the
// document itself (upsertDraft edits the prior offer in place), not part of the
// identity, so the uniqueness key is the pair the spec names.
PharmacyOfferSchema.index({ order_id: 1, pharmacy_account_id: 1 }, { unique: true });
PharmacyOfferSchema.index({ patient_account_id: 1, order_id: 1, status: 1, quote_expires_at: 1 });
PharmacyOfferSchema.index({ status: 1, quote_expires_at: 1, id: 1 });

// ============ CHAT (substitute negotiation, restricted content) ============
@Schema({ timestamps: true, collection: 'pharmacy_chat_threads' })
export class PharmacyChatThread extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) order_id: string;
  @Prop({ required: true, index: true }) patient_account_id: string;
  @Prop({ required: true, index: true }) pharmacy_account_id: string;
  @Prop({ required: true }) order_item_id: string;
  @Prop({ default: 'open', enum: ['open', 'closed', 'archived'], index: true }) status: string;
  @Prop() last_message_at?: Date;
  @Prop() auto_close_at?: Date; // 12h after order completion
  @Prop() resolution?: 'accepted' | 'rejected' | 'removed' | 'cancelled' | 'timeout';
}
export const PharmacyChatThreadSchema = SchemaFactory.createForClass(PharmacyChatThread);
PharmacyChatThreadSchema.index({ order_id: 1, order_item_id: 1, pharmacy_account_id: 1 });

@Schema({ timestamps: true, collection: 'pharmacy_chat_messages' })
export class PharmacyChatMessage extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) thread_id: string;
  @Prop({ required: true }) sender_account_id: string;
  @Prop({ required: true, enum: ['patient', 'pharmacy', 'system'] }) sender_role: string;
  @Prop() text?: string;
  /** System lines carry a code the patient apps translate (the Arabic text stays for the pharmacy app). */
  @Prop() system_code?: 'substitute_accepted' | 'substitute_rejected' | 'item_removed';
  @Prop() image_uri?: string;
  @Prop({ type: Object }) substitute_offer?: { inventory_item_id?: string; sku?: string; name?: string; name_en?: string; active_ingredient?: string; brand?: string; dosage?: string; form?: string; image_uri?: string; price?: number; notes?: string };
  @Prop({ default: false }) blocked: boolean;
  @Prop() blocked_reason?: string;
}
export const PharmacyChatMessageSchema = SchemaFactory.createForClass(PharmacyChatMessage);
PharmacyChatMessageSchema.index({ thread_id: 1, createdAt: 1 });

// ============ DRUG SHORTAGE FLAGS ============
@Schema({ timestamps: true, collection: 'pharmacy_drug_shortage_flags' })
export class DrugShortageFlag extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ index: true }) sku?: string;
  @Prop({ index: true }) generic_name?: string;
  @Prop() name_ar?: string;
  @Prop() dosage?: string;
  @Prop() form?: string;
  @Prop({ required: true, enum: ['admin', 'pharmacy'] }) source: string;
  @Prop() reported_by_pharmacy_account_id?: string;
  @Prop({ default: 'pending', enum: ['pending', 'approved', 'rejected', 'resolved'], index: true }) status: string;
  @Prop() reason?: string;
  @Prop() approved_by?: string;
  @Prop() approved_at?: Date;
  @Prop() resolved_at?: Date;
  // Market the flag was raised in (stamped at create from the request
  // context). Absent on pre-slice rows = launch-market legacy.
  @Prop({ index: true }) market_id?: string;
}
export const DrugShortageFlagSchema = SchemaFactory.createForClass(DrugShortageFlag);

// ============ EXPORT ALL ============
export const PHARMACY_SCHEMAS = [
  { name: 'PharmacyOrder', schema: PharmacyOrderSchema },
  { name: 'PharmacyAllocation', schema: PharmacyAllocationSchema },
  { name: 'PrescriptionIntake', schema: PrescriptionIntakeSchema },
  { name: 'PharmacySubstituteMap', schema: PharmacySubstituteMapSchema },
  { name: 'PharmacyLowStockAlert', schema: PharmacyLowStockAlertSchema },
  { name: 'PharmacyBroadcast', schema: PharmacyBroadcastSchema },
  { name: 'PharmacyOffer', schema: PharmacyOfferSchema },
  { name: 'PharmacyChatThread', schema: PharmacyChatThreadSchema },
  { name: 'PharmacyChatMessage', schema: PharmacyChatMessageSchema },
  { name: 'DrugShortageFlag', schema: DrugShortageFlagSchema },
];
