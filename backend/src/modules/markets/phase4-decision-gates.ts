/**
 * Phase 4 owner decisions (LAUNCH-INVENTORY items 44-49), executed per the
 * owner/lawyer-approved recommendations of 2026-12-13
 * (OWNER-LAWYER-DECISIONS-1213-AR.md A6-A13, A20, D3). Pure gates: every
 * value that is not in the approved file is an empty fail-closed slot,
 * never an invented number. Egypt stays draft, insurance display-only,
 * no BNPL, no money-holding wallet.
 */

/** 44 / A6: public insurer pages stay closed until every row's licence is
 * verified from FRA and the owner flag is explicitly on. Display of a
 * provider's contracted insurers is unaffected (display-only). */
export function insurancePublicPagesEnabled(o: { flagOn: boolean; licencesVerified: number; licencesTotal: number }): boolean {
  return o.flagOn && o.licencesTotal > 0 && o.licencesVerified === o.licencesTotal;
}

/** 45 / A7: Egypt origin is eg.nabd.plus first (.eg later, A18). The
 * SA->EG default flip happens only after lawyer gates, real licensed
 * providers and a licensed catalogue — all three, fail-closed. */
export const EGYPT_ORIGIN = 'https://eg.nabd.plus';
export function egyptDefaultFlipAllowed(o: { lawyerGatesClosed: boolean; licensedProvidersLive: boolean; catalogueLicensed: boolean }): boolean {
  return o.lawyerGatesClosed && o.licensedProvidersLive && o.catalogueLicensed;
}

/** 45 / A8 + D3: doctor completeness grader is internal (indexing) first;
 * public patient ratings stay off until real completed bookings exist to
 * rate and the owner flag is on. Thresholds are the approved D3 set. */
export const DOCTOR_GRADER_THRESHOLDS = { minDimensions: 5, dimensions: 6, minBioChars: 120, minRatings: 3 } as const;
export function doctorPageIndexable(o: { hasSpecialty: boolean; hasFees: boolean; dimensionsMet: number; bioChars: number }): boolean {
  return o.hasSpecialty && o.hasFees && o.dimensionsMet >= DOCTOR_GRADER_THRESHOLDS.minDimensions && o.bioChars >= DOCTOR_GRADER_THRESHOLDS.minBioChars;
}
export function publicDoctorRatingsEnabled(o: { flagOn: boolean; completedBookings: number; ratingsCount: number }): boolean {
  return o.flagOn && o.completedBookings > 0 && o.ratingsCount >= DOCTOR_GRADER_THRESHOLDS.minRatings;
}

/** 45 / A13: medicine description/uses text publishes only from a licensed
 * source: EDA national formulary by active ingredient, a licensed
 * commercial source, or short original text with pharmacist review.
 * Generated/translated text with no source reference never publishes. */
export type MedicineTextSource = 'eda_national_formulary' | 'licensed_commercial' | 'original_pharmacist_reviewed';
export function medicineTextPublishable(o: { source?: string; licenceRef?: string; pharmacistReviewRef?: string }): boolean {
  if (o.source === 'eda_national_formulary') return !!o.licenceRef?.trim();
  if (o.source === 'licensed_commercial') return !!o.licenceRef?.trim();
  if (o.source === 'original_pharmacist_reviewed') return !!o.pharmacistReviewRef?.trim();
  return false;
}

/** 46 / A9: guest conversion proves phone ownership once (not patient
 * 2FA): WhatsApp OTP first, SMS fallback. No channel configured =
 * fail-closed (feature unavailable), never conversion without proof. */
export function guestConversionChannel(o: { whatsappConfigured: boolean; smsConfigured: boolean }): 'whatsapp' | 'sms' | null {
  if (o.whatsappConfigured) return 'whatsapp';
  if (o.smsConfigured) return 'sms';
  return null;
}

/** 47 / A10: AI-agent booking ends in a human-paid payment link with
 * explicit per-booking consent and an audit record. Autonomous agent
 * payment is refused outright (money freeze + owner rules). The link
 * itself is Phase 5 money work: prepared locally, not pushed. */
export function agentPaymentMode(o: { explicitConsent: boolean; autonomous: boolean }): 'payment_link' | 'refused' {
  if (o.autonomous || !o.explicitConsent) return 'refused';
  return 'payment_link';
}

/** 48 / A12: names stay as approved — patient/web «Nabd Plus»,
 * provider «Nabd Doctor». No rename before launch. */
export const APP_NAMES = { patient: 'Nabd Plus', web: 'Nabd Plus', provider: 'Nabd Doctor' } as const;

/** 49 / A3+A20: maternity staged images are built (weeks 3-40, merged,
 * owner upload + OB/GYN review still owed — not a code gate). Mobile
 * agent-testing: no paid subscription; free alternatives only. */
export const MOBILE_TEST_TOOL_PAID_SUBSCRIPTION = false;
