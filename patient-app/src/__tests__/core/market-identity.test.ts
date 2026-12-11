/**
 * Saudi-identity sweep (audit P1): phone prefix and emergency fallback derive from the
 * resolved market, never a hard-coded +966 / 997 for Egypt. SA behaviour is unchanged.
 */
import { normalizeIdentifier } from '../../auth/patientAuth';
import { parseThreadPermissions } from '../../components/consult/chatPermissions';
import { SA_MARKET_VIEW, applyMarketView } from '../../core/config/market';

const EG_VIEW = {
  market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20',
  timezone: 'Africa/Cairo',
  emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
};

afterEach(() => { applyMarketView(SA_MARKET_VIEW); });

describe('market identity (phone prefix + emergency line)', () => {
  it('launch market: Saudi numbers keep +966 and the emergency fallback is 997', () => {
    applyMarketView(SA_MARKET_VIEW);
    expect(normalizeIdentifier('0501234567')).toBe('+966501234567');
    expect(normalizeIdentifier('966501234567')).toBe('+966501234567');
    expect(parseThreadPermissions({ can_chat: true, status_code: 'active' })?.emergencyLine).toBe('997');
  });

  it('Egypt: local numbers get +20 and the emergency fallback is 123, not 997', () => {
    applyMarketView(EG_VIEW);
    expect(normalizeIdentifier('01012345678')).toBe('+201012345678');
    expect(normalizeIdentifier('201012345678')).toBe('+201012345678');
    expect(normalizeIdentifier('+201012345678')).toBe('+201012345678');
    expect(parseThreadPermissions({ can_chat: true, status_code: 'active' })?.emergencyLine).toBe('123');
    // a full Saudi number typed in Egypt is still recognised as international
    expect(normalizeIdentifier('966501234567')).toBe('+966501234567');
  });
});
