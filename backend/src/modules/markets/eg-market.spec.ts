import { EG_CONFIG_V1, EG_MARKET, EG_OPERATOR } from './eg-market.seed';
import { EG_LICENCE_TYPES, EG_ONBOARDING, egIdentityPlugin } from './eg-market.data';
import { validateMarketConfig } from './market-config.validate';

describe('Egypt draft market', () => {
  it('is draft (unserved) with unassigned operator — no invented legal identity', () => {
    expect(EG_MARKET).toMatchObject({ id: 'EG', country: 'EG', status: 'draft' });
    expect(EG_OPERATOR.legal_name).toBeNull();
    expect(EG_OPERATOR.tax_registration).toBeNull();
  });
  it('config validates: EGP/2, Africa/Cairo, ar/en only, +20, cash-on-service offline-only', () => {
    expect(validateMarketConfig(EG_CONFIG_V1)).toEqual([]);
    expect(EG_CONFIG_V1.currency).toEqual({ code: 'EGP', exponent: 2 });
    expect(EG_CONFIG_V1.timezone).toBe('Africa/Cairo');
    expect(EG_CONFIG_V1.locales).toEqual({ default: 'ar', enabled: ['ar', 'en'] });
    expect(EG_CONFIG_V1.payments?.gateways).toEqual([]);
    expect(EG_CONFIG_V1.payments?.methods).toEqual([{ id: 'cash-on-service', kind: 'offline' }]);
  });
  it('offline-only exception does not allow an online method with zero gateways', () => {
    const bad = { ...EG_CONFIG_V1, payments: { gateways: [], methods: [{ id: 'card', kind: 'online' }], settlement_currency: 'EGP' } };
    expect(validateMarketConfig(bad)).toContain('payments.gateways must list gateway ids');
  });
  it('licence/onboarding data covers every provider type, Egypt-scoped', () => {
    expect(EG_LICENCE_TYPES.every((l) => l.jurisdiction === 'EG')).toBe(true);
    expect(EG_ONBOARDING.map((o) => o.provider_type).sort()).toEqual(
      ['clinic', 'doctor', 'home_care', 'hospital', 'lab', 'nursing', 'pharmacy', 'radiology'].sort(),
    );
    expect(EG_ONBOARDING.every((o) => o.market === 'EG' && o.fields.length > 0)).toBe(true);
  });
  it('national ID plugin accepts 14 digits only', () => {
    expect(egIdentityPlugin.normalise('12345678901234')).toBe('12345678901234');
    expect(egIdentityPlugin.normalise('1234567890')).toBeNull();
    expect(egIdentityPlugin.normalise('abcdefghijklmn')).toBeNull();
  });
});
