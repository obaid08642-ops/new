import { runWithMarketContext } from '../markets/market-context';
import { UnifiedBookingsService } from './unified-bookings.module';

/**
 * M-03b cross-market fixture for the unified patient timeline: the timeline reads all six
 * booking/order stores DIRECTLY (it does not go through the M-03/M-04 services), so its finds
 * carry their own scope. Inside one market's request the timeline returns that market's entries
 * from every store; a context-less call is unchanged. (The service is constructed without a
 * connection, so the hidden-visits lookup is the empty set, as its own guard provides.)
 */
const SA: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} };
const BH: any = { market_id: 'BH', country: 'BH', operator_id: 'op-bh', currency: 'BHD', timezone: 'Asia/Bahrain', config_version: 1, source: 'header', config: {} };

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries<any>(filter)) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v) { if (!(v.$in as any[]).map(String).includes(String(rv))) return false; continue; }
      if ('$eq' in v) { if (String(rv) !== String(v.$eq)) return false; continue; }
      if ('$ne' in v) { if (String(rv) === String(v.$ne)) return false; continue; }
      if ('$exists' in v) { if ((rv !== undefined) !== v.$exists) return false; continue; }
      return false;
    }
    if (String(rv) !== String(v)) return false;
  }
  return true;
}

function chain(rows: any[]) {
  const q: any = {
    sort: () => q, limit: () => q, select: () => q,
    lean: async () => rows,
    then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
  };
  return q;
}

function repo(rows: any[]) {
  return { find: (filter: any) => chain(rows.filter((r) => matches(r, filter))) };
}

const row = (id: string, kind: string, market_id?: string) => ({
  id,
  ...(kind === 'pharmacy' ? { patient_account_id: 'pat-1' } : { patient_id: 'pat-1' }),
  status: 'CONFIRMED', state: 'CONFIRMED', items: [], createdAt: new Date('2026-01-01'),
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const mk = (kind: string) => repo([row(`${kind}-sa`, kind, 'SA'), row(`${kind}-bh`, kind, 'BH'), row(`${kind}-legacy`, kind)]);
  return new (UnifiedBookingsService as any)(
    mk('order'), mk('pharmacy'), mk('lab'), mk('radiology'), mk('nursing'), mk('consultation'),
    {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, undefined,
  );
}

const patient: any = { id: 'pat-1', role: 'patient' };
const keys = (out: any[]) => out.map((x: any) => `${x.kind}:${x.id}`).sort();

describe('UnifiedBookingsService.myTimeline market scope (M-03b)', () => {
  it('an SA request returns only SA entries from every store', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().myTimeline(patient));
    // Both order stores surface under kind 'pharmacy' (the timeline's own mapping:
    // generic orders and pharmacy orders are the two pharmacy-order collections).
    expect(keys(out)).toEqual([
      'consultation:consultation-sa', 'lab:lab-sa', 'nursing:nursing-sa',
      'pharmacy:order-sa', 'pharmacy:pharmacy-sa', 'radiology:radiology-sa',
    ]);
  });

  it('a BH request returns only BH entries from every store', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().myTimeline(patient));
    expect(keys(out)).toEqual([
      'consultation:consultation-bh', 'lab:lab-bh', 'nursing:nursing-bh',
      'pharmacy:order-bh', 'pharmacy:pharmacy-bh', 'radiology:radiology-bh',
    ]);
  });

  it('without a market context the timeline is unchanged (all stores, incl. legacy rows)', async () => {
    const out = await makeSvc().myTimeline(patient);
    expect(out.length).toBe(18);
    expect(keys(out)).toContain('lab:lab-legacy');
    expect(keys(out)).toContain('pharmacy:pharmacy-legacy');
  });
});
