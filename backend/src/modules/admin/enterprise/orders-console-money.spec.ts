import { OrdersConsoleService } from './orders-console.service';

/** FP-B-05: orders-console money on integer halalas + minor shadows on raw writes. */
const REASON = 'financial correction verified with patient';
function make(payments: any[], refunds: any[]) {
  const updates: any[] = [];
  const cols: Record<string, any> = {
    labbookings: { findOne: jest.fn(async () => ({ id: 'o1', state: 'REPORTED', patient_id: 'p1', currency: 'SAR', state_history: [] })),
      updateOne: jest.fn(async (q: any, u: any) => { updates.push(['labbookings', u]); return { matchedCount: 1 }; }) },
    moyasar_payments: { find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => payments }) }) }),
      updateOne: jest.fn(async (q: any, u: any) => { updates.push(['moyasar_payments', u]); return { matchedCount: 1 }; }) },
    transactions: { find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }),
      updateOne: jest.fn(async () => ({ matchedCount: 1 })) },
    platformledgerentries: { find: () => ({ project: () => ({ toArray: async () => refunds }), toArray: async () => refunds }) },
  };
  const conn: any = { collection: (n: string) => cols[n] };
  const exec = { execute: jest.fn(async () => ({ ok: true })) };
  const svc = new OrdersConsoleService(conn, { write: jest.fn(async () => {}) } as any, exec as any, {} as any);
  return { svc, updates, exec };
}
const paid = [{ _id: 'pay1', status: 'paid', amount: 100.005, amount_halalas: 10000, currency: 'SAR', refunded_amount: 0 }];

describe('FP-B-05 orders-console doubles', () => {
  it('detail sums shadows, not drifted doubles (negative control: old code rounded the drifted double to 100.01)', async () => {
    const { svc } = make(paid, [{ amount: 0.1, amount_halalas: 10 }]);
    const r: any = await svc.detail('lab', 'o1');
    expect(r.financials).toEqual({ gross_paid: 100, refunded_total: 0.1, refundable_max: 99.9 });
  });
  it('partial refund rejects a non-clean amount instead of silently rounding it', async () => {
    const { svc, exec } = make(paid, []);
    await expect(svc.refund('lab', 'o1', { mode: 'partial', amount: 0.105, reason: REASON }, { id: 'a1' }))
      .rejects.toThrow(/amount_required_positive/);
    expect(exec.execute).not.toHaveBeenCalled();
  });
  it('refund mirror raw writes carry refunded_amount_minor/halalas shadows', async () => {
    const { svc, updates } = make([{ ...paid[0], amount: 100, amount_halalas: 10000 }], []);
    const r: any = await svc.refund('lab', 'o1', { mode: 'partial', amount: 25.5, reason: REASON }, { id: 'a1' });
    expect(r.refunded_total).toBe(25.5);
    for (const [, u] of updates) {
      expect(u.$set.refunded_amount).toBe(25.5);
      expect(u.$set.refunded_amount_minor).toBe(2550);
      expect(u.$set.refunded_amount_halalas).toBe(2550);
      expect(u.$set.currency).toBe('SAR');
    }
    expect(updates.length).toBe(2);
  });
  it('compensate rejects non-clean amounts and amounts over the cap in halalas', async () => {
    const { svc, exec } = make(paid, []);
    await expect(svc.compensate('lab', 'o1', { amount: 10.005, reason: REASON }, { id: 'a1' }))
      .rejects.toThrow(/amount_required_positive/);
    await expect(svc.compensate('lab', 'o1', { amount: 500.01, reason: REASON }, { id: 'a1' }))
      .rejects.toThrow(/amount_exceeds_compensation_cap/);
    expect(exec.execute).not.toHaveBeenCalled();
  });
});
