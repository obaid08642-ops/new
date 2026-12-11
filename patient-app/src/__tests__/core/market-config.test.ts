/**
 * Step 9 (patient-app slice 1): the market the server resolves drives ConfigManager's
 * country / currency / phone-dial defaults; the SA launch values are the fallback, and a
 * failed or malformed /config/market answer changes nothing.
 */
import { config } from '../../core/config/ConfigManager';
import {
  SA_MARKET_VIEW,
  applyMarketView,
  currentEmergencyNumbers,
  loadMarketConfig,
  parseMarketView,
} from '../../core/config/market';

const SA_BODY = {
  market_id: 'SA',
  country: 'SA',
  config_version: 1,
  currency: { code: 'SAR', exponent: 2 },
  timezone: 'Asia/Riyadh',
  phone: { default_dial: '+966' },
  emergency_numbers: { ambulance: '997', police: '999', fire: '998', unified: '911' },
};

const EG_BODY = {
  market_id: 'EG',
  country: 'EG',
  config_version: 1,
  currency: { code: 'EGP', exponent: 2 },
  timezone: 'Africa/Cairo',
  phone: { default_dial: '+20' },
  emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
};

describe('parseMarketView', () => {
  it('accepts the client-view shape and extracts the consumed fields', () => {
    expect(parseMarketView(EG_BODY)).toEqual({
      market_id: 'EG',
      country: 'EG',
      currency_code: 'EGP',
      phone_dial: '+20',
      timezone: 'Africa/Cairo',
      emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
      // EG-4 additive fields: absent in an older answer -> resolved market only + launch locales.
      available_markets: ['EG'],
      locales: ['ar', 'en', 'ur', 'hi', 'bn', 'fil'],
    });
  });

  it('the emergency block falls back whole to the launch set when missing or malformed', () => {
    const { emergency_numbers: _dropped, ...noBlock } = EG_BODY;
    expect(parseMarketView(noBlock)?.emergency_numbers).toEqual(SA_MARKET_VIEW.emergency_numbers);
    expect(parseMarketView({ ...EG_BODY, emergency_numbers: { ambulance: '123', police: 'x22', fire: '180' } })?.emergency_numbers)
      .toEqual(SA_MARKET_VIEW.emergency_numbers);
    expect(parseMarketView({ ...EG_BODY, emergency_numbers: { ambulance: '123', police: '122' } })?.emergency_numbers)
      .toEqual(SA_MARKET_VIEW.emergency_numbers);
  });

  it('rejects anything off-shape', () => {
    expect(parseMarketView(null)).toBeNull();
    expect(parseMarketView('SA')).toBeNull();
    expect(parseMarketView({ ...EG_BODY, currency: { code: 'egp' } })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, currency: { code: 'EGPP' } })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, phone: { default_dial: '0020' } })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, phone: {} })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, market_id: '' })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, timezone: '' })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, timezone: undefined })).toBeNull();
  });
});

describe('market defaults in ConfigManager', () => {
  const before = {
    country: config.defaultCountry,
    currency: config.defaultCurrency,
    phone: config.defaultPhoneCode,
    timezone: config.defaultTimezone,
  };
  afterEach(() => {
    applyMarketView({
      market_id: before.country,
      country: before.country,
      currency_code: before.currency,
      phone_dial: before.phone,
      timezone: before.timezone,
      emergency_numbers: { ...SA_MARKET_VIEW.emergency_numbers },
    });
  });

  it('the shipped defaults are exactly the SA launch view', () => {
    expect(before).toEqual({
      country: SA_MARKET_VIEW.country,
      currency: SA_MARKET_VIEW.currency_code,
      phone: SA_MARKET_VIEW.phone_dial,
      timezone: SA_MARKET_VIEW.timezone,
    });
  });

  it('applyMarketView patches country, currency, dial code and time zone together and switches the emergency numbers', () => {
    applyMarketView({ market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20', timezone: 'Africa/Cairo', emergency_numbers: { ambulance: '123', police: '122', fire: '180' } });
    expect(config.defaultCountry).toBe('EG');
    expect(config.defaultCurrency).toBe('EGP');
    expect(config.defaultPhoneCode).toBe('+20');
    expect(config.defaultTimezone).toBe('Africa/Cairo');
    expect(currentEmergencyNumbers()).toEqual({ ambulance: '123', police: '122', fire: '180' });
  });

  it('a successful fetch applies the server market', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => EG_BODY }));
    const view = await loadMarketConfig(fetchImpl as never);
    expect(view).toEqual({ market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20', timezone: 'Africa/Cairo', emergency_numbers: { ambulance: '123', police: '122', fire: '180' }, available_markets: ['EG'], locales: ['ar', 'en', 'ur', 'hi', 'bn', 'fil'] });
    expect(currentEmergencyNumbers().ambulance).toBe('123');
    expect(fetchImpl).toHaveBeenCalledWith(
      `${config.apiBaseUrl}/config/market`,
      { headers: { Accept: 'application/json' } },
    );
    expect(config.defaultCurrency).toBe('EGP');
  });

  it('a failed, refused or malformed fetch keeps the current defaults and never throws', async () => {
    const offline = jest.fn(async () => { throw new Error('offline'); });
    await expect(loadMarketConfig(offline as never)).resolves.toMatchObject({ currency_code: config.defaultCurrency });
    const refused = jest.fn(async () => ({ ok: false, json: async () => ({}) }));
    await loadMarketConfig(refused as never);
    const malformed = jest.fn(async () => ({ ok: true, json: async () => ({ nope: true }) }));
    await loadMarketConfig(malformed as never);
    expect(config.defaultCountry).toBe(before.country);
    expect(config.defaultCurrency).toBe(before.currency);
    expect(config.defaultPhoneCode).toBe(before.phone);
    expect(config.defaultTimezone).toBe(before.timezone);
  });

  it('the SA body applies to exactly the shipped defaults (golden)', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => SA_BODY }));
    await loadMarketConfig(fetchImpl as never);
    expect(config.defaultCountry).toBe('SA');
    expect(config.defaultCurrency).toBe('SAR');
    expect(config.defaultPhoneCode).toBe('+966');
    expect(config.defaultTimezone).toBe('Asia/Riyadh');
  });
});
