import {
  APP_NAMES, EGYPT_ORIGIN, MOBILE_TEST_TOOL_PAID_SUBSCRIPTION, agentPaymentMode,
  doctorPageIndexable, egyptDefaultFlipAllowed, guestConversionChannel,
  insurancePublicPagesEnabled, medicineTextPublishable, publicDoctorRatingsEnabled,
} from './phase4-decision-gates';

describe('Phase 4 decision gates (items 44-49, approved 2026-12-13)', () => {
  it('44 insurance public pages: closed at 0/29 licences even with flag on', () => {
    expect(insurancePublicPagesEnabled({ flagOn: true, licencesVerified: 0, licencesTotal: 29 })).toBe(false);
    expect(insurancePublicPagesEnabled({ flagOn: false, licencesVerified: 29, licencesTotal: 29 })).toBe(false);
    expect(insurancePublicPagesEnabled({ flagOn: true, licencesVerified: 29, licencesTotal: 29 })).toBe(true);
  });
  it('45 Egypt origin + flip: eg.nabd.plus, flip only when all gates close', () => {
    expect(EGYPT_ORIGIN).toBe('https://eg.nabd.plus');
    expect(egyptDefaultFlipAllowed({ lawyerGatesClosed: true, licensedProvidersLive: true, catalogueLicensed: false })).toBe(false);
    expect(egyptDefaultFlipAllowed({ lawyerGatesClosed: true, licensedProvidersLive: true, catalogueLicensed: true })).toBe(true);
  });
  it('45 grader internal thresholds (D3) + public ratings need real bookings', () => {
    expect(doctorPageIndexable({ hasSpecialty: true, hasFees: true, dimensionsMet: 5, bioChars: 120 })).toBe(true);
    expect(doctorPageIndexable({ hasSpecialty: true, hasFees: false, dimensionsMet: 6, bioChars: 500 })).toBe(false);
    expect(publicDoctorRatingsEnabled({ flagOn: true, completedBookings: 0, ratingsCount: 10 })).toBe(false);
    expect(publicDoctorRatingsEnabled({ flagOn: true, completedBookings: 5, ratingsCount: 3 })).toBe(true);
  });
  it('45 medicine text: only licensed/reviewed sources publish', () => {
    expect(medicineTextPublishable({ source: 'generated' })).toBe(false);
    expect(medicineTextPublishable({ source: 'eda_national_formulary' })).toBe(false);
    expect(medicineTextPublishable({ source: 'eda_national_formulary', licenceRef: 'EDA-REF' })).toBe(true);
    expect(medicineTextPublishable({ source: 'original_pharmacist_reviewed', pharmacistReviewRef: 'REV-1' })).toBe(true);
  });
  it('46 guest channel: WhatsApp first, SMS fallback, none = fail-closed', () => {
    expect(guestConversionChannel({ whatsappConfigured: true, smsConfigured: true })).toBe('whatsapp');
    expect(guestConversionChannel({ whatsappConfigured: false, smsConfigured: true })).toBe('sms');
    expect(guestConversionChannel({ whatsappConfigured: false, smsConfigured: false })).toBeNull();
  });
  it('47 agent payment: link with consent only, autonomous refused', () => {
    expect(agentPaymentMode({ explicitConsent: true, autonomous: false })).toBe('payment_link');
    expect(agentPaymentMode({ explicitConsent: true, autonomous: true })).toBe('refused');
    expect(agentPaymentMode({ explicitConsent: false, autonomous: false })).toBe('refused');
  });
  it('48/49 names kept, no paid mobile-test subscription', () => {
    expect(APP_NAMES).toEqual({ patient: 'Nabd Plus', web: 'Nabd Plus', provider: 'Nabd Doctor' });
    expect(MOBILE_TEST_TOOL_PAID_SUBSCRIPTION).toBe(false);
  });
});
