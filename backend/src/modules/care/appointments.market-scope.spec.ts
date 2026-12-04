import { AppointmentsService } from './appointments.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * M-03 cross-market fixture for the bookings family (appointments): one patient and one doctor
 * hold appointments in two markets (SA/BH). The admin oversight list, the patient's/doctor's
 * own list and the patient's call records inside an SA request return only SA rows — never a BH
 * row — and a context-less read keeps the pre-M-03 global behaviour exactly.
 */
const appts = [
  { id: 'a-sa', patient_id: 'p1', doctor_id: 'd1', status: 'CONFIRMED', service_type: 'clinic', market_id: 'SA', slot_start: new Date(3), createdAt: new Date(3) },
  { id: 'a-bh', patient_id: 'p1', doctor_id: 'd1', status: 'CONFIRMED', service_type: 'clinic', market_id: 'BH', slot_start: new Date(2), createdAt: new Date(2) },
  { id: 'a-sa-vid', patient_id: 'p1', doctor_id: 'd1', status: 'COMPLETED', service_type: 'video', market_id: 'SA', slot_start: new Date(4), createdAt: new Date(4) },
  { id: 'a-bh-vid', patient_id: 'p1', doctor_id: 'd1', status: 'COMPLETED', service_type: 'video', market_id: 'BH', slot_start: new Date(5), createdAt: new Date(5) },
  { id: 'a-bh-other', patient_id: 'p9', doctor_id: 'd1', status: 'CONFIRMED', service_type: 'clinic', market_id: 'BH', slot_start: new Date(1), createdAt: new Date(1) },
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
    }
    if (!eqVal(rv, v)) return false;
  }
  return true;
}

function make() {
  const queries: any[] = [];
  const chainFor = (rows: any[]): any => {
    const chain: any = {
      sort: () => chain,
      limit: () => chain,
      lean: () => Promise.resolve(rows),
      then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
    };
    return chain;
  };
  const apptModel: any = {
    find: jest.fn((q: any) => { queries.push(q); return chainFor(appts.filter((a) => matches(a, q))); }),
  };
  const providerModel: any = {
    findOne: jest.fn(async () => ({ id: 'd1' })), // the doctor's own profile, for the doctor list path
    find: jest.fn(() => chainFor([])), // name/specialty enrichment: none in this fixture
  };
  const connection: any = {
    collection: () => ({ find: () => ({ project: () => ({ toArray: async () => [] }) }) }),
  };
  const svc = new (AppointmentsService as any)(apptModel, providerModel, connection, { emit: () => true }, {}, {});
  return { svc, queries };
}

const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const ids = (rows: any[]) => rows.map((r) => r.id ?? r.appointment_id).sort();

describe('AppointmentsService lists market scope (M-03)', () => {
  it('adminList: an SA oversight list returns only SA appointments — never a BH row', async () => {
    const { svc } = make();
    const out = await inMarket('SA', () => svc.adminList());
    expect(ids(out)).toEqual(['a-sa', 'a-sa-vid']);
  });

  it('adminList: no request context keeps the global oversight behaviour', async () => {
    const { svc, queries } = make();
    const out = await svc.adminList();
    expect(ids(out)).toEqual(['a-bh', 'a-bh-other', 'a-bh-vid', 'a-sa', 'a-sa-vid']);
    expect(queries[0].market_id).toBeUndefined();
  });

  it('listMine (patient): only the patient\'s appointments in the request market', async () => {
    const { svc } = make();
    const out = await inMarket('BH', () => svc.listMine({ id: 'p1', role: 'patient' }));
    expect(ids(out)).toEqual(['a-bh', 'a-bh-vid']);
  });

  it('listMine (doctor): a BH doctor list never returns the SA appointments', async () => {
    const { svc } = make();
    const out = await inMarket('BH', () => svc.listMine({ id: 'doc-user', role: 'doctor' }));
    expect(ids(out)).toEqual(['a-bh', 'a-bh-other', 'a-bh-vid']);
  });

  it('callsFor: the patient\'s video-call records are scoped to the request market', async () => {
    const { svc } = make();
    const out = await inMarket('SA', () => svc.callsFor({ id: 'p1', role: 'patient' }));
    expect(ids(out)).toEqual(['a-sa-vid']);
  });
});
