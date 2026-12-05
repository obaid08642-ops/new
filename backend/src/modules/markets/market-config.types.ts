/** Typed, versioned market configuration (blueprint section 3). One immutable row per version. */
export type Weekday = 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday';
export type MarketStatus = 'draft' | 'internal_test' | 'pilot' | 'live' | 'suspended';

export interface CurrencyConfig {
  /** ISO 4217 code, e.g. SAR. */
  code: string;
  /** Number of minor-unit digits (SAR 2, BHD 3, JPY 0). Must match the ISO table. */
  exponent: number;
}

export interface TaxConfig {
  /** Scheme id of the tax/e-invoice plugin, e.g. 'ksa-vat'. */
  scheme: string;
  /** Percent, e.g. 15 for 15 %. */
  vat_percent: number;
  inclusive: boolean;
}

export interface PhoneConfig {
  /** E.164 prefix with '+'. */
  default_dial: string;
  /** Digits a national number may carry after the dial code (regex source). */
  national_number_pattern: string;
  /** Domestic trunk prefix people type before the number, '' if none. */
  trunk_prefix: string;
  /** Digits of a national number without the trunk prefix (SA 9). */
  national_length: number;
}

export interface BrandingConfig {
  /** Text shown as "operated by <name>". null = platform itself operates the market. The logo/identity never varies. */
  operated_by: string | null;
}

export interface PaymentMethodConfig {
  /** Client-facing method id, e.g. 'card', 'apple-pay'. */
  id: string;
  /** How the method settles, e.g. 'online'. */
  kind: string;
}

export interface PaymentsConfig {
  /**
   * Gateway ids this market may use, in auto-selection order (blueprint step 8). Ids name the adapters in
   * `modules/payments/payment-gateway.ts` ('stripe' | 'tap' | 'moyasar' | 'hyperpay'). An explicit
   * PAYMENT_PROVIDER outside this list is refused for the market, never silently honoured.
   */
  gateways: string[];
  /** Payment methods advertised to clients for this market (capabilities responses read this list). */
  methods: PaymentMethodConfig[];
  /** ISO 4217 currency payments in this market settle in. In v1 it equals the market currency (no FX). */
  settlement_currency: string;
}

export interface EmergencyNumbers {
  /** Ambulance / medical emergency (SA 997, BH 999). */
  ambulance: string;
  /** Police (SA 999, BH 999). */
  police: string;
  /** Fire / civil defence (SA 998, BH 999). */
  fire: string;
  /**
   * The one number that reaches every service, where the market has one (SA 911, BH 999).
   * Absent where no unified number is verified for the market — never guessed.
   */
  unified?: string;
}

export interface MarketHoliday {
  /** Market-local calendar date, YYYY-MM-DD. */
  date: string;
  /** Stable key naming the holiday ('eid_al_fitr', 'national_day'); clients localise by key. */
  name: string;
}
}

export interface MarketConfig {
  currency: CurrencyConfig;
  tax: TaxConfig;
  /**
   * Payment gateways/methods for this market (blueprint step 8). Optional because stored config rows
   * predate it: a missing section is filled from the seed for SA only (see paymentsConfigFor in
   * `modules/payments/payment-gateway-registry.ts`); any other market without it is refused, never
   * defaulted to the Saudi gateways.
   */
  payments?: PaymentsConfig;
  /** IANA zone. */
  timezone: string;
  calendar: {
    weekend: Weekday[];
    /**
     * Dated closure days as announced instances (a Hijri feast moves every year, so the list is
     * data, republished as the next config version when a new year is announced). Absent = no
     * dated holidays recorded for the market yet — the weekend still applies.
     */
    holidays?: MarketHoliday[];
  };
  locales: { default: string; enabled: string[] };
  phone: PhoneConfig;
  emergency_numbers: EmergencyNumbers;
  branding: BrandingConfig;
}

export interface MarketInfo {
  id: string; // ISO 3166-1 alpha-2 market key, e.g. SA
  country: string;
  operator_id: string;
  status: MarketStatus;
}

export interface OperatorInfo {
  id: string;
  /** Legal entity name; null until the owner supplies it. */
  legal_name: string | null;
  tax_registration: string | null;
}
