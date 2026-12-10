import { resolveMarket, trustedIpCountry } from './market-resolution';

const served = new Set(['SA', 'EG']);

describe('resolveMarket precedence (choice > account > ip > Egypt default)', () => {
  it('explicit choice wins over account and IP', () => {
    expect(resolveMarket({ choice: 'SA', account: 'EG', ipCountry: 'EG', served })).toEqual({ market_id: 'SA', source: 'choice' });
  });
  it('account market wins over IP (Saudi account in Egypt keeps Saudi lists)', () => {
    expect(resolveMarket({ account: 'SA', ipCountry: 'EG', served })).toEqual({ market_id: 'SA', source: 'account' });
  });
  it('IP country applies when no choice/account', () => {
    expect(resolveMarket({ ipCountry: 'EG', served })).toEqual({ market_id: 'EG', source: 'ip' });
    expect(resolveMarket({ ipCountry: 'SA', served })).toEqual({ market_id: 'SA', source: 'ip' });
  });
  it('no signal defaults to Egypt once Egypt is served', () => {
    expect(resolveMarket({ served })).toEqual({ market_id: 'EG', source: 'default' });
  });
  it('no signal falls back to Saudi while Egypt is not served yet', () => {
    expect(resolveMarket({ served: new Set(['SA']) })).toEqual({ market_id: 'SA', source: 'default' });
  });
  it('unserved IP/account candidates fall through, never error', () => {
    expect(resolveMarket({ account: 'KW', ipCountry: 'AE', served })).toEqual({ market_id: 'EG', source: 'default' });
  });
  it('explicit unserved/malformed choice is rejected (null), never silently defaulted', () => {
    expect(resolveMarket({ choice: 'KW', served })).toBeNull();
    expect(resolveMarket({ choice: 'egy', served })).toBeNull();
    expect(resolveMarket({ choice: 'EG', served: new Set(['SA']) })).toBeNull();
  });
});

describe('trustedIpCountry', () => {
  it('ignores cf-ipcountry unless ops trusts the edge', () => {
    expect(trustedIpCountry({ 'cf-ipcountry': 'EG' }, {})).toBeNull();
  });
  it('reads cf-ipcountry only under TRUST_CF_IP_COUNTRY=yes', () => {
    expect(trustedIpCountry({ 'cf-ipcountry': 'eg' }, { TRUST_CF_IP_COUNTRY: 'yes' })).toBe('EG');
  });
  it('rejects XX/T1/malformed', () => {
    const env = { TRUST_CF_IP_COUNTRY: 'yes' };
    expect(trustedIpCountry({ 'cf-ipcountry': 'XX' }, env)).toBeNull();
    expect(trustedIpCountry({ 'cf-ipcountry': 'T1' }, env)).toBeNull();
    expect(trustedIpCountry({ 'cf-ipcountry': 'EGY' }, env)).toBeNull();
  });
});
