import { IsArray, IsBoolean, IsDateString, IsDefined, IsEnum, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested, registerDecorator, ValidationOptions } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ProviderType } from '../../common/enums';
import { parsePriceText } from '../../common/service-offers';
import { OwnDeliveryDto } from '../pharmacy/pharmacy-delivery';

/** A price typed or sent as a number or as text ("95", "٩٥", "1,200.50"); anything else is not a price. 0 is kept (the owner rejects it where the service is ticked, not here). */
const priceOf = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === 'string') return parsePriceText(v);
  return null;
};
/** {serviceId: price} map as the lab/radiology wizards send it: prices become numbers; a value that is not a price is left as is so the validator names the field. */
const toPriceMap = ({ value }: { value: unknown }) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' && !v.trim()) continue; // an emptied price box means no price, not an error
    out[k] = priceOf(v) ?? v;
  }
  return out;
};
/** Every value of the map is a finite price >= 0 (after the transform above it is a number). */
const IsPriceMap = (options?: ValidationOptions) => (target: object, key: string) =>
  registerDecorator({
    name: 'isPriceMap', target: target.constructor, propertyName: key, options,
    validator: {
      validate: (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v as Record<string, unknown>).every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0),
      defaultMessage: () => `${key} must map each id to a price (a number, 0 or more)`,
    },
  });

/** One working-hours row as the wizards send it (pharmacy may send day 'All' for 24/7). */
/** NursingRegistration: { key: catalog service id, name_ar, price } per ticked service. */
export class NursingServiceEntryDto {
  @IsString() @MaxLength(128) key: string;
  @IsOptional() @IsString() @MaxLength(200) name_ar?: string;
  @IsOptional() @IsString() @MaxLength(200) name_en?: string;
  @IsOptional() @IsNumber() price?: number;
}

/** Doctor education entry (2026-10-24). */
export class EducationEntryDto {
  @IsString() @MaxLength(200) university: string;
  @IsOptional() @IsInt() @Min(1950) @Max(2100) graduation_year?: number;
  @IsOptional() @IsString() @MaxLength(200) fellowship_board?: string;
}

/** Doctor procedure with its price (2026-10-24). */
export class ProcedureEntryDto {
  @IsString() @MaxLength(200) name_ar: string;
  @IsOptional() @IsString() @MaxLength(200) name_en?: string;
  @IsNumber() @Min(0) @Max(1000000) price: number;
}

export class MapPointDto {
  @IsNumber() @Min(-90) @Max(90) lat: number;
  @IsNumber() @Min(-180) @Max(180) lng: number;
}

export class WorkingHoursEntryDto {
  @IsString() @MaxLength(20) day: string;
  @IsOptional() @IsString() open?: string | null;
  @IsOptional() @IsString() close?: string | null;
  @IsOptional() @IsString() open_evening?: string | null;
  @IsOptional() @IsString() close_evening?: string | null;
  @IsOptional() @IsBoolean() closed?: boolean;
}

/** One typed registration upload (A2-3/U-32): the wizard states which document each storage object is. */
export class LicenseDocumentTypedDto {
  @IsString() @MaxLength(64) doc_type: string;
  @IsString() @MaxLength(256) storage_id: string;
}

export class Step2Dto {
  @IsOptional()
  @IsString()
  name_ar?: string;

  @IsOptional()
  @IsString()
  name_en?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  district?: string;

  // All registration screens send the typed street address as text (schema: string).
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @IsOptional()
  @IsObject()
  location?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  license_number?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  license_documents?: string[];

  // A2-3/U-32: the same uploads, typed. The wizards know which file is which at the moment
  // they upload it; positional mapping from the compacted license_documents array is unsound
  // (filter(Boolean) drops gaps and wizard order ≠ required-doc order), so the type travels
  // with the storage id and submit() turns each entry into a provider_documents KYC row.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LicenseDocumentTypedDto)
  license_documents_typed?: LicenseDocumentTypedDto[];

  @IsOptional()
  @IsNumber()
  coverage_radius_km?: number;

  @IsOptional()
  @IsBoolean()
  accepts_insurance?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accepted_insurance?: string[];

  // free-form: {companyId: [planIds]} map from the wizard's insurance picker
  @IsOptional()
  @IsObject()
  insurance_plans?: Record<string, string[]>;

  @IsOptional()
  @IsBoolean()
  accepts_cash?: boolean;

  @IsOptional()
  @IsString()
  bio?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];

  @IsOptional()
  @IsString()
  iban?: string;

  @IsOptional()
  @IsString()
  bank_account_name?: string;

  @IsOptional()
  @IsString()
  pharmacy_type?: string;

  @IsOptional()
  @IsString()
  cr_number?: string;

  @IsOptional()
  @IsString()
  moh_license_number?: string;

  @IsOptional()
  @IsString()
  sfda_license_number?: string;

  @IsOptional()
  @IsString()
  tax_number?: string;

  /** C5: Saudi VAT-registration declaration (closed vocabulary; approval gate reads it). */
  @IsOptional()
  @IsIn(['registered', 'not_registered'])
  vat_registration_status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  vat_number?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  clinic_images?: string[];

  @IsOptional()
  @IsString()
  scfhs_license_number?: string;

  /** SCFHS licence expiry (doctors): bookings stop after it, a warning goes out 30 days before. */
  @IsOptional()
  @IsDateString()
  license_expiry_date?: string;

  @IsOptional()
  @IsString()
  national_id?: string;

  @IsOptional()
  @IsString()
  gender?: string;

  @IsOptional()
  @IsString()
  clinic_name?: string;

  @IsOptional()
  @IsString()
  display_name_ar?: string;

  @IsOptional()
  @IsString()
  display_name_en?: string;

  @IsOptional()
  @IsString()
  profile_photo?: string;

  @IsOptional()
  @IsString()
  logo?: string;

  @IsOptional()
  @IsString()
  legal_name?: string;

  @IsOptional()
  @IsString()
  pharmacist_name?: string;

  @IsOptional()
  @IsString()
  tech_officer_name?: string;

  @IsOptional()
  @IsString()
  tech_officer_scfhs?: string;

  @IsOptional()
  @IsString()
  lab_category?: string;

  @IsOptional()
  @IsString()
  lab_accreditation?: string;

  @IsOptional()
  @IsString()
  scfhs_expiry?: string;


  @IsOptional()
  @IsString()
  @MaxLength(80)
  region?: string;
}

export class Step3Dto {
  @IsOptional()
  @IsString()
  academic_degree?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accepted_insurance?: string[];

  @IsOptional()
  @IsBoolean()
  accepts_cash?: boolean;

  @IsOptional()
  @IsBoolean()
  accepts_insurance?: boolean;


  @IsOptional()
  @IsString()
  available_equipment_text?: string;

  @IsOptional()
  @IsObject()
  base_location?: Record<string, unknown>;

  @IsOptional()
  @IsNumber()
  clinic_duration?: number;

  @IsOptional()
  @IsString()
  clinic_name?: string;

  @IsOptional()
  @IsNumber()
  consultation_fee?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  consultation_modes?: string[];

  @IsOptional()
  @IsNumber()
  coverage_radius_km?: number;

  @IsOptional()
  @IsNumber()
  delivery_fee?: number;

  @IsOptional()
  @IsNumber()
  delivery_radius_km?: number;

  @IsOptional()
  @IsString()
  display_name_ar?: string;

  @IsOptional()
  @IsString()
  display_name_en?: string;

  // free-form: facility wizard roster entries (one object per sub-unit: specialty, hours, images)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  doctors_roster?: Record<string, unknown>[];

  @IsOptional()
  @IsString()
  emergency_level?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabled_categories?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  equipment_list?: string[];

  @IsOptional()
  @IsBoolean()
  express_delivery?: boolean;

  @IsOptional()
  @IsNumber()
  express_fee?: number;

  @IsOptional()
  @IsNumber()
  express_minutes?: number;

  @IsOptional()
  @IsNumber()
  free_delivery_above?: number;

  @IsOptional()
  @IsString()
  gender?: string;

  @IsOptional()
  @IsString()
  gender_pref?: string;

  @IsOptional()
  @IsBoolean()
  has_icu_units?: boolean;

  @IsOptional()
  @IsBoolean()
  has_insurance_coordinator?: boolean;

  @IsOptional()
  @IsBoolean()
  has_own_delivery?: boolean;

  @IsOptional()
  @IsBoolean()
  has_own_drivers?: boolean;

  /** Pharmacy with its own couriers: zone, fee and free-delivery threshold. */
  @IsOptional()
  @ValidateNested()
  @Type(() => OwnDeliveryDto)
  own_delivery?: OwnDeliveryDto;

  @IsOptional()
  @IsNumber()
  home_collector_count?: number;

  @IsOptional()
  @IsString()
  home_collector_gender?: string;

  @IsOptional()
  @IsNumber()
  home_duration?: number;

  // doctor wizard: whether a transport surcharge applies (the amount is home_transport_price)
  @IsOptional()
  @IsBoolean()
  home_transport_fee?: boolean;

  @IsOptional()
  @IsNumber()
  home_transport_price?: number;

  @IsOptional()
  @IsNumber()
  home_visit_fee?: number;

  @IsOptional()
  @IsNumber()
  home_visit_radius_km?: number;

  @IsOptional()
  @IsBoolean()
  home_visit_supported?: boolean;

  @IsOptional()
  @IsString()
  hospital?: string;

  @IsOptional()
  @IsBoolean()
  insurance_clinic?: boolean;

  @IsOptional()
  @IsBoolean()
  insurance_home?: boolean;

  @IsOptional()
  @IsBoolean()
  insurance_online?: boolean;

  // free-form: {companyId: [planIds]} map from the wizard's insurance picker
  @IsOptional()
  @IsObject()
  insurance_plans?: Record<string, string[]>;

  // free-form: facility wizard roster entries (one object per sub-unit: specialty, hours, images)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  lab_roster?: Record<string, unknown>[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];

  @IsOptional()
  @IsNumber()
  min_order_sar?: number;

  @IsOptional()
  @IsString()
  national_id?: string;

  // free-form: facility wizard roster entries (one object per sub-unit: specialty, hours, images)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  nursing_roster?: Record<string, unknown>[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NursingServiceEntryDto)
  nursing_services?: NursingServiceEntryDto[];

  @IsOptional()
  @IsNumber()
  online_consultation_fee?: number;

  @IsOptional()
  @IsBoolean()
  otc_selling?: boolean;

  @IsOptional()
  @IsNumber()
  paramedic_count?: number;

  // Chain name. Older wizard builds send `false` ("not a chain"): treated as absent.
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'boolean' ? undefined : value))
  @IsString()
  pharmacy_chain?: string;

  // free-form: facility wizard roster entries (one object per sub-unit: specialty, hours, images)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  pharmacy_roster?: Record<string, unknown>[];

  @IsOptional()
  @IsNumber()
  price_clinic?: number;

  @IsOptional()
  @IsNumber()
  price_home?: number;

  @IsOptional()
  @IsNumber()
  price_online?: number;

  @IsOptional()
  @IsString()
  radiation_safety_license?: string;

  // free-form: facility wizard roster entries (one object per sub-unit: specialty, hours, images)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  radiology_roster?: Record<string, unknown>[];

  @IsOptional()
  @IsBoolean()
  rx_dispensing?: boolean;

  @IsOptional()
  @IsObject()
  scan_insurance_map?: Record<string, unknown>;

  // free-form: per-day slots from the wizard's schedule builder (schema: array of objects)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  schedule_clinic?: Record<string, unknown>[];

  // free-form: per-day slots from the wizard's schedule builder (schema: array of objects)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  schedule_home?: Record<string, unknown>[];

  // free-form: per-day slots from the wizard's schedule builder (schema: array of objects)
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  schedule_video?: Record<string, unknown>[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  service_area_cities?: string[];

  @IsOptional()
  @IsString()
  specialty?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sub_specialties?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  test_categories?: string[];

  @IsOptional()
  @IsObject()
  test_home_map?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  test_insurance_map?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  test_turnaround_map?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  title?: string;

  // Doctor profile fields (owner decision 2026-10-24)
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EducationEntryDto)
  education?: EducationEntryDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000000)
  follow_up_price?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  follow_up_window_days?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProcedureEntryDto)
  procedures?: ProcedureEntryDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  clinic_address?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => MapPointDto)
  clinic_location?: MapPointDto;

  @IsOptional()
  @IsString()
  vacation_date?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  vehicle_plates?: string[];

  @IsOptional()
  @IsNumber()
  vehicles_count?: number;

  @IsOptional()
  @IsNumber()
  video_duration?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkingHoursEntryDto)
  working_hours?: WorkingHoursEntryDto[];

  @IsOptional()
  @IsNumber()
  years_experience?: number;


  // Lab / radiology wizard: price lists and home-collection settings
  // free-form: {testOrScanId: price} maps
  @IsOptional()
  @Transform(toPriceMap)
  @IsPriceMap()
  test_prices?: Record<string, number>;

  // free-form: {scanId: price}
  @IsOptional()
  @Transform(toPriceMap)
  @IsPriceMap()
  scan_prices?: Record<string, number>;

  @IsOptional()
  @IsNumber()
  home_collection_fee?: number;

  @IsOptional()
  @IsString()
  target_genders?: string;

  // Nursing / home-care wizard pricing (schema: pricingModel string[], price* numbers)
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  pricingModel?: string[];

  @IsOptional() @IsNumber() priceVisit?: number;
  @IsOptional() @IsNumber() priceHour?: number;
  @IsOptional() @IsNumber() priceDay?: number;
  @IsOptional() @IsNumber() priceMonth?: number;
}

export class StartDto {
  @IsDefined()
  @IsString()
  phone: string;

  @IsOptional()
  @IsString()
  password?: string;

  @IsOptional()
  @IsString()
  full_name?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsDefined()
  @IsEnum(ProviderType)
  type: ProviderType;
}

export class SubmitDto {
  @IsOptional()
  @IsString()
  signer_name?: string;

  @IsOptional()
  @IsString()
  signer_role?: string;

  @IsOptional()
  @IsString()
  signature_url?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsOptional()
  @IsObject()
  full_data?: Record<string, unknown>;
}


export class FieldSetQueryDto {
  @IsEnum(ProviderType)
  type: ProviderType;
}
