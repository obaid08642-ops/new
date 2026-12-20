import { OrderingService } from './ordering.service';
import { OrderingBroadcastService } from './ordering-broadcast.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * M-03 cross-market fixture for the ordering engine (the family's raw-driver half):
 *  - writers: a lifecycle row registered inside an SA request is born stamped SA (the same
 *    `stampMarketFields` spread stamps the quote, the order group, the broadcast, the offer
 *    and the results row at their insert/upsert points); a context-less registration (a job)
 *    is born unstamped, exactly as before M-03.
 *  - reads: the provider's open-broadcast list inside an SA request returns only SA broadcasts
 *    that reached the provider — never a BH broadcast — and a context-less read is unchanged.
 */
function getPath(row: any, key: string): unknown {
  let cur: any = row;
  for (const part of key.split('.')) {
    if (Array.isArray(cur)) cur = cur.map((x) => x?.[part]);
    else cur = cur?.[part];
  }
  return cur;
}
const eqVal = (rv: unknown, v: unknown): boolean => (Array.isArray(rv) ? rv.some((x) => x === v) : rv === v);
function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries(filter ?? {})) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = getPath(row, k);
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as Record<string, unknown>;
      if ('$in' in o) { if (!(o.$in as unknown[]).some((x) => eqVal(rv, x))) return false; continue; }
      if ('$ne' in o) { if (eqVal(rv, o.$ne)) return false; continue; }
      if ('$exists' in o) { if ((rv !== undefined) !== o.$exists) return false; continue; }
      if ('$lte' in o) { if (!(rv instanceof Date && (o.$lte as Date) instanceof Date && rv.getTime() <= (o.$lte as Date).getTime())) return false; continue; }
    }
    if (!eqVal(rv, v)) return false;
  }
  return true;
}

const inMarket = (ctx: Record<string, unknown>, fn: () => Promise<any>) => runWithMarketContext(ctx as any, fn);

describe('OrderingService.registerLifecycle market stamp (M-03)', () => {
  function make() {
    const updates: any[] = [];
    const conn: any = {
      collection: () => ({
        updateOne: jest.fn(async (filter: any, update: any, opts: any) => { updates.push({ filter, update, opts }); return { upsertedCount: 1 }; }),
      }),
    };
    const svc = new (OrderingService as any)(conn, {}, {});
    return { svc, updates };
  }

  it('inside an SA request the lifecycle row is born stamped SA (market + operator)', async () => {
    const { svc, updates } = make();
    await inMarket({ market_id: 'SA', operator_id: 'op-sa' }, () => svc.registerLifecycle('b1', 'p1', 'acc1', 'q1', null));
    expect(updates).toHaveLength(1);
    expect(updates[0].update.$setOnInsert).toMatchObject({ booking_id: 'b1', market_id: 'SA', operator_id: 'op-sa' });
  });

  it('inside a BH request the stamp is BH — the stamp follows the context, never a default', async () => {
    const { svc, updates } = make();
    await inMarket({ market_id: 'BH', operator_id: 'op-bh' }, () => svc.registerLifecycle('b2', 'p1', 'acc1', 'q1', null));
    expect(updates[0].update.$setOnInsert).toMatchObject({ market_id: 'BH', operator_id: 'op-bh' });
  });

  it('context-less (a job): born unstamped, exactly as before M-03', async () => {
    const { svc, updates } = make();
    await svc.registerLifecycle('b3', 'p1', 'acc1', 'q1', null);
    expect(updates[0].update.$setOnInsert.market_id).toBeUndefined();
    expect(updates[0].update.$setOnInsert.operator_id).toBeUndefined();
  });
});

describe('OrderingBroadcastService.providerList market scope (M-03)', () => {
  const future = new Date(Date.now() + 3_600_000);
  const broadcasts = [
    { id: 'bc-sa', kind: 'asap', service_kind: 'lab', status: 'broadcasting', open: true, stage: 1, stage_ends_at: future, items: ['t1'], payer: 'cash', created_at: new Date(3), market_id: 'SA', reached: [{ account_id: 'acc1', public_id: 'pub1', distance_km: 2, auto_accept: false }] },
    { id: 'bc-bh', kind: 'asap', service_kind: 'lab', status: 'broadcasting', open: true, stage: 1, stage_ends_at: future, items: ['t1'], payer: 'cash', created_at: new Date(2), market_id: 'BH', reached: [{ account_id: 'acc1', public_id: 'pub1', distance_km: 3, auto_accept: false }] },
    { id: 'bc-legacy', kind: 'photo', service_kind: 'lab', status: 'awaiting_offers', open: true, stage: 1, stage_ends_at: future, items: [], payer: 'cash', created_at: new Date(1), reached: [{ account_id: 'acc1', public_id: 'pub1', distance_km: 1, auto_accept: false }] },
  ];

  function make() {
    const queries: any[] = [];
    const col: any = {
      find: jest.fn((q: any) => {
        queries.push(q);
        const rows = broadcasts.filter((b) => matches(b, q));
        const cursor: any = { sort: () => cursor, limit: () => cursor, toArray: async () => rows };
        return cursor;
      }),
      findOne: jest.fn(async () => null),
      updateOne: jest.fn(async () => ({ modifiedCount: 0 })),
    };
    const conn: any = { collection: () => col };
    const svc = new (OrderingBroadcastService as any)(conn, {}, {});
    return { svc, queries };
  }

  it('an SA provider list returns only the SA broadcast that reached the provider — never the BH one', async () => {
    const { svc } = make();
    const out = await inMarket({ market_id: 'SA', operator_id: 'op-sa' }, () => svc.providerList({ id: 'acc1' }));
    expect(out.broadcasts.map((b: any) => b.id)).toEqual(['bc-sa']);
  });

  it('a BH provider list returns only the BH broadcast', async () => {
    const { svc } = make();
    const out = await inMarket({ market_id: 'BH', operator_id: 'op-bh' }, () => svc.providerList({ id: 'acc1' }));
    expect(out.broadcasts.map((b: any) => b.id)).toEqual(['bc-bh']);
  });

  it('no request context: the list is unchanged (all open broadcasts that reached the provider)', async () => {
    const { svc, queries } = make();
    const out = await svc.providerList({ id: 'acc1' });
    expect(out.broadcasts.map((b: any) => b.id).sort()).toEqual(['bc-bh', 'bc-legacy', 'bc-sa']);
    expect(queries.some((q) => q && q.market_id !== undefined && q.open === true)).toBe(false);
  });
});
