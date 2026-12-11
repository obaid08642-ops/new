import { marketLaunchBlockers } from './market-launch-readiness';
import { EG_CONFIG_V1, EG_MARKET, EG_OPERATOR } from './eg-market.seed';
import { SA_CONFIG_V1, SA_MARKET, SA_OPERATOR } from './sa-market.seed';
import { MarketConfig } from './market-config.types';

const clone = (c: MarketConfig): MarketConfig => JSON.parse(JSON.stringify(c));

describe('marketLaunchBlockers', () => {
  it('a live market reports no blockers (pre-launch gate, not a retroactive audit)', () => {
    expect(marketLaunchBlockers(SA_MARKET, SA_OPERATOR, SA_CONFIG_V1)).toEqual([]);
  });

  it('Egypt today: legal identity, tax confirmation and online payments are the blockers', () => {
    expect(marketLaunchBlockers(EG_MARKET, EG_OPERATOR, EG_CONFIG_V1)).toEqual([
      'operator_legal_name_missing',
      'operator_tax_registration_missing',
      'tax_scheme_unconfirmed:eg-vat-unconfirmed',
      'online_payments_not_configured',
    ]);
  });

  it('clears each blocker only when the real value lands — never by default', () => {
    const operator = { id: EG_OPERATOR.id, legal_name: 'Example EG Operator', tax_registration: '000-000-000' };
    const config = clone(EG_CONFIG_V1);
    config.tax = { scheme: 'eg-vat', vat_percent: 14, inclusive: false };
    config.payments = { gateways: ['example-gateway'], methods: [{ id: 'card', kind: 'online' }], settlement_currency: 'EGP' };
    expect(marketLaunchBlockers(EG_MARKET, operator, config)).toEqual([]);
  });

  it('a missing operator row and a missing config are named, not defaulted', () => {
    expect(marketLaunchBlockers(EG_MARKET, null, null)).toEqual(['operator_missing', 'config_missing']);
  });

  it('an invalid config surfaces its validator problems as blockers', () => {
    const config = clone(EG_CONFIG_V1);
    config.payments = { gateways: [], methods: [{ id: 'card', kind: 'online' }], settlement_currency: 'SAR' };
    const blockers = marketLaunchBlockers(EG_MARKET, EG_OPERATOR, config);
    expect(blockers.some((b) => b.startsWith('config_invalid:payments.gateways'))).toBe(true);
    expect(blockers.some((b) => b.includes('settlement_currency must equal'))).toBe(true);
  });
});
