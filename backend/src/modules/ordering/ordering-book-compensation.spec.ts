import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { CreateOrderingBookingDto } from './ordering.dto';
import { OrderingService } from './ordering.service';

/**
 * D-5: OrderingService.book() claims the quote (order_groups insert), then
 * creates one lab booking per quote group. Before the fix, a failure on
 * group 2 deleted only the group claim — group 1's booking stayed LIVE and
 * unpaid, with no order group; the post-loop writes (lifecycle, group open)
 * had no compensation at all. These specs drive book() with a fake
 * connection and a fake LabsService and pin the compensation: every booking
 * created for the group is cancelled through the labs system-cancel path
 * (cancelUnconfirmed — the states createPriced creates are exactly the ones
 * it acts on) and the quote claim is released so the patient can retry.
 */
describe('OrderingService.book() — failure compensation (D-5)', () => {
  const patient = { id: 'pat', role: 'patient' };

  const snap = {
    account_id: 'acc-1', auto_accept: false, prices: { 'svc-1': 100 }, home_fee: 0,
    in_network: true, coverage: {}, walk_in: true, staff_genders: [] as string[],
  };
  const group = () => ({
    mode: 'facility',
    items: [{ catalog_id: 'svc-1' }],
    candidates: { 'prov-1': snap },
    names: { 'svc-1': { ar: 'تحليل', en: 'Test' } },
  });
  const quote = {
    id: 'q-1', patient_id: 'pat', service_kind: 'lab', payer: 'card',
    expires_at: new Date(Date.now() + 3600_000),
    groups: [group(), group()],
    family_member_id: null,
    context: { lat: 0, lng: 0 },
  };
  const dto = () => plainToInstance(CreateOrderingBookingDto, {
    quote_id: 'q-1', payment_method: 'card',
    selections: { facility: { provider_id: 'prov-1', walk_in: true } },
  });

  function harness(createPriced: jest.Mock) {
    const groupsStore = new Map<string, any>();
    const conn = {
      collection: (name: string) => {
        if (name === 'ordering_quotes') return { findOne: async () => quote };
        if (name === 'order_groups') return {
          insertOne: async (doc: any) => {
            for (const g of groupsStore.values()) if (g.quote_id === doc.quote_id) { const e: any = new Error('dup'); e.code = 11000; throw e; }
            groupsStore.set(doc.id, { ...doc });
            return { insertedId: doc.id };
          },
          deleteOne: async (f: any) => { const had = groupsStore.delete(f.id); return { deletedCount: had ? 1 : 0 }; },
          updateOne: async (f: any, u: any) => { const g = groupsStore.get(f.id); if (g) Object.assign(g, u.$set); return { modifiedCount: g ? 1 : 0 }; },
        };
        return { findOne: async () => null, insertOne: async () => ({}), updateOne: async () => ({}), deleteOne: async () => ({}) };
      },
    };
    const labs = { createPriced, cancelUnconfirmed: jest.fn(async (_id: string) => true) };
    const svc: any = Object.create(OrderingService.prototype);
    svc.conn = conn;
    svc.labs = labs;
    svc.confirmDeadlineSeconds = async () => 3600;
    svc.registerLifecycle = jest.fn(async () => ({}));
    svc.bump = jest.fn(async () => ({}));
    return { svc, labs, groupsStore };
  }

  it('group 2 fails → group 1 booking is cancelled and the quote claim released', async () => {
    const createPriced = jest.fn()
      .mockResolvedValueOnce({ id: 'b1', total: 100, price_locked_at: new Date() })
      .mockRejectedValueOnce(new Error('group2_boom'));
    const { svc, labs, groupsStore } = harness(createPriced);

    await expect(svc.book(patient, dto())).rejects.toThrow('group2_boom');

    // Before the fix this stayed empty: b1 remained a live, unpaid booking.
    expect(labs.cancelUnconfirmed).toHaveBeenCalledTimes(1);
    expect(labs.cancelUnconfirmed).toHaveBeenCalledWith('b1');
    expect(groupsStore.size).toBe(0);
  });

  it('a post-loop failure (lifecycle registration) cancels every created booking and releases the claim', async () => {
    const createPriced = jest.fn()
      .mockResolvedValueOnce({ id: 'b1', total: 100, price_locked_at: new Date() })
      .mockResolvedValueOnce({ id: 'b2', total: 100, price_locked_at: new Date() });
    const { svc, labs, groupsStore } = harness(createPriced);
    svc.registerLifecycle = jest.fn(async () => { throw new Error('lifecycle_boom'); });

    await expect(svc.book(patient, dto())).rejects.toThrow('lifecycle_boom');

    expect(labs.cancelUnconfirmed).toHaveBeenCalledTimes(2);
    expect(labs.cancelUnconfirmed).toHaveBeenCalledWith('b1');
    expect(labs.cancelUnconfirmed).toHaveBeenCalledWith('b2');
    expect(groupsStore.size).toBe(0);
  });

  it('a compensation failure never masks the original error', async () => {
    const createPriced = jest.fn()
      .mockResolvedValueOnce({ id: 'b1', total: 100, price_locked_at: new Date() })
      .mockRejectedValueOnce(new Error('group2_boom'));
    const { svc, labs } = harness(createPriced);
    labs.cancelUnconfirmed = jest.fn(async (_id: string) => { throw new Error('cancel_boom'); });

    await expect(svc.book(patient, dto())).rejects.toThrow('group2_boom');
  });

  it('happy path: both bookings created, group opened, nothing cancelled', async () => {
    const createPriced = jest.fn()
      .mockResolvedValueOnce({ id: 'b1', total: 100, price_locked_at: new Date() })
      .mockResolvedValueOnce({ id: 'b2', total: 100, price_locked_at: new Date() });
    const { svc, labs, groupsStore } = harness(createPriced);

    const result = await svc.book(patient, dto());

    expect(result.order_group_id).toBeTruthy();
    expect(result.bookings).toHaveLength(2);
    expect(labs.cancelUnconfirmed).not.toHaveBeenCalled();
    const [stored] = [...groupsStore.values()];
    expect(stored.status).toBe('open');
    expect(stored.bookings).toHaveLength(2);
  });
});
