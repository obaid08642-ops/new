import { PaymentsService } from './payments.module';
import { MoyasarService } from '../moyasar/moyasar.module';
import { LoyaltyRedeemService } from '../finance-engine/finance-engine.module';

// SEC-4 negative controls: the refund ceiling is reserved atomically, so
// concurrent partial refunds cannot both pass; Moyasar refunds are status-
// and cumulative-cap-guarded; points re-credit is claimed exactly once.
// The fakes implement the conditional-update semantics the code relies on
// (cap check + increment as one indivisible step, as MongoDB executes it).
function atomicRefundModel(row: any) {
  return {
    findOne: jest.fn(async () => row),
    findOneAndUpdate: jest.fn(async (filter: any) => {
      const value = filter.$expr.$lte[0].$add[1];
      if (!['paid', 'partially_refunded'].includes(row.status)) return null;
      if ((row.refunded_amount || 0) + value > row.amount + 0.001) return null;
      row.refunded_amount = Math.round(((row.refunded_amount || 0) + value) * 100) / 100;
      row.status = row.refunded_amount >= row.amount - 0.001 ? 'refunded' : 'partially_refunded';
      return row;
    }),
    updateOne: jest.fn(async (_f: any, pipeline: any) => {
      const value = pipeline[0].$set.refunded_amount.$round[0].$max[1].$subtract[1];
      row.refunded_amount = Math.max(0, Math.round(((row.refunded_amount || 0) - value) * 100) / 100);
      row.status = row.refunded_amount <= 0.001 ? 'paid' : 'partially_refunded';
      return {};
    }),
  };
}

describe('SEC-4 payments refund cap is atomic', () => {
  it('two concurrent 60% refunds on one transaction: exactly one succeeds, total never exceeds paid', async () => {
    const t: any = { id: 'tx1', patient_id: 'p1', booking_kind: 'lab', booking_id: 'b1', status: 'paid', amount: 100, refunded_amount: 0, gateway_charge_id: 'pay_1' };
    const svc = Object.create(PaymentsService.prototype) as any;
    Object.assign(svc, {
      txns: atomicRefundModel(t),
      adapter: { name: 'moyasar', refund: jest.fn(async () => { await new Promise((r) => setTimeout(r, 10)); return { refunded: true, raw: { id: 'rf_1' } }; }) },
      adapterForTxn: () => svc.adapter,
      events: { emit: jest.fn() }, realtime: { emitToUser: jest.fn() },
      modelFor: jest.fn(() => ({ updateOne: jest.fn() })),
    });
    const results = await Promise.allSettled([
      svc.refundTransactionAsSystem('tx1', 60, 'a'),
      svc.refundTransactionAsSystem('tx1', 60, 'b'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(t.refunded_amount).toBe(60);
    expect(t.status).toBe('partially_refunded');
  });

  it('a gateway failure rolls the reservation back so the refund can be retried', async () => {
    const t: any = { id: 'tx2', patient_id: 'p1', booking_kind: 'lab', booking_id: 'b1', status: 'paid', amount: 100, refunded_amount: 0, gateway_charge_id: 'pay_2' };
    const svc = Object.create(PaymentsService.prototype) as any;
    Object.assign(svc, {
      txns: atomicRefundModel(t),
      adapter: { name: 'moyasar', refund: jest.fn(async () => ({ refunded: false, raw: {} })) },
      adapterForTxn: () => svc.adapter,
      events: { emit: jest.fn() }, realtime: { emitToUser: jest.fn() },
      modelFor: jest.fn(() => ({ updateOne: jest.fn() })),
    });
    await expect(svc.refundTransactionAsSystem('tx2', 100, 'x')).rejects.toThrow('refund_failed');
    expect(t.refunded_amount).toBe(0);
    expect(t.status).toBe('paid');
  });
});

describe('SEC-4 Moyasar refund guards', () => {
  const OLD = { ...process.env };
  beforeEach(() => { delete process.env.MOYASAR_API_KEY; delete process.env.MOYASAR_SECRET_KEY; });
  afterEach(() => { process.env = { ...OLD }; });

  function moyasar(row: any) {
    const svc: any = new MoyasarService(atomicRefundModel(row) as any, {} as any, { emit: jest.fn() } as any);
    return svc as MoyasarService;
  }

  it('refuses to refund a payment that was never paid', async () => {
    const row: any = { moyasar_id: 'sandbox_1', amount: 100, refunded_amount: 0, status: 'initiated' };
    await expect(moyasar(row).refundPayment('sandbox_1', 10)).rejects.toThrow('cannot_refund');
    expect(row.refunded_amount).toBe(0);
  });

  it('cumulative ceiling: partial refunds cannot sum past the paid amount; omitted amount is the remainder', async () => {
    const row: any = { moyasar_id: 'sandbox_2', amount: 100, refunded_amount: 80, status: 'partially_refunded' };
    await expect(moyasar(row).refundPayment('sandbox_2', 30)).rejects.toThrow('refund_exceeds_paid');
    const ok = await moyasar(row).refundPayment('sandbox_2');
    expect(ok.ok).toBe(true);
    expect(row.refunded_amount).toBe(100);
    expect(row.status).toBe('refunded');
    await expect(moyasar(row).refundPayment('sandbox_2', 1)).rejects.toThrow('cannot_refund');
  });
});

describe('SEC-4 points re-credit race', () => {
  it('concurrent refundRedemption calls re-credit exactly once', async () => {
    const txRows: any[] = [{ id: 'lt_1', order_id: 'o1', kind: 'redeem', points_delta: -200, user_id: 'u1' }];
    const account: any = { user_id: 'u1', points: 50 };
    const conn: any = {
      collection: (name: string) => {
        if (name === 'loyalty_transactions') return {
          findOne: jest.fn(async (q: any) => txRows.find((r) => r.order_id === q.order_id && r.kind === q.kind) ?? null),
          updateOne: jest.fn(async (q: any, u: any) => {
            // upsert with deterministic _id: a second claim collides, as in MongoDB
            if (txRows.some((r) => r.order_id === q.order_id && r.kind === q.kind)) return { matchedCount: 1, upsertedCount: 0 };
            const doc = { ...u.$setOnInsert };
            if (txRows.some((r) => r._id === doc._id)) { const e: any = new Error('dup'); e.code = 11000; throw e; }
            txRows.push(doc);
            return { matchedCount: 0, upsertedCount: 1, upsertedId: doc._id };
          }),
        };
        return {
          findOne: jest.fn(async () => account),
          updateOne: jest.fn(async (_q: any, u: any) => { account.points += u.$inc.points; return { matchedCount: 1 }; }),
        };
      },
    };
    const svc = new LoyaltyRedeemService(conn);
    const results = await Promise.all([svc.refundRedemption('u1', 'o1'), svc.refundRedemption('u1', 'o1')]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(account.points).toBe(250);
    expect(txRows.filter((r) => r.kind === 'redeem_refund')).toHaveLength(1);
  });
});
