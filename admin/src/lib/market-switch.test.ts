// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { getMarketCurrencyCode, getMarketSelection, marketCurrencyLabel, marketSelectionHeader, pruneMarketSelection, setMarketSelection } from './market-switch';

// M-06b pins: no selection ⇒ NO header value (the backend then resolves the launch
// market — today's behaviour); a selection round-trips through storage; a stored
// value that is not an ISO alpha-2 id is ignored, never sent; a selection the backend
// no longer serves is pruned before it can 400 every admin request.
describe('admin market selection (M-06b)', () => {
  beforeEach(() => { window.localStorage.clear(); });

  it('sends no header when nothing is selected', () => {
    expect(getMarketSelection()).toBeNull();
    expect(marketSelectionHeader()).toBeNull();
  });

  it('round-trips a selection and clears it back to no-header', () => {
    setMarketSelection('BH');
    expect(getMarketSelection()).toBe('BH');
    expect(marketSelectionHeader()).toBe('BH');
    setMarketSelection(null);
    expect(marketSelectionHeader()).toBeNull();
  });

  it('refuses to store a malformed id and ignores one planted in storage', () => {
    setMarketSelection('bh');
    expect(getMarketSelection()).toBeNull();
    window.localStorage.setItem('nabd-admin-market', 'not-a-market');
    expect(marketSelectionHeader()).toBeNull();
  });

  it('currency label follows the selected market; launch SAR when none (Egypt is ج.م, never ر.س)', () => {
    expect(getMarketCurrencyCode()).toBe('SAR');
    expect(marketCurrencyLabel()).toBe('ر.س');
    setMarketSelection('EG', 'EGP');
    expect(getMarketCurrencyCode()).toBe('EGP');
    expect(marketCurrencyLabel()).toBe('ج.م');
    setMarketSelection(null);
    expect(getMarketCurrencyCode()).toBe('SAR');
    expect(marketCurrencyLabel('KWD')).toBe('KWD');
  });

  it('prunes a selection that left the served set, keeps a served one', () => {
    setMarketSelection('BH');
    expect(pruneMarketSelection(new Set(['SA', 'BH']))).toBe('BH');
    expect(getMarketSelection()).toBe('BH');
    expect(pruneMarketSelection(new Set(['SA']))).toBeNull();
    expect(getMarketSelection()).toBeNull();
  });
});
