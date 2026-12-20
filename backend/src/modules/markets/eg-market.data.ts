import { AddressTemplate } from './plugins/address-template';
import { registerAddressTemplate, registerIdentityPlugin } from './plugins/registry';
import { registerLicenceTypes } from './licences/licence-types';
import { registerOnboardingFieldSets } from './licences/onboarding-field-sets';
import { IdentityPlugin, maskLast3 } from './plugins/identity.plugin';
import { LicenceType } from './licences/licence-types';
import { OnboardingFieldSet } from './licences/onboarding-field-sets';
import { EG_MARKET_ID } from './eg-market.seed';

/**
 * Egypt licence types, onboarding field sets, identity and address data.
 * Registered by MarketsService.seedEgyptDraft(); the market stays `draft` (unserved)
 * until the governed pilot flip, so registration alone enables no Egypt traffic.
 *
 * Every entry is DRAFT, derived from docs/research/eg-provider-licensing.md
 * (2026-12-04): Egypt authorises in two tracks — the PERSON (MoHP register +
 * syndicate enrolment: doctors Law 415/1954, pharmacists Law 127/1955, nurses Law
 * 115/1976) and the PREMISES (facility licence under Law 51/1981 via the governorate
 * Health Affairs Directorate, Free Treatment Department; syndicate facility
 * registration first). Exact licence names, issuers and document lists must be
 * confirmed by Egyptian counsel before this data is relied on (research Q-list).
 */

const PRACTITIONERS = ['doctor', 'nursing', 'home_care', 'pharmacy'] as const;
const FACILITIES = ['hospital', 'clinic', 'lab', 'radiology'] as const;
const ALL_TYPES = ['doctor', 'pharmacy', 'hospital', 'clinic', 'lab', 'radiology', 'home_care', 'nursing'] as const;

export const EG_LICENCE_TYPES: readonly LicenceType[] = [
  {
    id: 'eg-syndicate-registration',
    jurisdiction: 'EG',
    issuer: 'competent-professional-syndicate', // Medical / Pharmacists / Nursing syndicate per profession
    provider_types: PRACTITIONERS,
    has_expiry: false, // enrolment is standing; the practice licence below carries the renewal cycle
    verification: 'admin_document_review', // only public lookup: the EMS doctor specialty inquiry (research §2)
  },
  {
    id: 'eg-mohp-practice-licence',
    jurisdiction: 'EG',
    issuer: 'ministry-of-health-and-population',
    provider_types: PRACTITIONERS,
    // Historically lifelong for Egyptians; Law 12/2022 (Egyptian Health Council) phases in a
    // 5-year CPD-linked renewal by graduation cohort — expiry is read from the document, never computed.
    has_expiry: true,
    verification: 'admin_document_review',
  },
  {
    id: 'eg-eda-pharmacy-licence',
    jurisdiction: 'EG',
    issuer: 'egyptian-drug-authority', // pharmacy premises + pharmacist licensing via EDA (Law 151/2019; profession under Law 127/1955)
    provider_types: ['pharmacy'],
    has_expiry: true,
    verification: 'admin_document_review', // no public pharmacy licence lookup found (research Q-list)
  },
  {
    id: 'eg-lab-register-367-1954',
    jurisdiction: 'EG',
    issuer: 'ministry-of-health-and-population', // lab professionals enrol in one of four MoHP registers (Law 367/1954)
    provider_types: ['lab'],
    has_expiry: true,
    verification: 'admin_document_review',
  },
  {
    id: 'eg-radiation-licence',
    jurisdiction: 'EG',
    issuer: 'unresolved-mohp-or-enrra', // DRAFT: radiation layer split between MoHP (Law 59/1960) and ENRRA (Law 7/2010) — research Q7, do not rely
    provider_types: ['radiology'],
    has_expiry: true,
    verification: 'admin_document_review',
  },
  {
    id: 'eg-facility-licence-51-1981',
    jurisdiction: 'EG',
    issuer: 'governorate-health-affairs-directorate-free-treatment', // premises-specific; cancelled on move/rebuild
    provider_types: FACILITIES,
    has_expiry: true, // 2025 MoHP digital licences carry a QR code and support renewal (research §1.2)
    verification: 'admin_document_review',
  },
];
// NOTE: home_care rides the practitioner track (the individual nurse's syndicate +
// MoHP licence is the only sourced licence). Whether a home-care AGENCY needs its own
// facility/company licence is the research's top unresolved item (Q11 / EG-L3) — no
// agency licence type is encoded until counsel answers. The authoritative full list
// (24 licence-type entries + per-type field sets) is docs/research/eg-provider-licensing.md §9;
// this file carries the launch-relevant subset and must be reconciled against §9 at wiring time.

const f = (key: string, kind: 'text' | 'date' | 'iban' | 'document' | 'list', required: boolean, licence_type?: string) => ({
  key,
  kind,
  required,
  ...(licence_type ? { licence_type } : {}),
});

/**
 * Onboarding field sets per provider type (DRAFT). Person-track types collect the
 * syndicate + practice-licence pair; facilities collect the premises licence.
 * `specialty` is stored verbatim from the syndicate register — Law 13/2025 prohibits
 * practising/advertising outside the licensed specialisation (research §1.6).
 * Company-formed providers additionally carry commercial-register + tax-card
 * documents (research §1.3); solo practitioners are NOT assumed to have them.
 */
export const EG_ONBOARDING: readonly OnboardingFieldSet[] = ALL_TYPES.map((t): OnboardingFieldSet => {
  const practitioner = (PRACTITIONERS as readonly string[]).includes(t);
  if (practitioner) {
    return {
      market: EG_MARKET_ID,
      provider_type: t,
      fields: [
        f('syndicate_registration_number', 'text', true, 'eg-syndicate-registration'),
        f('license_number', 'text', true, 'eg-mohp-practice-licence'),
        f('license_expiry_date', 'date', false, 'eg-mohp-practice-licence'),
        ...(t === 'doctor' ? [f('registered_specialty', 'text', true)] : []),
        f('national_id', 'document', true),
        f('license_documents', 'document', true),
        f('iban', 'iban', false),
      ],
    };
  }
  return {
    market: EG_MARKET_ID,
    provider_type: t,
    fields: [
      f('facility_licence_number', 'text', true, 'eg-facility-licence-51-1981'),
      f('license_expiry_date', 'date', false, 'eg-facility-licence-51-1981'),
      f('syndicate_facility_registration', 'document', true),
      f('commercial_register', 'document', false), // companies only (research §1.3)
      f('tax_card', 'document', false), // companies / formal trade (research §1.3)
      f('license_documents', 'document', true),
      f('iban', 'iban', false),
    ],
  };
});

/**
 * Egyptian national ID: 14 digits. DRAFT rule — digits and length only; the embedded
 * birth-date/century structure and any check digit are NOT encoded until confirmed
 * (research Q-list). Masking mirrors the BH test plugin's last-3 convention.
 */
export const egIdentityPlugin: IdentityPlugin = {
  type_id: 'eg-national-id-draft',
  normalise(raw: unknown): string | null {
    const v = typeof raw === 'string' ? raw.replace(/[\s-]/g, '') : '';
    return /^\d{14}$/.test(v) ? v : null;
  },
  mask: maskLast3,
};

/** Address shape: governorate-first (facility licences are governorate-issued). DRAFT. */
export const EG_ADDRESS_TEMPLATE: AddressTemplate = {
  id: 'eg-governorate-district-street',
  fields: [
    { key: 'governorate', required: true },
    { key: 'city', required: true },
    { key: 'district', required: false },
    { key: 'street', required: true },
    { key: 'building', required: false },
    { key: 'landmark', required: false },
  ],
  verification: null,
};

let registered = false;
/** Registers EG plugins/data. Idempotent. Market remains draft/unserved until pilot flip. */
export function registerEgyptMarketData(): void {
  if (registered) return;
  registerIdentityPlugin(EG_MARKET_ID, egIdentityPlugin);
  registerAddressTemplate(EG_MARKET_ID, EG_ADDRESS_TEMPLATE);
  registerLicenceTypes(EG_MARKET_ID, EG_LICENCE_TYPES);
  registerOnboardingFieldSets(EG_MARKET_ID, EG_ONBOARDING);
  registered = true;
}
