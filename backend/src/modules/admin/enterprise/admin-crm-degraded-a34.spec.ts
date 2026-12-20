import { AdminCrmController } from './admin-crm.controller';

// FP-A-34 (E-7): a failing CRM sub-read yields degraded:true for its section and
// null figures — never the old silent empty/zero panel.
function chain(rows: any[] = []) {
  const c: any = {
    sort: () => c, limit: () => c, project: () => c, skip: () => c,
    toArray: async () => rows,
  };
  return c;
}
function makeConn(failing: string[]) {
  const fail = (name: string) => failing.includes(name);
  const conn: any = {
    collection: (name: string) => ({
      findOne: jest.fn(async () => {
        if (fail(name)) throw new Error(`${name}_down`);
        if (name === 'users') return { id: 'pat-1', full_name: 'Patient One' };
        if (name === 'wallets') return { id: 'w-1', balance: 42 };
        return null;
      }),
      find: jest.fn(() => {
        if (fail(name)) throw new Error(`${name}_down`);
        return chain([]);
      }),
      countDocuments: jest.fn(async () => {
        if (fail(name)) throw new Error(`${name}_down`);
        return 0;
      }),
      aggregate: jest.fn(() => {
        if (fail(name)) throw new Error(`${name}_down`);
        return chain(name === 'moyasar_payments' ? [{ total: 100, orders: 2 }] : []);
      }),
    }),
  };
  return new AdminCrmController(conn, { write: jest.fn() } as any, { providerStatement: jest.fn(async () => ({})) } as any);
}

describe('FP-A-34 patient360 degraded flags', () => {
  it('healthy reads: no section degraded, real figures served', async () => {
    const r: any = await makeConn([]).patient360('pat-1');
    expect(r.degraded).toEqual({ bookings: false, wallet: false, support_tickets: false, devices: false, financial_summary: false });
    expect(r.wallet.balance).toBe(42);
    expect(r.financial_summary.lifetime_paid).toBe(100);
    expect(r.financial_summary.paid_orders).toBe(2);
  });

  it('a failing wallet read yields degraded:true and balance null — never a zero-filled panel', async () => {
    const r: any = await makeConn(['wallets']).patient360('pat-1');
    expect(r.degraded.wallet).toBe(true);
    expect(r.wallet.degraded).toBe(true);
    expect(r.wallet.balance).toBeNull();
    expect(r.wallet.balance).not.toBe(0);
    // other sections are unaffected
    expect(r.degraded.bookings).toBe(false);
    expect(r.financial_summary.lifetime_paid).toBe(100);
  });

  it('a failing payments aggregate yields degraded financial_summary with null figures, not zeros', async () => {
    const r: any = await makeConn(['moyasar_payments']).patient360('pat-1');
    expect(r.degraded.financial_summary).toBe(true);
    expect(r.financial_summary.lifetime_paid).toBeNull();
    expect(r.financial_summary.paid_orders).toBeNull();
    expect(r.wallet.balance).toBe(42);
  });

  it('a failing bookings read yields degraded bookings, not an empty "no bookings" panel', async () => {
    const r: any = await makeConn(['pharmacy_orders']).patient360('pat-1');
    expect(r.degraded.bookings).toBe(true);
    expect(r.bookings_by_kind).toEqual([]);
    expect(r.degraded.wallet).toBe(false);
  });

  it('a failing tickets read yields degraded support_tickets, not an empty "no tickets" panel', async () => {
    const r: any = await makeConn(['supportrequests']).patient360('pat-1');
    expect(r.degraded.support_tickets).toBe(true);
    expect(r.support_tickets).toEqual([]);
    expect(r.degraded.wallet).toBe(false);
  });
});
