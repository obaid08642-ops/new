import { validateMarketConfig } from './market-config.validate';
import { SA_CONFIG_V1 } from './sa-market.seed';
import { EG_CONFIG_V1 } from './eg-market.seed';
import { MarketConfig } from './market-config.types';

const clone = (): MarketConfig => JSON.parse(JSON.stringify(SA_CONFIG_V1));

describe('validateMarketConfig', () => {
  it('accepts a 3-decimal currency (internal test market shape)', () => {
    const c = clone();
    c.currency = { code: 'BHD', exponent: 3 };
    c.timezone = 'Asia/Bahrain';
    if (c.payments) c.payments.settlement_currency = 'BHD';
    expect(validateMarketConfig(c)).toEqual([]);
  });
  it('accepts a config without the optional unified number', () => {
    const c = clone();
    delete c.emergency_numbers.unified;
    expect(validateMarketConfig(c)).toEqual([]);
  });
  it('accepts the BH shape: one number for every service', () => {
    const c = clone();
    c.emergency_numbers = { ambulance: '999', police: '999', fire: '999', unified: '999' };
    expect(validateMarketConfig(c)).toEqual([]);
  });
  it('accepts a config with no holidays recorded (the BH shape)', () => {
    const c = clone();
    delete c.calendar.holidays;
    expect(validateMarketConfig(c)).toEqual([]);
  });
  it('accepts the Egypt cash-only shape: zero gateways, one offline method, EGP settlement', () => {
    expect(validateMarketConfig(JSON.parse(JSON.stringify(EG_CONFIG_V1)))).toEqual([]);
  });
  it('refuses an online method with no gateway (checkout would strand)', () => {
    const c = clone();
    c.payments = { gateways: [], methods: [{ id: 'card', kind: 'online' }], settlement_currency: 'SAR' };
    expect(validateMarketConfig(c).join('|')).toContain('payments.gateways');
  });
  it('refuses settlement in a currency other than the market currency (no FX in v1)', () => {
    const c = clone();
    c.payments = { gateways: ['moyasar'], methods: [{ id: 'card', kind: 'online' }], settlement_currency: 'EGP' };
    expect(validateMarketConfig(c).join('|')).toContain('settlement_currency must equal');
  });
  it('refuses a repeated payment method id', () => {
    const c = clone();
    c.payments = { gateways: ['moyasar'], methods: [{ id: 'card', kind: 'online' }, { id: 'card', kind: 'online' }], settlement_currency: 'SAR' };
    expect(validateMarketConfig(c).join('|')).toContain('repeat a method');
  });
  it('accepts a partner name as text', () => {
    const c = clone();
    c.branding.operated_by = 'Example Partner';
    expect(validateMarketConfig(c)).toEqual([]);
  });
  it.each([
    ['wrong exponent', (c: MarketConfig) => { c.currency.exponent = 3; }, 'currency.exponent'],
    ['unknown currency', (c: MarketConfig) => { c.currency = { code: 'XXX', exponent: 2 }; }, 'exponent table'],
    ['bad vat', (c: MarketConfig) => { c.tax.vat_percent = 140; }, 'vat_percent'],
    ['bad zone', (c: MarketConfig) => { c.timezone = 'Mars/Base'; }, 'timezone'],
    ['bad weekend', (c: MarketConfig) => { c.calendar.weekend = ['funday' as never]; }, 'weekend'],
    ['default locale missing', (c: MarketConfig) => { c.locales.default = 'xx'; }, 'locales'],
    ['bad dial', (c: MarketConfig) => { c.phone.default_dial = '966'; }, 'default_dial'],
    ['bad regex', (c: MarketConfig) => { c.phone.national_number_pattern = '('; }, 'regex'],
    ['bad emergency', (c: MarketConfig) => { c.emergency_numbers.ambulance = 'abc'; }, 'ambulance'],
    ['bad police', (c: MarketConfig) => { c.emergency_numbers.police = 'abc'; }, 'police'],
    ['missing fire', (c: MarketConfig) => { delete (c.emergency_numbers as Partial<MarketConfig['emergency_numbers']>).fire; }, 'fire'],
    ['bad unified', (c: MarketConfig) => { c.emergency_numbers.unified = '9x1'; }, 'unified'],
    ['impossible holiday date', (c: MarketConfig) => { c.calendar.holidays = [{ date: '2026-02-30', name: 'national_day' }]; }, 'holidays'],
    ['misshapen holiday date', (c: MarketConfig) => { c.calendar.holidays = [{ date: '23/09/2026', name: 'national_day' }]; }, 'holidays'],
    ['blank holiday name', (c: MarketConfig) => { c.calendar.holidays = [{ date: '2026-09-23', name: ' ' }]; }, 'holidays'],
    ['repeated holiday date', (c: MarketConfig) => { c.calendar.holidays = [{ date: '2026-09-23', name: 'national_day' }, { date: '2026-09-23', name: 'founding_day' }]; }, 'repeat'],
    ['blank operated_by', (c: MarketConfig) => { c.branding.operated_by = '  '; }, 'operated_by'],
  ])('refuses %s', (_n, mutate, fragment) => {
    const c = clone();
    mutate(c);
    expect(validateMarketConfig(c).join('|')).toContain(fragment);
  });
});
