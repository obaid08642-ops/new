import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { trackingId, TRACK_PREFIX } from '../common/tracking';
import { InsuranceDetails, InsuranceDetailsSchema } from './insurance.schema';
import { halalaShadowPlugin } from '../common/halala-shadow';
import { minorShadowPlugin } from '../common/minor-shadow';

@Schema({ timestamps: true, collection: 'lab_services' })
export class LabService extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true }) name_ar: string;
  @Prop({ required: true }) name_en: string;
  @Prop() short_code?: string; // e.g., CBC, FBS, TSH
  @Prop() description_ar?: string;
  @Prop() description_en?: string;
  // #1556 F: descriptions and preparation in the six app languages (the NAME stays Arabic and English only, owner 2026-10-25), and the published content
  // (purpose, turnaround) from catalogs/content/services-content.v1.json.
  @Prop() description_ur?: string;
  @Prop() description_hi?: string;
  @Prop() description_bn?: string;
  @Prop() description_tl?: string;
  @Prop({ type: Object }) content?: Record<string, unknown>;
  @Prop() needs_price?: boolean;
  @Prop({ required: true, index: true }) category: string; // blood | hormones | diabetes | vitamins | cardiac | imaging | kidney | liver
  @Prop({ default: 'blood' }) sample_type: string; // blood | urine | imaging | swab
  @Prop({ required: true }) price: number;
  @Prop({ default: 0 }) old_price?: number;
  @Prop({ default: false }) fasting_required: boolean;
  @Prop({ default: 8 }) fasting_hours?: number;
  @Prop({ default: true }) home_visit_supported: boolean;
  @Prop({ default: true }) facility_visit_supported: boolean;
  @Prop({ default: 24 }) turnaround_hours: number;
  @Prop({ default: [] }) preparation_ar: string[];
  @Prop({ default: [] }) preparation_en: string[];
  @Prop({ default: [] }) preparation_ur: string[];
  @Prop({ default: [] }) preparation_hi: string[];
  @Prop({ default: [] }) preparation_bn: string[];
  @Prop({ default: [] }) preparation_tl: string[];
  @Prop({ default: false }) is_package: boolean;
  @Prop({ default: [] }) included_services: string[]; // for packages
  @Prop({ default: 0 }) popularity: number;
  @Prop({ default: true }) active: boolean;
  @Prop({ default: false }) unavailable: boolean; // admin manual flag
  @Prop({ default: false }) medical_referral_required: boolean;
  @Prop({ default: false }) is_deleted: boolean;
  // Public eligibility is a reviewed governance decision, not an operational default.
  @Prop({ default: false, index: true }) public_eligibility: boolean;
  @Prop({ default: false, index: true }) indexing_eligibility: boolean;
  @Prop({ type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true })
  medical_review_status: string;
  @Prop() last_reviewed?: Date;
  @Prop() provenance?: string;
  @Prop({ default: 1 }) version: number;

  // Added per Addendum
  @Prop({ default: true }) cash_availability: boolean;
  @Prop({ default: true }) insurance_availability: boolean;
  @Prop({ default: true }) home_collection_availability: boolean;
  @Prop({ default: true }) in_lab_availability: boolean;
  @Prop() special_notes?: string;
  @Prop({ type: Object }) reference_ranges?: { min: number; max: number; unit: string };
  @Prop() image_url?: string; // Cloudinary catalog image
  @Prop() icon?: string;
}
export const LabServiceSchema = SchemaFactory.createForClass(LabService);
LabServiceSchema.index({ name_ar: 'text', name_en: 'text' });
LabServiceSchema.index({ category: 1, popularity: -1 });

export enum LabBookingState {
  NEW_REQUEST = 'NEW_REQUEST',
  PENDING_INSURANCE = 'PENDING_INSURANCE',
  WAITING_COPAY = 'WAITING_COPAY',
  CONFIRMED = 'CONFIRMED',
  IN_TRANSIT = 'IN_TRANSIT',
  IN_LAB = 'IN_LAB',
  SAMPLE_COLLECTED = 'SAMPLE_COLLECTED',
  PROCESSING = 'PROCESSING',
  RESULT_UPLOADED = 'RESULT_UPLOADED',
  REPORTED = 'REPORTED',
  SAMPLE_REJECTED = 'SAMPLE_REJECTED',
  CANCELLED = 'CANCELLED',
}

export const LAB_BOOKING_TRANSITIONS: Record<string, any[]> = {
  [LabBookingState.NEW_REQUEST]: [LabBookingState.PENDING_INSURANCE, LabBookingState.CONFIRMED, LabBookingState.CANCELLED],
  [LabBookingState.PENDING_INSURANCE]: [LabBookingState.WAITING_COPAY, LabBookingState.CANCELLED],
  [LabBookingState.WAITING_COPAY]: [LabBookingState.CONFIRMED, LabBookingState.CANCELLED],
  [LabBookingState.CONFIRMED]: [LabBookingState.IN_TRANSIT, LabBookingState.SAMPLE_COLLECTED, LabBookingState.CANCELLED],
  [LabBookingState.IN_TRANSIT]: [LabBookingState.IN_LAB, LabBookingState.SAMPLE_COLLECTED, LabBookingState.CANCELLED],
  [LabBookingState.IN_LAB]: [LabBookingState.SAMPLE_COLLECTED, LabBookingState.PROCESSING, LabBookingState.CANCELLED],
  [LabBookingState.SAMPLE_COLLECTED]: [LabBookingState.PROCESSING, LabBookingState.SAMPLE_REJECTED],
  [LabBookingState.PROCESSING]: [LabBookingState.RESULT_UPLOADED, LabBookingState.SAMPLE_REJECTED],
  [LabBookingState.RESULT_UPLOADED]: [LabBookingState.REPORTED],
  [LabBookingState.SAMPLE_REJECTED]: [LabBookingState.CONFIRMED, LabBookingState.CANCELLED],
  [LabBookingState.CANCELLED]: [],
};

// The explicit collection name is load-bearing (M-03b fix, 2026-12-05): the M-01 market plugin resolves
// scoped collections by this name — a name-derived schema is invisible to it and its rows are born
// without market_id, which the market-scoped booking lists then hide.
@Schema({ timestamps: true, collection: 'labbookings' })
export class LabBooking extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ unique: true, default: () => trackingId(TRACK_PREFIX.lab_booking) }) tracking_id: string;
  @Prop({ required: true, index: true }) patient_id: string;
  @Prop() patient_name?: string;
  @Prop() patient_phone?: string;
  @Prop({ type: [Object], default: [] }) items: any[]; // [{service_id, name_ar, name_en, price, isCovered, rejectReason, cashPrice, optInCash, sample_type, fasting_required}]
  @Prop({ required: true }) total: number;

  // Pricing breakdown
  @Prop({ default: 0 }) service_fee: number;
  @Prop({ default: 0 }) home_visit_fee: number;
  @Prop({ default: 0 }) transportation_fee: number;
  @Prop({ default: 0 }) total_price: number;

  @Prop({ enum: ['home', 'facility'], default: 'home' }) location_type: string;
  @Prop() facility_id?: string;
  @Prop({ type: Object }) address?: { lat?: number; lng?: number; address?: string; city?: string; district?: string };
  @Prop({ required: true }) scheduled_at: Date;
  @Prop({ default: LabBookingState.NEW_REQUEST, enum: Object.values(LabBookingState) }) state: LabBookingState;
  @Prop({ default: [] }) state_history: any[];
  @Prop({ default: [] }) reports: any[]; // [{name, url_base64, uploaded_at}]
  @Prop() technician_id?: string;
  @Prop() notes?: string;
  /** Owner decision 1: the family member this is for; the booker (patient_id) is unchanged. Absent = for the booker. */
  @Prop({ type: String, required: false, index: true }) family_member_id?: string;
  /** The refund policy the patient agreed to before paying (common/refund-policy-acceptance.ts): the tick, its time and the policy version. */
  @Prop({ type: Object, required: false }) refund_policy_acceptance?: { accepted: boolean; at: Date; version: string; hash?: string; service?: string };
  /** P17-17.5: UTM campaign attribution (utm_source/medium/campaign/term/content). */
  @Prop({ type: Object, required: false }) attribution?: Record<string, string>;
  @Prop({ enum: ['cash', 'card', 'insurance'], default: 'cash' }) payment_method: string;
  @Prop() insurance_provider?: string;
  @Prop() insurance_member_id?: string;
  @Prop({ enum: ['none', 'pending', 'approved', 'rejected', 'partial_approval'], default: 'none' }) insurance_status: string;
  @Prop({ default: 0 }) insurance_copay: number;
  @Prop() insurance_request_id?: string;
  @Prop({ type: InsuranceDetailsSchema }) insurance_details?: InsuranceDetails;
  @Prop({ type: [Object], default: [] }) documents: Array<{ kind: 'prescription' | 'doctor_request' | 'preauth' | 'previous_report'; url_or_b64: string; filename?: string; uploaded_at: Date }>;
  
  // Referral requirements
  @Prop({ default: false }) medical_referral_required: boolean;
  @Prop({ type: [String], default: [] }) prescriptionFiles: string[];
  @Prop({ type: [String], default: [] }) medicalReports: string[];
  @Prop({ type: [String], default: [] }) referralFiles: string[];
  @Prop() medicalJustification?: string;

  @Prop() provider_account_id?: string; // serving provider/center
  @Prop() rejection_reason?: string;

  // Added per Addendum edge cases
  @Prop() reschedule_reason?: string;
  @Prop() emergency_reason?: string;
  @Prop() reject_reason?: string;
  @Prop({ type: Object }) gps_location?: { lat?: number; lng?: number; eta?: number; distance?: number };
  // Written by payments verify / finance refunds through a dynamically chosen model (strict mode dropped them).
  @Prop() payment_status?: string;              // paid | refunded | partially_refunded (payments verify / finance refund)
  @Prop() transaction_id?: string;
  @Prop() paid_at?: Date;
  @Prop() refund_status?: string;

  // M3 ordering engine: the group the booking belongs to, and the price that was shown and locked at booking.
  @Prop({ index: true }) order_group_id?: string;
  @Prop() price_locked_at?: Date;
  @Prop({ type: Object }) price_lock?: { quote_id: string; items: Array<{ catalog_id: string; price: number }>; home_fee: number };
  @Prop() medical_order_id?: string;
  @Prop() gender_preference?: string;
  @Prop() scheduled_asap?: boolean;
  @Prop() scheduled_start?: Date; // visit start the approval's validity is compared with (equals scheduled_at when booked)
  // M3/M5 presentation status of an ordering booking: pending | awaiting_approval | awaiting_patient_choice | cancelled
  @Prop({ index: true }) status?: string;
}
export const LabBookingSchema = SchemaFactory.createForClass(LabBooking);
// R11 P1: the booking's own SAR doubles get an integer `<field>_halalas` next to them (halalaShadowPlugin); the backfill uses the same list.
export const LAB_BOOKING_HALALA_FIELDS = ['total', 'service_fee', 'home_visit_fee', 'transportation_fee', 'total_price', 'insurance_copay'];
halalaShadowPlugin(LabBookingSchema, LAB_BOOKING_HALALA_FIELDS);
minorShadowPlugin(LabBookingSchema, LAB_BOOKING_HALALA_FIELDS, { hideCurrency: true });
LabBookingSchema.index({ patient_id: 1, createdAt: -1 });
LabBookingSchema.index({ state: 1, scheduled_at: 1 });
// The urgent-alert job (admin/alerts, every 5 minutes) and the admin "today" screen ask for breached SLAs (sla_due_at < t, not closed, oldest first). No index held sla_due_at, so each run
// scanned the whole collection (explain, ops-alert-indexes.spec.ts); it only grows with launch traffic. The stuck-order query is already served by the state-prefixed indexes.
LabBookingSchema.index({ sla_due_at: 1, state: 1 }, { name: 'alerts_sla_due_v1' });

@Schema({ timestamps: true, collection: 'lab_samples' })
export class LabSample extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ required: true, index: true }) lab_order_id: string;
  @Prop({ required: true, index: true }) patient_id: string;
  @Prop({ required: true, unique: true, index: true }) barcode: string;
  @Prop({ type: [String], default: [] }) tests: string[];
  @Prop({ type: String, enum: ['received', 'analyzing', 'result_ready', 'sent'], default: 'received' }) stage: 'received' | 'analyzing' | 'result_ready' | 'sent';
  @Prop() assigned_to?: string;
  @Prop() notes?: string;
}
export const LabSampleSchema = SchemaFactory.createForClass(LabSample);
