import { runWithMarketContext } from '../markets/market-context';
import { LabsService } from './labs.service';

/**
 * M-03b cross-market fixture for the lab booking lists: labbookings rows are born stamped
 * (M-01), so the patient's list, the provider inbox and the admin list inside one market's
 * request return that market's bookings only; a context-less call is unchanged.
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
      if ('$nin' in v) { if ((v.$nin as any[]).map(String).includes(String(rv))) return false; continue; }
      if ('$eq' in v) { if (String(rv) !== String(v.$eq)) return false; continue; }
      if ('$ne' in v) { if (String(rv) === String(v.$ne)) return false; continue; }
      if ('$lt' in v) { if (!(new Date(rv).getTime() < new Date(v.$lt).getTime())) return false; continue; }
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

const booking = (id: string, extra: any = {}) => ({
  id, patient_id: 'pat-1', provider_account_id: 'lab-1', state: 'CONFIRMED', items: [], createdAt: new Date('2026-01-01'),
  ...extra,
});

function makeSvc() {
  const bkg = repo([
    booking('lb-sa', { market_id: 'SA' }),
    booking('lb-bh', { market_id: 'BH' }),
    booking('lb-legacy'),
  ]);
  return new (LabsService as any)(repo([]), bkg, repo([]), {}, {}, {}, {}, {});
}

const patient: any = { id: 'pat-1', role: 'patient' };
const labUser: any = { id: 'lab-1', role: 'lab' };

describe('LabsService booking lists market scope (M-03b)', () => {
  it('the patient list inside an SA request returns only SA bookings', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().mineFor(patient));
    expect(out.map((b: any) => b.id)).toEqual(['lb-sa']);
  });

  it('the patient list inside a BH request returns only BH bookings', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().mineFor(patient));
    expect(out.map((b: any) => b.id)).toEqual(['lb-bh']);
  });

  it('the patient list without a market context is unchanged', async () => {
    const out = await makeSvc().mineFor(patient);
    expect(out.map((b: any) => b.id).sort()).toEqual(['lb-bh', 'lb-legacy', 'lb-sa']);
  });

  it('the provider inbox is scoped to the request market', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listForProvider(labUser));
    expect(out.map((b: any) => b.id)).toEqual(['lb-sa']);
  });

  it('the admin list is scoped by the request market, not by an admin role', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().adminListAll({}));
    expect(out.map((b: any) => b.id)).toEqual(['lb-bh']);
    const all = await makeSvc().adminListAll({});
    expect(all.map((b: any) => b.id).sort()).toEqual(['lb-bh', 'lb-legacy', 'lb-sa']);
  });
});
