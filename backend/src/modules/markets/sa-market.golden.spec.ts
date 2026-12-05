import { RIYADH_TZ } from '../../common/riyadh-clock';
import { DEFAULT_VAT_PERCENT } from '../../common/commission-defaults';
import { EMERGENCY_LINE } from '../chat/consultation-window';
import { REVENUE_TZ } from '../provider-ops/revenue-by-month';
import { SA_CONFIG_V1, SA_MARKET, SA_OPERATOR } from './sa-market.seed';
import { validateMarketConfig } from './market-config.validate';

/** The SA row must say exactly what the code says today. Step 2 deletes the constants; these tests keep the data honest until then. */
describe('SA market config equals today\'s hard-wired values', () => {
  it('time zone is the clock and revenue zone', () => {
    expect(SA_CONFIG_V1.timezone).toBe(RIYADH_TZ);
    expect(SA_CONFIG_V1.timezone).toBe(REVENUE_TZ);
  });
  it('VAT percent is the finance default; the invoice constant is its fraction (billing.module.ts VAT_RATE = 0.15)', () => {
    expect(SA_CONFIG_V1.tax.vat_percent).toBe(DEFAULT_VAT_PERCENT);
    expect(SA_CONFIG_V1.tax.vat_percent / 100).toBe(0.15);
    expect(SA_CONFIG_V1.tax.inclusive).toBe(false);
  });
  it('emergency line is 997', () => expect(SA_CONFIG_V1.emergency_numbers.ambulance).toBe(EMERGENCY_LINE));
  it('emergency numbers are the CST numbering-plan codes (997/999/998, unified 911)', () => {
    expect(SA_CONFIG_V1.emergency_numbers).toEqual({ ambulance: '997', police: '999', fire: '998', unified: '911' });
  });
  it('currency is SAR with halalas', () => expect(SA_CONFIG_V1.currency).toEqual({ code: 'SAR', exponent: 2 }));
  it('locales are the six shipped ones, Arabic first', () => {
    expect(SA_CONFIG_V1.locales).toEqual({ default: 'ar', enabled: ['ar', 'en', 'ur', 'hi', 'bn', 'fil'] });
  });
  it('phone: +966, 9-digit mobile starting 5, trunk 0 (auth.service.ts canonical form)', () => {
    const p = SA_CONFIG_V1.phone;
    expect(p.default_dial).toBe('+966');
    const re = new RegExp(p.national_number_pattern);
    expect(re.test('501234567')).toBe(true);
    expect(re.test('401234567')).toBe(false);
    expect(re.test('50123456')).toBe(false);
    expect(p.trunk_prefix).toBe('0');
  });
  it('weekend is Friday and Saturday', () => expect(SA_CONFIG_V1.calendar.weekend).toEqual(['friday', 'saturday']));
  it('holidays are the four official ones as dated instances, 2026 + 2027 (Labor Law art. 112 durations, Umm al-Qura feast dates)', () => {
    const h = SA_CONFIG_V1.calendar.holidays ?? [];
    expect(h).toHaveLength(20);
    expect(h.filter((x) => x.name === 'founding_day').map((x) => x.date)).toEqual(['2026-02-22', '2027-02-22']);
    expect(h.filter((x) => x.name === 'national_day').map((x) => x.date)).toEqual(['2026-09-23', '2027-09-23']);
    expect(h.filter((x) => x.name === 'eid_al_fitr').map((x) => x.date)).toEqual(['2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12']);
    expect(h.filter((x) => x.name === 'eid_al_adha').map((x) => x.date)).toEqual(['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2027-05-15', '2027-05-16', '2027-05-17', '2027-05-18']);
    expect(validateMarketConfig(SA_CONFIG_V1)).toEqual([]);
  });
  it('payments (step 8): gateway auto-order is selectGateway\'s order and methods are the capabilities list', () => {
    // The insertion order of REQUIRED_KEY in modules/payments/payment-gateway.ts, which selectGateway iterates.
    expect(SA_CONFIG_V1.payments?.gateways).toEqual(['stripe', 'tap', 'moyasar', 'hyperpay']);
    // The exact list getPharmacyCapabilities/getConsultationCapabilities advertised before step 8.
    expect(SA_CONFIG_V1.payments?.methods).toEqual([
      { id: 'card', kind: 'online' },
      { id: 'apple-pay', kind: 'online' },
      { id: 'google-pay', kind: 'online' },
    ]);
    expect(SA_CONFIG_V1.payments?.settlement_currency).toBe('SAR');
  });
  it('no partner text: the platform operates SA', () => expect(SA_CONFIG_V1.branding.operated_by).toBeNull());
  it('is valid, and the seed objects are consistent', () => {
    expect(validateMarketConfig(SA_CONFIG_V1)).toEqual([]);
    expect(SA_MARKET.operator_id).toBe(SA_OPERATOR.id);
    expect(SA_MARKET.id).toBe('SA');
  });
});
