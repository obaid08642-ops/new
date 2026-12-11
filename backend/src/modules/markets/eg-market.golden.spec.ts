import { EG_CONFIG_V1, EG_MARKET, EG_OPERATOR } from './eg-market.seed';
import { validateMarketConfig } from './market-config.validate';
import { marketLaunchBlockers } from './market-launch-readiness';

// Egypt full-settings pins (owner 2026-12-11: EG+SA launch together, EG possibly
// first; .eg domain later). Every value below is either a public fact (EGP,
// Africa/Cairo, +20, emergency numbers) or an explicit placeholder that must
// stay null/unconfirmed until the owner/lawyer/accountant supplies the real
// one — these assertions exist so no placeholder silently becomes a "fact".
describe('Egypt market settings (draft, not served)', () => {
  it('is a valid config by the same validator publishConfig enforces', () => {
    expect(validateMarketConfig(JSON.parse(JSON.stringify(EG_CONFIG_V1)))).toEqual([]);
  });

  it('pins currency, timezone, locales and phone rules', () => {
    expect(EG_CONFIG_V1.currency).toEqual({ code: 'EGP', exponent: 2 });
    expect(EG_CONFIG_V1.timezone).toBe('Africa/Cairo');
    expect(EG_CONFIG_V1.locales).toEqual({ default: 'ar', enabled: ['ar', 'en'] });
    expect(EG_CONFIG_V1.phone.default_dial).toBe('+20');
    expect(EG_CONFIG_V1.calendar.weekend).toEqual(['friday', 'saturday']);
    expect(EG_CONFIG_V1.emergency_numbers).toEqual({ ambulance: '123', police: '122', fire: '180' });
  });

  it('keeps operator legal values null — never invented', () => {
    expect(EG_OPERATOR.legal_name).toBeNull();
    expect(EG_OPERATOR.tax_registration).toBeNull();
    expect(EG_CONFIG_V1.branding.operated_by).toBeNull();
    expect(EG_MARKET.status).toBe('draft');
  });

  it('keeps tax unconfirmed and payments cash-only, fail-closed', () => {
    // 14% is the statutory standard rate held as a placeholder only; the
    // scheme name says unconfirmed so nothing may compute tax from it yet
    // (health services are VAT-exempt; commission treatment needs counsel).
    expect(EG_CONFIG_V1.tax.scheme).toBe('eg-vat-unconfirmed');
    expect(EG_CONFIG_V1.payments).toEqual({
      gateways: [],
      methods: [{ id: 'cash-on-service', kind: 'offline' }],
      settlement_currency: 'EGP',
    });
  });

  it('reports exactly the named launch blockers, nothing hidden', () => {
    expect(marketLaunchBlockers(EG_MARKET, EG_OPERATOR, EG_CONFIG_V1)).toEqual([
      'operator_legal_name_missing',
      'operator_tax_registration_missing',
      'tax_scheme_unconfirmed:eg-vat-unconfirmed',
      'online_payments_not_configured',
    ]);
  });
});
