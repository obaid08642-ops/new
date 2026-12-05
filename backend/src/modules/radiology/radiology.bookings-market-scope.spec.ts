import { runWithMarketContext } from '../markets/market-context';
import { RadiologyOpsService } from './radiology.service';

/**
 * M-03b cross-market fixture for the radiology booking lists: both booking models share the
 * one scoped `radiologybookings` collection (module registration evidence in the slice body),
 * so the patient's list (current + center store), the provider list, the admin list and the
 * reports list inside one market's request return that market's bookings only; a context-less
 * call is unchanged.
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
  return {
    find: (filter: any) => chain(rows.filter((r) => matches(r, filter))),
    findOne: (filter: any) => chain(rows.filter((r) => matches(r, filter)).slice(0, 1)),
  };
}

const booking = (id: string, extra: any = {}) => ({
  id, patient_id: 'pat-1', provider_account_id: 'rad-1', state: 'CONFIRMED', items: [], createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-02'),
  ...extra,
});

function makeSvc() {
  const bkg = repo([
    booking('rb-sa', { market_id: 'SA' }),
    booking('rb-bh', { market_id: 'BH' }),
    booking('rb-legacy'),
    booking('rb-sa-report', { market_id: 'SA', state: 'REPORT_READY' }),
  ]);
  const center = repo([
    booking('rc-sa', { patient_id: 'mongo-1', market_id: 'SA', status: 'CONFIRMED' }),
    booking('rc-bh', { patient_id: 'mongo-1', market_id: 'BH', status: 'CONFIRMED' }),
    booking('rc-sa-report', { patient_id: 'mongo-1', market_id: 'SA', status: 'REPORT_READY' }),
  ]);
  // findOne().lean() resolves to a single document in Mongoose (not an array) — the chain
  // helper resolves to row arrays, so the users stub needs its own single-doc chain.
  const users = {
    findOne: (filter: any) => {
      const row = [{ _id: 'mongo-1', id: 'pat-1' }].filter((r) => matches(r, filter))[0] ?? null;
      const q: any = { lean: async () => row, then: (res: any, rej: any) => Promise.resolve(row).then(res, rej) };
      return q;
    },
  };
  return new (RadiologyOpsService as any)(repo([]), bkg, center, users, repo([]), repo([]), repo([]), {}, {});
}

const patient: any = { id: 'pat-1', role: 'patient' };
const radUser: any = { id: 'rad-1', role: 'radiology' };

describe('RadiologyOpsService booking lists market scope (M-03b)', () => {
  it('the patient list inside an SA request returns only SA bookings from both stores', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().mineFor(patient));
    expect(out.map((b: any) => b.id).sort()).toEqual(['rb-sa', 'rb-sa-report', 'rc-sa', 'rc-sa-report']);
  });

  it('the patient list inside a BH request returns only BH bookings', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().mineFor(patient));
    expect(out.map((b: any) => b.id).sort()).toEqual(['rb-bh', 'rc-bh']);
  });

  it('the patient list without a market context is unchanged', async () => {
    const out = await makeSvc().mineFor(patient);
    expect(out.map((b: any) => b.id).sort()).toEqual(['rb-bh', 'rb-legacy', 'rb-sa', 'rb-sa-report', 'rc-bh', 'rc-sa', 'rc-sa-report']);
  });

  it('the provider list is scoped to the request market', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listForProvider(radUser));
    expect(out.map((b: any) => b.id).sort()).toEqual(['rb-sa', 'rb-sa-report']);
  });

  it('the admin list is scoped by the request market', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().adminListAll({}));
    expect(out.map((b: any) => b.id)).toEqual(['rb-bh']);
  });

  it('the reports list is scoped to the request market', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().myReports(patient));
    expect(out.map((b: any) => b.id).sort()).toEqual(['rb-sa-report', 'rc-sa-report']);
    const none = await runWithMarketContext(BH, () => makeSvc().myReports(patient));
    expect(none).toEqual([]);
  });
});
