import { marketCurrency, marketVatRateOverride } from './market-tax';
import { runWithMarketContext, MarketContext } from '../modules/markets/market-context';
import { EG_CONFIG_V1 } from '../modules/markets/eg-market.seed';
import { SA_CONFIG_V1 } from '../modules/markets/sa-market.seed';

const ctx = (market_id: string, config: MarketContext['config'], currency: string): MarketContext => ({
  market_id, country: market_id, operator_id: 'op', currency, timezone: config.timezone,
  config_version: 1, source: 'default', config,
});

describe('per-market tax gate', () => {
  it('no context / SA: legacy finance_config path (undefined override)', () => {
    expect(marketVatRateOverride()).toBeUndefined();
    runWithMarketContext(ctx('SA', SA_CONFIG_V1, 'SAR'), () => {
      expect(marketVatRateOverride()).toBeUndefined();
      expect(marketCurrency('SAR')).toBe('SAR');
    });
  });
  it('Egypt unconfirmed scheme: no VAT line, never Saudi 15%', () => {
    runWithMarketContext(ctx('EG', EG_CONFIG_V1, 'EGP'), () => {
      expect(marketVatRateOverride()).toBeNull();
      expect(marketCurrency('SAR')).toBe('EGP');
    });
  });
  it('confirmed non-SA scheme uses its own config rate', () => {
    const cfg = { ...EG_CONFIG_V1, tax: { scheme: 'eg-vat', vat_percent: 14, inclusive: false } };
    runWithMarketContext(ctx('EG', cfg, 'EGP'), () => {
      expect(marketVatRateOverride()).toBeCloseTo(0.14);
    });
  });
});
