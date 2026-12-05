import { describe, expect, it } from 'vitest';
import { marketStatusLabel, parseAdminMarkets, servedMarkets } from './markets';

// M-06b parsing pins: the console renders only well-formed rows (a string id is the
// price of entry); a config-less market keeps its row with nulls; the switcher offers
// exactly the statuses the backend middleware serves — a draft here would 400 every
// admin call, not just one screen.
const SA = {
  id: 'SA', country: 'SA', operator_id: 'op-sa', status: 'live', config_version: 1,
  config: {
    currency: { code: 'SAR', exponent: 2 }, timezone: 'Asia/Riyadh',
    locales: { default: 'ar', enabled: ['ar', 'en'] },
    emergency_numbers: { ambulance: '997' }, branding: { operated_by: null },
  },
};
const EG = { id: 'EG', country: 'Egypt', operator_id: 'op-eg', status: 'draft', config_version: null, config: null };

describe('admin markets parsing (M-06b)', () => {
  it('parses the list envelope into display rows', () => {
    const rows = parseAdminMarkets({ data: [SA, EG] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'SA', currencyCode: 'SAR', currencyExponent: 2, timezone: 'Asia/Riyadh', defaultLocale: 'ar', ambulance: '997', configVersion: 1 });
    expect(rows[0].enabledLocales).toEqual(['ar', 'en']);
    expect(rows[1]).toMatchObject({ id: 'EG', status: 'draft', currencyCode: null, configVersion: null });
  });

  it('drops rows without a string id and tolerates a malformed payload', () => {
    expect(parseAdminMarkets({ data: [{ country: 'Nowhere' }, SA] }).map((r) => r.id)).toEqual(['SA']);
    expect(parseAdminMarkets(null)).toEqual([]);
    expect(parseAdminMarkets('nope')).toEqual([]);
  });

  it('the switcher offers served markets only', () => {
    const rows = parseAdminMarkets({ data: [SA, EG, { ...SA, id: 'BH', status: 'suspended' }, { ...SA, id: 'QA', status: 'pilot' }] });
    expect(servedMarkets(rows).map((r) => r.id)).toEqual(['SA', 'QA']);
  });

  it('labels statuses in Arabic and passes unknown ones through', () => {
    expect(marketStatusLabel('live')).toBe('مباشر');
    expect(marketStatusLabel('draft')).toBe('مسودة');
    expect(marketStatusLabel('future_status')).toBe('future_status');
  });
});
