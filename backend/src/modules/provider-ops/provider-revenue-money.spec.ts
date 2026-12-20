import { ProviderOpsService, sumAmountSar, sumAmountHalalas, earningSplitSar } from './provider-ops.module';

// FP-B-07 provider-revenue half: revenue/wallet/earning-split on integer halalas.
describe('provider revenue money (FP-B-07)', () => {
  it('sums ledger amounts exactly, no binary-double drift', () => {
    expect(sumAmountSar([{ amount: 0.1 }, { amount: 0.2 }])).toBe(0.3);
    expect(sumAmountSar(Array.from({ length: 300 }, () => ({ amount: 10.1 })))).toBe(3030);
    expect(sumAmountHalalas([{ amount: 1.005 }, { amount: 'x' }, {}, { amount: NaN }])).toBe(101);
  });

  it('earning split: gross === commission + vat + net to the halala, half away from zero', () => {
    // 1.005-style cent: commission 10% of 10.05 = 1.005 -> 1.01 (old Math.round chain gave 1.00)
    const s = earningSplitSar(10.05, 10, 15);
    expect(s.commission).toBe(1.01);
    expect(s.vat).toBe(0.15);
    expect(s.net).toBe(8.89);
    expect(s.gross_halalas).toBe(s.commission_halalas + s.vat_halalas + s.net_halalas);
    const t = earningSplitSar(100.1, 15, 15);
    expect(t).toMatchObject({ gross: 100.1, commission: 15.02, vat: 2.25, net: 82.83 });
    expect(t.gross_halalas).toBe(t.commission_halalas + t.vat_halalas + t.net_halalas);
  });

  it('statsToday revenue is exact with halala shadow', async () => {
    const rows = [{ amount: 0.1, createdAt: new Date(), provider_account_id: 'p1', type: 'provider_earning' },
                  { amount: 0.2, createdAt: new Date(), provider_account_id: 'p1', type: 'provider_earning' }];
    const ledger = { find: () => ({ toArray: async () => rows }) };
    const empty: any = { countDocuments: async () => 0 };
    const svc = new ProviderOpsService({ collection: (n: string) => (n === 'platformledgerentries' ? ledger : empty) } as never);
    const out = await svc.statsToday('p1');
    expect(out.revenue).toBe(0.3);
    expect(out.revenue_halalas).toBe(30);
  });

  it('walletLedger summary is exact with halala shadows', async () => {
    const rows = [
      { type: 'provider_earning', state: 'cleared', amount: 0.1 },
      { type: 'provider_earning', state: 'pending', amount: 0.2 },
      { type: 'payout', state: 'cleared', amount: 0.05 },
    ];
    const chain: any = { sort: () => chain, limit: () => chain, toArray: async () => rows };
    const svc = new ProviderOpsService({ collection: () => ({ find: () => chain }) } as never);
    const out = await svc.walletLedger('p1');
    expect(out.summary).toMatchObject({ earned: 0.3, paid: 0.05, pending: 0.2, balance: 0.25, earned_halalas: 30, paid_halalas: 5, pending_halalas: 20 });
  });
});
