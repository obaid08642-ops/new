import { OrdersService } from './orders.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * M-03 cross-market fixture (the fix programme's acceptance shape) for the orders family:
 * the same patient and the same pharmacy hold orders in two markets (SA/BH), plus one legacy
 * row with no `market_id` (written before M-01 stamping; the market backfill's job, so a scoped
 * read must NOT invent a market for it). A list read inside an SA request returns only SA rows —
 * never a BH row — a BH read only BH rows, and a context-less read (jobs/internal) keeps the
 * pre-M-03 global behaviour exactly.
 */
const orders = [
  { id: 'o-sa', patient_id: 'p1', pharmacy_id: 'ph1', state: 'CREATED', market_id: 'SA', createdAt: new Date(3) },
  { id: 'o-bh', patient_id: 'p1', pharmacy_id: 'ph1', state: 'CREATED', market_id: 'BH', createdAt: new Date(2) },
  { id: 'o-legacy', patient_id: 'p1', pharmacy_id: 'ph1', state: 'CREATED', createdAt: new Date(1) },
  { id: 'o-sa-esc', patient_id: 'p2', pharmacy_id: 'ph2', state: 'ESCALATED', escalated: true, market_id: 'SA', createdAt: new Date(4) },
  { id: 'o-bh-esc', patient_id: 'p2', pharmacy_id: 'ph2', state: 'ESCALATED', escalated: true, market_id: 'BH', createdAt: new Date(5) },
];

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
      if ('$regex' in o) { if (typeof rv !== 'string' || !(new RegExp(String(o.$regex), String(o.$options ?? ''))).test(rv)) return false; continue; }
    }
    if (!eqVal(rv, v)) return false;
  }
  return true;
}

function make() {
  const queries: any[] = [];
  const orderModel: any = {
    find: jest.fn((q: any) => {
      queries.push(q);
      const rows = orders.filter((o) => matches(o, q));
      const chain: any = { sort: () => chain, limit: () => chain, lean: () => Promise.resolve(rows) };
      return chain;
    }),
  };
  // withRefunds reads refundrequests + platformledgerentries for the page: none in this fixture
  const conn: any = { collection: () => ({ find: () => ({ toArray: async () => [] }) }) };
  const svc = new (OrdersService as any)(orderModel, {}, {}, {}, { emit: () => true }, {}, {}, conn, {}, {}, {}, {});
  return { svc, queries };
}

const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const ids = (rows: any[]) => rows.map((r) => r.id).sort();

describe('OrdersService lists market scope (M-03)', () => {
  it('listMine: an SA patient list returns only SA orders — never the BH order, never the unstamped legacy row', async () => {
    const { svc } = make();
    const out = await inMarket('SA', () => svc.listMine('p1'));
    expect(ids(out)).toEqual(['o-sa']);
  });

  it('listMine: a BH patient list returns only the BH order', async () => {
    const { svc } = make();
    const out = await inMarket('BH', () => svc.listMine('p1'));
    expect(ids(out)).toEqual(['o-bh']);
  });

  it('listMine: no request context (internal read) keeps the global behaviour', async () => {
    const { svc, queries } = make();
    const out = await svc.listMine('p1');
    expect(ids(out)).toEqual(['o-bh', 'o-legacy', 'o-sa']);
    expect(queries[0].market_id).toBeUndefined();
  });

  it('listForPharmacy: scoped to the request market', async () => {
    const { svc } = make();
    const out = await inMarket('BH', () => svc.listForPharmacy('ph1'));
    expect(ids(out)).toEqual(['o-bh']);
  });

  it('listAll (admin): scoped by the admin request\'s market, and the search clause survives alongside it', async () => {
    const { svc, queries } = make();
    const out = await inMarket('SA', () => svc.listAll(undefined, 'o-bh'));
    expect(out).toEqual([]); // the search matches o-bh by id, the SA scope still excludes it
    expect(queries[0].market_id).toBe('SA');
    expect(queries[0].$or).toBeDefined();
  });

  it('listEscalated (admin): only the request market\'s escalations', async () => {
    const { svc } = make();
    const out = await inMarket('SA', () => svc.listEscalated());
    expect(ids(out)).toEqual(['o-sa-esc']);
  });
});
