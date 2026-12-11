import 'reflect-metadata';
import { NabdExtensionsController } from './nabd-extensions.controller';
import { NabdExtensionsService } from './nabd-extensions.service';
import { ReferralService } from '../referral/referral.service';

// BACKEND-2 referral duplicate: nabd-extensions ran a second referral programme that
// instantly credited 50 SAR of wallet cash to BOTH parties at claim time (reward row
// 'completed' at claim; the one-per-referee guard a non-atomic find-then-create with no
// unique index), parallel to the canonical programme in modules/referral (loyalty points,
// first-completed-booking trigger, account-age + phone/device one-person rules, monthly
// cap). The duplicate routes and methods are removed; these assertions keep them removed.
describe('nabd-extensions referral duplicate removal', () => {
  it('the duplicate routes no longer exist on the controller', () => {
    const proto: any = NabdExtensionsController.prototype;
    expect(proto.getReferralCode).toBeUndefined();
    expect(proto.claimReferral).toBeUndefined();
    // and no surviving handler maps the old paths
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (typeof proto[name] !== 'function') continue;
      const path = Reflect.getMetadata('path', proto[name]);
      expect(path).not.toBe('referral/code');
      expect(path).not.toBe('referral/claim');
    }
  });

  it('the crediting methods no longer exist on the service', () => {
    const proto: any = NabdExtensionsService.prototype;
    expect(proto.generateReferralCode).toBeUndefined();
    expect(proto.claimReferral).toBeUndefined();
    // points-only wallet (owner 2026-12-11): the money-credit path itself is gone,
    // so no caller can credit a patient money balance through this service
    expect(proto.processWalletTransaction).toBeUndefined();
  });

  it('the canonical programme is the one that remains', () => {
    expect(typeof ReferralService.prototype.getOrCreateCode).toBe('function');
    expect(typeof ReferralService.prototype.apply).toBe('function');
    expect(typeof ReferralService.prototype.onBookingCompleted).toBe('function');
  });
});
