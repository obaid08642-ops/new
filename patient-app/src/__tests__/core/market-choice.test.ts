/**
 * EG-4 country choice (patient-app): persistence, choice-only hint on the config
 * read, automatic clears, and Egypt device language restricted to ar/en.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applyRemoteConfig, config } from '../../core/config/ConfigManager';
import {
  MARKET_CHOICE_STORAGE_KEY,
  SA_MARKET_VIEW,
  applyMarketView,
  loadMarketConfig,
  parseMarketChoice,
  setMarketChoice,
} from '../../core/config/market';
import { pickDeviceLanguage } from '../../i18n/deviceLanguage';

const EG_BODY = {
  market_id: 'EG', country: 'EG', config_version: 1,
  currency: { code: 'EGP', exponent: 2 }, timezone: 'Africa/Cairo',
  phone: { default_dial: '+20' },
  emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
  available_markets: [{ market_id: 'SA', country: 'SA' }, { market_id: 'EG', country: 'EG' }],
  locales: { default: 'ar', enabled: ['ar', 'en'] },
  resolution_source: 'choice',
};

afterEach(async () => {
  applyMarketView(SA_MARKET_VIEW);
  applyRemoteConfig({ marketChoice: null });
  await AsyncStorage.removeItem(MARKET_CHOICE_STORAGE_KEY);
});

describe('parseMarketChoice', () => {
  it('accepts ISO2 only', () => {
    expect(parseMarketChoice('eg')).toBe('EG');
    for (const v of [null, undefined, '', 'EGY', 'E1', 7]) expect(parseMarketChoice(v)).toBeNull();
  });
});

describe('setMarketChoice', () => {
  it('persists the choice, sends it as the hint, and applies the resolved market', async () => {
    const seen: Array<Record<string, string> | undefined> = [];
    const fetchImpl = jest.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers);
      return { ok: true, json: async () => EG_BODY };
    });
    const view = await setMarketChoice('EG', fetchImpl as never);
    expect(view.market_id).toBe('EG');
    expect(config.marketChoice).toBe('EG');
    expect(config.availableMarkets).toEqual(['SA', 'EG']);
    expect(config.marketLocales).toEqual(['ar', 'en']);
    expect(seen[0]?.['x-market']).toBe('EG');
    await expect(AsyncStorage.getItem(MARKET_CHOICE_STORAGE_KEY)).resolves.toBe('EG');
  });

  it('automatic clears persistence and sends no hint (account/IP/default resolve server-side)', async () => {
    await AsyncStorage.setItem(MARKET_CHOICE_STORAGE_KEY, 'EG');
    applyRemoteConfig({ marketChoice: 'EG' });
    const seen: Array<Record<string, string> | undefined> = [];
    const fetchImpl = jest.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers);
      return { ok: true, json: async () => EG_BODY };
    });
    await setMarketChoice(null, fetchImpl as never);
    expect(config.marketChoice).toBeNull();
    expect(seen[0]?.['x-market']).toBeUndefined();
    await expect(AsyncStorage.getItem(MARKET_CHOICE_STORAGE_KEY)).resolves.toBeNull();
  });

  it('restores a persisted choice at startup load', async () => {
    await AsyncStorage.setItem(MARKET_CHOICE_STORAGE_KEY, 'EG');
    const seen: Array<Record<string, string> | undefined> = [];
    const fetchImpl = jest.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers);
      return { ok: true, json: async () => EG_BODY };
    });
    await loadMarketConfig(fetchImpl as never);
    expect(config.marketChoice).toBe('EG');
    expect(seen[0]?.['x-market']).toBe('EG');
  });
});

describe('Egypt device language (ar/en only, manual override elsewhere)', () => {
  it('Urdu device in Egypt gets English; Arabic/English devices keep theirs', () => {
    expect(pickDeviceLanguage([{ languageCode: 'ur' }], ['ar', 'en'])).toBe('en');
    expect(pickDeviceLanguage([{ languageCode: 'ar' }], ['ar', 'en'])).toBe('ar');
    expect(pickDeviceLanguage([{ languageCode: 'en' }], ['ar', 'en'])).toBe('en');
    expect(pickDeviceLanguage([], ['ar', 'en'])).toBe('ar');
  });
  it('Saudi behaviour unchanged without a market restriction', () => {
    expect(pickDeviceLanguage([{ languageCode: 'ur' }])).toBe('ur');
    expect(pickDeviceLanguage([])).toBe('ar');
  });
});
