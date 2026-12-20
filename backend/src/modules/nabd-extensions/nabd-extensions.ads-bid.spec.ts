import 'reflect-metadata';
import { GoneException } from '@nestjs/common';
import { NabdExtensionsController } from './nabd-extensions.controller';
import { ROLES_KEY } from '../../common/auth.guard';
import { PERMISSIONS_KEY, Permission } from '../../common/permissions';
import { UserRole } from '../../common/enums';

// B5-H3: POST /admin/ads/bid logged 'ads.bid_placed' and returned success while persisting
// nothing — there is no ads flow behind it (the AdPlacement repository is used by no method
// and nothing reads ad_placements). The route now answers 410 honestly, gates unchanged.
describe('POST /admin/ads/bid (B5-H3)', () => {
  it('answers Gone instead of fake success, and writes no success trail', async () => {
    const svc = { logActivity: jest.fn(async () => ({ success: true })) };
    const ctrl = new NabdExtensionsController(svc as never, {} as never);
    await expect(ctrl.placeAdBid({ id: 'adm-1', role: 'admin' }, { ad_id: 'ad-1', bid_amount: 100 } as never))
      .rejects.toThrow(GoneException);
    await expect(ctrl.placeAdBid({ id: 'adm-1', role: 'admin' }, { ad_id: 'ad-1', bid_amount: 100 } as never))
      .rejects.toThrow('ads_bidding_not_available');
    expect(svc.logActivity).not.toHaveBeenCalled(); // no 'ads.bid_placed' lie in the activity log
  });

  it('the route keeps its admin + permission gates (the surface stays explicit, not silently open)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, NabdExtensionsController.prototype.placeAdBid)).toEqual([UserRole.ADMIN]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, NabdExtensionsController.prototype.placeAdBid)).toEqual([Permission.COUPONS_MANAGE]);
  });
});
