import { NotFoundException } from '@nestjs/common';
import { AdminCrmController } from './admin-crm.controller';

/**
 * FP-A-35 (E-9 part 1): provider360 mirrors patient360. The fake connection
 * ignores filter semantics except where a test needs to tell two countDocuments
 * calls apart (SLA / cancelled filters are recognised by their contents).
 */
describe('AdminCrmController.provider360', () => {
  const profile = { id: 'prof-1', account_id: 'acc-1', user_id: 'user-1', type: 'lab', status: 'active', rating_avg: 4.2, rating_count: 7 };
  const account = { id: 'acc-1', user_id: 'user-1' };
  const statement = {
    provider_id: 'acc-1',
    summary: { earned_cleared: 900, earned_pending: 50, paid_out: 400, debits: 0, locked: 0 },
    balance_available: 500,
    ledger: [{ id: 'le-1', type: 'provider_earning', amount: 100 }],
    payouts: [{ id: 'wd-1', provider_id: 'acc-1', state: 'PAID', amount: 400 }],
  };

  const cursor = (rows: any[]) => {
    const c: any = { sort: () => c, limit: () => c, skip: () => c, project: () => c, toArray: async () => rows };
    return c;
  };

  const make = (opts: { exists?: boolean; failRatings?: boolean } = {}) => {
    const exists = opts.exists !== false;
    const conn: any = {
      collection: (name: string) => {
        if (opts.failRatings && name === 'ratings') {
          return {
            aggregate: jest.fn(() => ({ toArray: async () => { throw new Error('ratings store down'); } })),
            find: jest.fn(() => { throw new Error('ratings store down'); }),
          };
        }
        return {
          findOne: jest.fn(async () => (name === 'provider_profiles' ? (exists ? profile : null) : name === 'provider_accounts' ? (exists ? account : null) : null)),
          find: jest.fn(() => cursor(
            name === 'provider_profiles'
              ? [profile]
              : name === 'provider_documents'
              ? [{ id: 'doc-1', doc_type: 'license', review_status: 'approved' }]
              : name === 'ratings'
                ? [{ id: 'rt-1', score: 5, comment: 'ممتاز', status: 'published' }]
                : [{ id: `${name}-1`, state: 'COMPLETED', total: 125, createdAt: new Date('2026-12-01T00:00:00Z') }],
          )),
          countDocuments: jest.fn(async (filter: any) => {
            const s = JSON.stringify(filter || {});
            if (s.includes('sla_due_at')) return 2;
            if (s.includes('CANCELLED')) return 1;
            return 4;
          }),
          // mongoose Aggregates are not promises: the controller calls .toArray() on them
          aggregate: jest.fn(() => ({
            toArray: async () => {
              if (name === 'ratings') return [{ avg: 4.6, n: 3 }];
              if (name === 'provider_documents') return [{ _id: 'approved', n: 1 }];
              if (name === 'providerwithdrawals') return [{ _id: 'PAID', n: 1, amount: 400 }];
              return [{ total: 250, n: 2 }]; // completed-orders gross per ORDER_KINDS spec
            },
          })),
        };
      },
    };
    const audit: any = { write: jest.fn() };
    const finance: any = { providerStatement: jest.fn(async () => statement) };
    return { ctl: new AdminCrmController(conn, audit, finance), finance };
  };

  it('404s for an id that is neither a profile nor an account', async () => {
    const { ctl } = make({ exists: false });
    await expect(ctl.provider360('nobody')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('aggregates every section from its own store, with nothing degraded', async () => {
    const { ctl, finance } = make();
    const r: any = await ctl.provider360('acc-1');
    expect(r.profile.id).toBe('prof-1');
    expect(r.account.id).toBe('acc-1');
    // the statement is the finance suite's own read for the account id
    expect(finance.providerStatement).toHaveBeenCalledWith('acc-1');
    expect(r.statement.balance_available).toBe(500);
    expect(r.payouts.rows).toHaveLength(1);
    expect(r.payouts.by_state).toEqual([{ state: 'PAID', count: 1, amount: 400 }]);
    // ratings come from the ratings aggregate, not the profile cache
    expect(r.ratings.average).toBe(4.6);
    expect(r.ratings.count).toBe(3);
    expect(r.ratings.recent).toHaveLength(1);
    // revenue/cancellations/SLA are counted from the order stores
    expect(r.revenue.total_completed_gross).toBeGreaterThan(0);
    expect(r.revenue.completed_orders).toBeGreaterThan(0);
    expect(r.cancellations.total_cancelled).toBeGreaterThan(0);
    expect(r.cancellations.total_orders).toBeGreaterThan(0);
    expect(r.sla.breached_total).toBeGreaterThan(0);
    expect(r.sla.covered_kinds).toEqual(expect.arrayContaining(['lab', 'radiology', 'nursing']));
    expect(r.sla.covered_kinds).not.toContain('consultation');
    expect(r.documents.rows).toHaveLength(1);
    expect(r.documents.by_status).toEqual([{ status: 'approved', count: 1 }]);
    expect(r.orders_by_kind.length).toBeGreaterThan(0);
    expect(r.degraded).toEqual({
      orders_by_kind: false, revenue: false, statement: false, ratings: false,
      sla: false, cancellations: false, payouts: false, documents: false,
    });
  });

  it('a failing ratings read yields degraded.ratings with null figures, never fabricated zeros (FP-A-34 convention)', async () => {
    const { ctl } = make({ failRatings: true });
    const r: any = await ctl.provider360('acc-1');
    expect(r.degraded.ratings).toBe(true);
    expect(r.ratings.average).toBeNull();
    expect(r.ratings.count).toBeNull();
    expect(r.ratings.recent).toEqual([]);
    // other sections still read normally
    expect(r.degraded.statement).toBe(false);
    expect(r.statement.balance_available).toBe(500);
  });

  it('searchProviders maps each profile to its account id for the 360 link', async () => {
    const { ctl } = make();
    const r: any = await ctl.searchProviders(undefined, '1', '25');
    expect(r.total).toBe(4);
    expect(r.data[0].provider_id).toBe('acc-1');
  });
});
