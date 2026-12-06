import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PharmacyPriceReviewService } from '../price-review.service';

// Decision 12 (needs-review admin-catalogue#19): the admin "items to review" queue lists offer lines with no catalogue
// match or above the catalogue price, with the pharmacy name and whether a not-verified line matches a catalogue item.
// FP-A-43: the queue moved from AdminPharmacyController (GET /admin/pharmacy/price-review) into the merged
// price-review controller pair; these tests now exercise PharmacyPriceReviewService.listOfferReviews /
// resolveOfferReview, which carry the ported logic unchanged.
describe('price-review offer queue (merged into PharmacyPriceReviewService, FP-A-43)', () => {
  const review = {
    id: 'rv1', order_id: 'o1', offer_id: 'of1', pharmacy_account_id: 'ph1', status: 'open', updatedAt: new Date(),
    lines: [
      { order_item_id: 'i1', medicine_id: null, sku: 'LOCAL-1', name_ar: 'كريم محلي', reason: 'not_verified', offered_price: 30 },
      { order_item_id: 'i2', medicine_id: null, sku: 'med-9', name_ar: 'دواء', reason: 'not_verified', offered_price: 12 },
    ],
  };
  const updateOne = jest.fn();
  const findOneAndUpdate = jest.fn();
  const countDocuments = jest.fn(async () => 1);
  const make = () => {
    const conn: any = {
      collection: (name: string) => ({
        find: jest.fn((q: any) => ({
          sort: () => ({ skip: () => ({ limit: () => ({ toArray: async () => [review] }) }) }),
          toArray: async () => {
            if (name === 'provider_profiles') return q.account_id.$in.includes('ph1') ? [{ account_id: 'ph1', display_name_ar: 'صيدلية النور', display_name_en: 'Al Noor' }] : [];
            if (name === 'medicines') return [{ id: 'med-9' }];
            return [];
          },
        })),
        countDocuments,
        updateOne,
        updateMany: jest.fn(async () => ({ modifiedCount: 1 })),
        findOneAndUpdate,
      }),
    };
    return new PharmacyPriceReviewService(conn, {} as any, {} as any);
  };

  beforeEach(() => { updateOne.mockReset(); findOneAndUpdate.mockReset(); countDocuments.mockReset(); countDocuments.mockResolvedValue(1); });

  it('names the pharmacy and marks which not-verified lines match a catalogue item', async () => {
    const r = await make().listOfferReviews({ reason: 'not_verified' });
    expect(r.total).toBe(1);
    expect(r.items[0]).toEqual(expect.objectContaining({ pharmacy_name_ar: 'صيدلية النور', pharmacy_name_en: 'Al Noor', order_id: 'o1' }));
    expect(r.items[0].lines.map((l: any) => l.catalogue_item_id)).toEqual([null, 'med-9']);
  });

  // the queue closes a row through the one resolve route (D-12): who, when and how stay on the row
  it('closes an open review and records who closed it and how', async () => {
    findOneAndUpdate.mockResolvedValue({ id: 'rv1', status: 'closed', resolution: 'price_confirmed', resolved_by: 'adm-1' });
    await expect(make().resolveOfferReview({ id: 'adm-1' }, 'rv1', { resolution: 'price_confirmed' })).resolves.toEqual(expect.objectContaining({ id: 'rv1', status: 'closed' }));
    expect(findOneAndUpdate.mock.calls[0][0]).toEqual({ id: { $eq: 'rv1' }, status: 'open' });
    expect(findOneAndUpdate.mock.calls[0][1].$set).toEqual(expect.objectContaining({ status: 'closed', resolution: 'price_confirmed', resolved_by: 'adm-1' }));
  });

  it('answers 404 for an unknown review and 400 for one already closed', async () => {
    findOneAndUpdate.mockResolvedValue(null);
    countDocuments.mockResolvedValue(0);
    await expect(make().resolveOfferReview({ id: 'adm-1' }, 'nope', { resolution: 'price_confirmed' })).rejects.toThrow(NotFoundException);
    countDocuments.mockResolvedValue(1);
    await expect(make().resolveOfferReview({ id: 'adm-1' }, 'rv1', { resolution: 'price_confirmed' })).rejects.toThrow(BadRequestException);
  });
});
