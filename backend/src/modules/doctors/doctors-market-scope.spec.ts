import { DoctorsService } from './doctors.module';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Public doctor reads are market-scoped: `doctors` is a market-stamped
 * collection, so an Egypt-resolved request must never list, open,
 * count or slot-check a Saudi (or unstamped legacy) doctor, and a Saudi
 * request must never see an Egypt-stamped doctor — while unstamped
 * legacy Saudi rows stay visible on SA (correct-market rows are never
 * hidden). No request context keeps today's global read.
 */

const ctx = (market_id: string) => ({ market_id }) as any;

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries(filter ?? {})) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const cell = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof RegExp)) {
      const ops = v as any;
      if ('$eq' in ops && cell !== ops.$eq) return false;
      if ('$ne' in ops && cell === ops.$ne) return false;
      if ('$exists' in ops && (k in row) !== ops.$exists) return false;
      if ('$in' in ops && !ops.$in.includes(cell)) return false;
      if ('$regex' in ops && !new RegExp(ops.$regex, ops.$options ?? '').test(String(cell ?? ''))) return false;
      continue;
    }
    if (Array.isArray(cell) ? !cell.includes(v) : cell !== v) return false;
  }
  return true;
}

const base = {
  is_accepting: true, is_deleted: false, status: 'published',
  rating: 5, reviews_count: 1, gender: 'male', languages: ['ar'],
  weekly_schedule: { sun: [{ start: '09:00', end: '10:00' }] },
  default_slot_minutes: 30, max_bookings_per_slot: 1, blocked_dates: [],
};
const ROWS = [
  { ...base, id: 'sa-1', name_en: 'Saudi Doc', specialty: 'cardiology', specialty_ar: 'قلب', market_id: 'SA' },
  { ...base, id: 'legacy-1', name_en: 'Legacy Doc', specialty: 'cardiology', specialty_ar: 'قلب' },
  { ...base, id: 'eg-1', name_en: 'Egypt Doc', specialty: 'dermatology', specialty_ar: 'جلدية', market_id: 'EG' },
];

function makeService() {
  const chain = (rows: any[]) => ({
    sort: () => chain(rows),
    limit: () => chain(rows),
    lean: async () => rows,
  });
  const doctors: any = {
    find: (filter: any) => chain(ROWS.filter((r) => matches(r, filter))),
    findOne: (filter: any) => ({ lean: async () => ROWS.find((r) => matches(r, filter)) ?? null }),
    distinct: async (field: string, filter: any = {}) => [...new Set(ROWS.filter((r) => matches(r, filter)).map((r: any) => r[field]))],
    countDocuments: async (filter: any) => ROWS.filter((r) => matches(r, filter)).length,
  };
  const appts: any = { find: () => ({ lean: async () => [] }) };
  return new DoctorsService(doctors, appts, {} as any, {} as any, {} as any, {} as any);
}

describe('DoctorsService public reads market scope', () => {
  it('EG list shows only Egypt-stamped doctors (never Saudi or unstamped legacy)', async () => {
    const svc = makeService();
    const out: any[] = await runWithMarketContext(ctx('EG'), () => svc.listDoctors({}));
    expect(out.map((d) => d.id)).toEqual(['eg-1']);
  });

  it('SA list keeps Saudi + unstamped legacy rows and excludes Egypt-stamped', async () => {
    const svc = makeService();
    const out: any[] = await runWithMarketContext(ctx('SA'), () => svc.listDoctors({}));
    expect(out.map((d) => d.id).sort()).toEqual(['legacy-1', 'sa-1']);
  });

  it('EG detail of a Saudi/legacy doctor is not found; SA detail of legacy still works', async () => {
    const svc = makeService();
    await expect(runWithMarketContext(ctx('EG'), () => svc.doctorDetail('sa-1'))).rejects.toThrow();
    await expect(runWithMarketContext(ctx('EG'), () => svc.doctorDetail('legacy-1'))).rejects.toThrow();
    const ok: any = await runWithMarketContext(ctx('SA'), () => svc.doctorDetail('legacy-1'));
    expect(ok.id).toBe('legacy-1');
    await expect(runWithMarketContext(ctx('SA'), () => svc.doctorDetail('eg-1'))).rejects.toThrow();
  });

  it('specialties are counted inside the request market only', async () => {
    const svc = makeService();
    const eg: any[] = await runWithMarketContext(ctx('EG'), () => svc.specialties());
    expect(eg).toEqual([{ key: 'dermatology', label_ar: 'جلدية', count: 1 }]);
    const sa: any[] = await runWithMarketContext(ctx('SA'), () => svc.specialties());
    expect(sa).toEqual([{ key: 'cardiology', label_ar: 'قلب', count: 2 }]);
  });

  it('EG slots for a Saudi doctor are not found; SA slots for legacy doctor still answer', async () => {
    const svc = makeService();
    await expect(runWithMarketContext(ctx('EG'), () => svc.availableSlots('sa-1', '2030-01-06'))).rejects.toThrow();
    const slots = await runWithMarketContext(ctx('SA'), () => svc.availableSlots('legacy-1', '2030-01-06'));
    expect(slots.length).toBeGreaterThan(0);
  });

  it('no request context keeps the global read', async () => {
    const svc = makeService();
    const out: any[] = await svc.listDoctors({});
    expect(out.map((d) => d.id).sort()).toEqual(['eg-1', 'legacy-1', 'sa-1']);
  });
});
