/**
 * M-08 (F-2): ConfigManager's supportedCountries names only markets the backend
 * actually serves. The shipped default is the launch market (the 11-country list
 * advertised 10 countries with no market behind them); applying the server-resolved
 * market widens the list with exactly that served market, and a failed fetch
 * (offline) leaves the list untouched.
 */
import { config } from '../../core/config/ConfigManager';
import {
  SA_MARKET_VIEW,
  applyMarketView,
  loadMarketConfig,
} from '../../core/config/market';

describe('supportedCountries (M-08 / F-2)', () => {
  afterEach(() => {
    applyMarketView(SA_MARKET_VIEW);
  });

  it('the shipped list is the launch market only — no unserved country is advertised', () => {
    expect(config.supportedCountries).toEqual(['SA']);
  });

  it('applying a server-resolved market adds exactly that served market', () => {
    applyMarketView({ market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20', timezone: 'Africa/Cairo', emergency_numbers: { ambulance: '123', police: '122', fire: '180' } });
    expect(config.supportedCountries).toEqual(['SA', 'EG']);
  });

  it('applying the launch market keeps the list at the launch market', () => {
    applyMarketView(SA_MARKET_VIEW);
    expect(config.supportedCountries).toEqual(['SA']);
  });

  it('a failed market fetch leaves the list untouched', async () => {
    const offline = jest.fn(async () => { throw new Error('offline'); });
    await loadMarketConfig(offline as never);
    expect(config.supportedCountries).toEqual(['SA']);
  });
});
