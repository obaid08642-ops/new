import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema } from 'mongoose';
import { ProviderType, ProviderStatus } from '../common/enums';
import { v4 as uuid } from 'uuid';
import { InsuranceNetworkContract, InsuranceNetworkContractSchema } from './insurance.schema';
import { buildSlug } from '../common/slug.util';
import { DEFAULT_COMMISSION_PERCENT } from '../common/commission-defaults';

/**
 * Q-12: GeoJSON point as its own sub-schema. Declared inline, Mongoose reads the inner `type` key as a type
 * declaration and gives `coordinates` a default of [], so a profile without a location got
 * `geoPoint: { type: { coordinates: [] } }` and the 2dsphere index refused the insert ("Can't extract geo keys").
 * Here nothing has a default: no location means no geoPoint at all (2dsphere v2 indexes skip such docs).
 */
const GeoPointSchema = new MongooseSchema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true, default: undefined },
  },
  { _id: false },
);

@Schema({ timestamps: true, collection: 'provider_profiles' })
export class ProviderProfile {
  // Written by the services but previously undeclared: strict mode silently dropped these (tools/audit/schemadrift.js).
  @Prop({ type: Object }) availability?: { online?: boolean; available_now?: boolean; updated_at?: Date };
  @Prop({ default: () => uuid() }) id: string;
  @Prop({ unique: true, sparse: true, index: true }) slug?: string;
  @Prop({ required: true, index: true }) user_id: string;
  @Prop({ unique: true, sparse: true, index: true }) account_id?: string;
  @Prop({ type: String, enum: Object.values(ProviderType), required: true }) type: ProviderType;
  // Operational readers (pharmacy broadcast, smart split, matching, directory/SEO) query the same
  // provider_profiles collection by provider_type + geo (modules/provider/schemas ProviderProfile).
  // Kept in sync with type/location so wizard-registered providers are reachable.
  @Prop({ index: true }) provider_type?: string;
  @Prop({ type: { lat: Number, lng: Number, service_radius_km: Number }, _id: false }) geo?: { lat: number; lng: number; service_radius_km?: number };
  @Prop({ type: String, enum: Object.values(ProviderStatus), default: ProviderStatus.PENDING })
  status: ProviderStatus;
  // Common
  @Prop() name_ar: string;
  @Prop() name_en?: string;
  @Prop() license_number?: string; // general commercial/clinical license
  @Prop() scfhs_license_number?: string; // Saudi Commission for Health Specialties license
  @Prop() cr_number?: string; // Commercial Registration
  @Prop() moh_license_number?: string; // Ministry of Health license
  @Prop() sfda_license_number?: string; // SFDA license (Pharmacies)
  @Prop() tax_number?: string; // VAT / Tax Number
  // C5 (2026-12-13): declared Saudi VAT-registration status, required before
  // a Saudi provider is approved/listed (marketplace deemed-supplier rule).
  @Prop({ type: String, enum: ['registered', 'not_registered'] }) vat_registration_status?: string;
  @Prop() vat_number?: string;
  @Prop() license_expiry_date?: Date;
  @Prop({ type: String, enum: ['pending_documents', 'pending_verification', 'verified', 'rejected', 'suspended', 'expired'], default: 'pending_documents' })
  license_status: string;
  @Prop({ default: [] }) license_documents: string[]; // s3/r2 document urls
  // A2-3/U-32: the same uploads with their document types, as the wizards send them; submit()
  // turns each entry into a provider_documents KYC row (the untyped array alone cannot —
  // positional mapping is unsound). Never exposed publicly (provider-private-fields).
  @Prop({ type: [Object], default: [] }) license_documents_typed: Array<{ doc_type: string; storage_id: string }>;
  @Prop({ default: false }) license_verified: boolean;
  // Public discovery requires a separate, reviewed publication decision.
  @Prop({ default: false, index: true }) public_eligibility: boolean;
  @Prop({ default: false, index: true }) indexing_eligibility: boolean;
  @Prop({ type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true })
  medical_review_status: string;
  @Prop() last_reviewed?: Date;
  @Prop() provenance?: string;
  @Prop({
    type: [{
      status: String,
      verified_by: String,
      verified_at: Date,
      notes: String,
    }],
    _id: false,
    default: []
  })
  verification_logs: Array<{ status: string; verified_by?: string; verified_at: Date; notes?: string }>;
  @Prop() city?: string;
  @Prop() district?: string;
  @Prop() address?: string;
  @Prop({ type: { lat: Number, lng: Number }, _id: false }) location?: { lat: number; lng: number };
  @Prop({ default: 0 }) rating: number;
  @Prop({ default: 0 }) reviews_count: number;
  // Live aggregates maintained by the reviews service (provider-ops). Without these
  // declarations Mongoose's strict mode silently stripped every $set — ratings
  // written by patients never became visible on provider profiles.
  @Prop({ default: 0 }) rating_avg: number;
  @Prop({ default: 0 }) rating_count: number;
  @Prop({ type: Object }) sub_ratings_avg?: { doctor: number | null; clinic: number | null; waiting: number | null };
  @Prop() iban?: string;
  @Prop() bank_account_name?: string;
  // Doctor-specific
  @Prop() specialty?: string;
  @Prop({ default: [] }) sub_specialties: string[];
  @Prop() title?: string; // Dr., Prof., etc
  // Owner-approved doctor profile fields (2026-10-24); all optional, expand-only.
  @Prop({ type: [{ university: String, graduation_year: Number, fellowship_board: String, _id: false }], default: [] })
  education: Array<{ university: string; graduation_year?: number | null; fellowship_board?: string | null }>;
  @Prop() follow_up_price?: number;
  @Prop() follow_up_window_days?: number; // a follow-up within this many days is charged follow_up_price
  @Prop({ type: [{ name_ar: String, name_en: String, price: Number, _id: false }], default: [] })
  procedures: Array<{ name_ar: string; name_en?: string | null; price: number }>;
  /** The clinic only, never the doctor's personal address. */
  @Prop() clinic_address?: string;
  @Prop({ type: { lat: Number, lng: Number }, _id: false }) clinic_location?: { lat: number; lng: number };
  @Prop() years_experience?: number;
  @Prop({ default: [] }) consultation_modes: string[]; // clinic|online|home
  @Prop() price_clinic?: number;
  @Prop() price_online?: number;
  @Prop() price_home?: number;
  @Prop() hospital?: string;
  @Prop() facility_id?: string; // → Facility.id
  
  // Lab / Radiology specific
  @Prop() radiation_safety_license?: string;
  @Prop() available_equipment_text?: string;
  @Prop({ default: [] }) clinic_images: string[]; // Array of clinic/office photos
  @Prop({ type: String, enum: ['professor', 'consultant', 'senior_specialist', 'specialist', 'resident', 'general_practitioner'] })
  academic_degree?: string;
  @Prop() bio?: string;
  @Prop({ default: [] }) languages: string[];
  @Prop({ default: [] }) accepted_insurance: string[];
  @Prop({ default: false }) accepts_insurance: boolean;
  @Prop({ default: false }) insurance_clinic: boolean;
  @Prop({ default: false }) insurance_online: boolean;
  @Prop({ default: false }) insurance_home: boolean;
  @Prop({ type: [InsuranceNetworkContractSchema], default: [] })
  insurance_contracts: InsuranceNetworkContract[];
  @Prop({ default: false }) has_insurance_officer: boolean;
  // Pharmacy-specific
  @Prop() pharmacy_chain?: string;
  @Prop({ default: false }) has_own_drivers: boolean;
  @Prop() delivery_radius_km?: number;
  @Prop({ default: false }) has_own_delivery: boolean;
  @Prop({ type: String, enum: ['self_delivery', 'external_delivery_required'], default: 'external_delivery_required' })
  delivery_mode: string;
  @Prop({ default: 10 }) max_delivery_radius_km: number;
  @Prop() estimated_delivery_time?: string;
  @Prop() delivery_fee?: number;
  @Prop() free_delivery_above?: number;
  /** Pharmacy with its own couriers: zone, fee and free threshold (modules/pharmacy/pharmacy-delivery.ts). */
  @Prop({ type: Object }) own_delivery?: { enabled: boolean; zone_type: 'radius' | 'districts'; radius_km: number | null; district_codes: string[]; fee_sar: number; free_over_sar: number | null };
  @Prop() min_order_sar?: number;
  @Prop({ default: false }) express_delivery: boolean;
  @Prop() express_fee?: number;
  @Prop() express_minutes?: number;
  @Prop({ default: false }) rx_dispensing: boolean;
  @Prop({ default: false }) otc_selling: boolean;
  @Prop({ default: [] }) enabled_categories: string[];
  // Nursing-specific
  @Prop({ type: String, enum: ['male', 'female', 'any'] })
  gender?: string;
  @Prop()
  nationality?: string;
  @Prop({ default: [] })
  pricingModel?: string[];
  @Prop() priceVisit?: number;
  @Prop() priceHour?: number;
  @Prop() priceDay?: number;
  @Prop() priceMonth?: number;
  @Prop({ type: Object })
  rating_details?: {
    quality: number;
    punctuality: number;
    communication: number;
  };

  // Lab/Radiology
  @Prop({ default: [] }) test_categories: string[];
  // ===== UNIFIED CAPABILITIES (cross-type) =====
  @Prop({ default: 10 }) coverage_radius_km: number;
  @Prop({ default: false }) home_visit_supported: boolean;
  @Prop() home_visit_radius_km?: number;
  @Prop({ default: false }) accepts_cash: boolean;
  /** Hospitals/clinics: roster of doctors (lightweight pointer). */
  @Prop({
    type: [{ 
      doctor_user_id: String, 
      name: String, 
      email: String,
      specialty: String, 
      modes: [String], 
      price_clinic: Number, 
      price_online: Number, 
      price_home: Number,
      insurance_clinic: { type: Boolean, default: false },
      insurance_online: { type: Boolean, default: false },
      insurance_home: { type: Boolean, default: false },
      clinic_images: [String],
      working_hours: [{ day: String, open: String, close: String, open_evening: String, close_evening: String, closed: { type: Boolean, default: false } }]
    }],
    _id: false, default: [],
  })
  doctors_roster: Array<{ 
    doctor_user_id?: string; 
    name: string; 
    email?: string;
    specialty: string; 
    modes: string[]; 
    price_clinic?: number; 
    price_online?: number; 
    price_home?: number;
    insurance_clinic?: boolean;
    insurance_online?: boolean;
    insurance_home?: boolean;
    clinic_images?: string[];
    working_hours?: { day: string; open: string; close: string; open_evening?: string; close_evening?: string; closed?: boolean }[];
  }>;

  @Prop({ type: [Object], _id: false, default: [] })
  lab_roster: any[];

  @Prop({ type: [Object], _id: false, default: [] })
  radiology_roster: any[];

  @Prop({ type: [Object], _id: false, default: [] })
  nursing_roster: any[];

  /** Nursing/home-care services list. */
  @Prop({
    type: [{ key: String, name_ar: String, name_en: String, price: Number, requires_prescription: { type: Boolean, default: false } }],
    _id: false, default: [],
  })
  nursing_services: Array<{ key: string; name_ar: string; name_en?: string; price: number; requires_prescription?: boolean }>;
  /** Radiology equipment / modalities offered. */
  @Prop({ default: [] }) equipment_list: string[];
  /** Lab gender preference for technicians (e.g., for women's clinic). */
  @Prop({ type: String, enum: ['any', 'male_only', 'female_only'], default: 'any' }) gender_pref: string;
  /** Onboarding state tracking. */
  @Prop({ default: 0 }) onboarding_step: number;
  @Prop({ default: false }) onboarding_completed: boolean;
  @Prop() signer_name?: string;
  @Prop() signer_role?: string;
  @Prop() signature_url?: string;
  // Working hours
  @Prop({
    type: [{ day: String, open: String, close: String, open_evening: String, close_evening: String, closed: { type: Boolean, default: false } }],
    _id: false,
    default: [],
  })
  working_hours: { day: string; open: string; close: string; open_evening?: string; close_evening?: string; closed?: boolean }[];
  @Prop({ default: DEFAULT_COMMISSION_PERCENT }) commission_rate?: number;
  // Per-payment-method commission (set by admin at approval; falls back to commission_rate)
  @Prop() commission_cash_pct?: number;
  @Prop() commission_insurance_pct?: number;
  // ── Registration completeness (fields the wizard collects — declared so
  // Mongoose strict mode stops stripping them) ──
  @Prop() national_id?: string;            // National ID / Iqama number
  @Prop() clinic_name?: string;            // clinic/practice name (doctor)
  @Prop() display_name_ar?: string;        // name shown to patients
  @Prop() display_name_en?: string;
  @Prop() profile_photo?: string;          // personal photo (storage id / url)
  @Prop() logo?: string;                   // facility/pharmacy logo
  @Prop() clinic_duration?: number;        // consultation length (minutes)
  // Wizard fields the onboarding service stores but the strict schema used to strip (live run 2026-09-26)
  @Prop() region?: string;
  @Prop() legal_name?: string;              // official name (contracts / verification)
  @Prop() pharmacist_name?: string;
  @Prop() pharmacy_type?: string;
  @Prop() tech_officer_name?: string;
  @Prop() tech_officer_scfhs?: string;
  @Prop() lab_category?: string;
  @Prop() lab_accreditation?: string;
  @Prop() scfhs_expiry?: string;
  @Prop({ type: Object }) insurance_plans?: Record<string, string[]>;   // companyId -> accepted plan ids
  @Prop({ type: Object }) test_insurance_map?: Record<string, unknown>;
  @Prop({ type: Object }) test_turnaround_map?: Record<string, unknown>;
  @Prop({ type: Object }) test_home_map?: Record<string, unknown>;
  @Prop({ type: Object }) scan_insurance_map?: Record<string, unknown>;
  @Prop({ type: Object }) test_prices?: Record<string, number>;
  @Prop({ type: Object }) scan_prices?: Record<string, number>;
  @Prop() home_collection_fee?: number;
  @Prop() target_genders?: string;
  @Prop() home_collector_count?: number;
  @Prop() home_collector_gender?: string;
  @Prop() home_duration?: number;
  @Prop({ type: [Object], default: undefined }) pharmacy_roster?: Record<string, unknown>[];
  @Prop() has_insurance_coordinator?: boolean;
  @Prop() vehicles_count?: number;
  @Prop({ type: [String], default: undefined }) vehicle_plates?: string[];
  @Prop() paramedic_count?: number;
  @Prop() emergency_level?: string;
  @Prop() has_icu_units?: boolean;
  @Prop({ type: [String], default: undefined }) service_area_cities?: string[];
  @Prop({ type: { lat: Number, lng: Number }, _id: false }) base_location?: { lat: number; lng: number };
  @Prop() consultation_fee?: number;
  @Prop() online_consultation_fee?: number;
  @Prop() home_visit_fee?: number;

  @Prop() video_duration?: number;
  @Prop() home_transport_fee?: boolean;    // home-visit transport surcharge
  @Prop() home_transport_price?: number;
  @Prop() vacation_date?: string;
  @Prop({ type: [Object], default: [] }) schedule_video?: any[];
  @Prop({ type: [Object], default: [] }) schedule_clinic?: Array<{ day: string; open?: string; close?: string; open_evening?: string; close_evening?: string; closed?: boolean }>;
  @Prop({ type: [Object], default: [] }) schedule_home?: any[];
  /** Raw wizard snapshots per step (step2/step3/submit/full_data) — the admin
   * review must show EVERY typed field, mapped or not. */
  @Prop({ type: Object, default: {} }) registration_steps?: Record<string, any[]>;
  // Meta
  @Prop() rejected_reason?: string;
  @Prop() approved_at?: Date;
  @Prop() approved_by?: string;
  /** Q-12: GeoJSON mirror of `location`, kept in step so the DB answers "nearest".
   * No inner defaults: a doc without a location must have NO geoPoint at all —
   * a half object ({type:'Point'} with no coordinates) would poison the 2dsphere index. */
  @Prop({ type: GeoPointSchema, default: undefined })
  geoPoint?: { type: 'Point'; coordinates: [number, number] };

  /** Lab: how many bookings it takes at the same time slot (1 to 20, default 1); the slot picker and the booking use the same number. */
  @Prop({ type: Number, default: 1, min: 1, max: 20 }) slot_capacity?: number;
  @Prop({ type: [Object], default: [] }) schedule_lab?: Array<{ day: string; open?: string; close?: string; open_evening?: string; close_evening?: string; closed?: boolean }>;
  @Prop({ type: [Object], default: [] }) schedule_radiology?: Array<{ day: string; open?: string; close?: string; open_evening?: string; close_evening?: string; closed?: boolean }>;
  @Prop({ type: [Object], default: [] }) schedule_nursing?: Array<{ day: string; open?: string; close?: string; open_evening?: string; close_evening?: string; closed?: boolean }>;
}
export type ProviderProfileDocument = ProviderProfile & Document;
export const ProviderProfileSchema = SchemaFactory.createForClass(ProviderProfile);

/** Q-12: mirror `location: {lat, lng}` into the GeoJSON point for $geoNear. */
function syncGeoPoint(target: any) {
  const loc = target?.location;
  if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
    target.geoPoint = { type: 'Point', coordinates: [loc.lng, loc.lat] };
  }
}

ProviderProfileSchema.pre('save', function (next) {
  if (this.isModified('name_ar') || this.isModified('name_en') || !this.slug) {
    const name = this.name_ar || this.name_en || 'provider';
    this.slug = buildSlug(name, this.id);
  }
  syncGeoPoint(this);
  next();
});

for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate'] as const) {
  ProviderProfileSchema.pre(hook, function (next) {
    const upd: any = (this as any).getUpdate?.() || {};
    if (upd.location) syncGeoPoint(upd);
    else if (upd.$set?.location) syncGeoPoint(upd.$set);
    next();
  });
}

ProviderProfileSchema.index({ geoPoint: '2dsphere' });
