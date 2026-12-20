import { runWithMarketContext } from '../markets/market-context';
import { HomeCareSvc } from './home-care.service';

/**
 * M-03b cross-market fixture for the home-care booking list: homecarebookings rows are born
 * stamped (M-01), so the patient's list inside one market's request returns that market's
 * bookings only; a context-less call is unchanged.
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

const booking = (id: string, market_id?: string) => ({
  id, patient_id: 'pat-1', state: 'CONFIRMED', items: [], createdAt: new Date('2026-01-01'),
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const bkg = repo([booking('hb-sa', 'SA'), booking('hb-bh', 'BH'), booking('hb-legacy')]);
  return new (HomeCareSvc as any)(repo([]), bkg, repo([]), repo([]), repo([]), {}, {}, {});
}

const patient: any = { id: 'pat-1', role: 'patient' };

describe('HomeCareSvc.mineFor market scope (M-03b)', () => {
  it('an SA request returns only the SA bookings', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().mineFor(patient));
    expect(out.map((b: any) => b.id)).toEqual(['hb-sa']);
  });

  it('a BH request returns only the BH bookings', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().mineFor(patient));
    expect(out.map((b: any) => b.id)).toEqual(['hb-bh']);
  });

  it('without a market context the list is unchanged', async () => {
    const out = await makeSvc().mineFor(patient);
    expect(out.map((b: any) => b.id).sort()).toEqual(['hb-bh', 'hb-legacy', 'hb-sa']);
  });
});
