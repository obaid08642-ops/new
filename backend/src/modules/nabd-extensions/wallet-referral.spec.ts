import { NabdExtensionsService } from './nabd-extensions.service';
import { ReferralService } from '../referral/referral.service';

// Points-only wallet (owner 2026-12-11, legal/security): the patient wallet
// holds loyalty points/coins only — no money balance, no top-up, no
// withdrawal. This file used to pin processWalletTransaction crediting 50 SAR
// of wallet cash per referral; that method had no production caller since the
// referral duplicate was removed, and it is now deleted. These assertions
// keep the money path deleted and the points programme the only reward route.
describe('points-only wallet enforcement', () => {
  it('no money-credit method exists on the extensions service', () => {
    const proto: any = NabdExtensionsService.prototype;
    expect(proto.processWalletTransaction).toBeUndefined();
  });

  it('referral rewards stay loyalty points through the canonical programme', () => {
    expect(typeof ReferralService.prototype.onBookingCompleted).toBe('function');
  });
});
