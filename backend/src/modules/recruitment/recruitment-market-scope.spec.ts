import { RecruitmentService } from './recruitment.module';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Public recruitment reads are market-scoped: `job_postings` is a
 * market-stamped collection, so an Egypt-resolved request must never
 * list, open or apply to a Saudi (or unstamped legacy) job, and a Saudi
 * request must never see an Egypt-stamped job — while unstamped legacy
 * Saudi rows stay visible on SA (correct-market rows are never hidden).
 * The public detail also answers published posts only: a guest draft
 * (with its contact phone) must not be readable by id before admin
 * review. Owners/admins keep their own-job and moderation reads, and
 * no request context keeps today's global published read.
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
      continue;
    }
    if (cell !== v) return false;
  }
  return true;
}

const ROWS = [
  { id: 'sa-1', title: 'Saudi job', status: 'published', is_deleted: false, facility_id: 'f-sa', market_id: 'SA', createdAt: new Date(3) },
  { id: 'legacy-1', title: 'Legacy job', status: 'published', is_deleted: false, facility_id: 'f-sa', createdAt: new Date(2) },
  { id: 'eg-1', title: 'Egypt job', status: 'published', is_deleted: false, facility_id: 'f-eg', market_id: 'EG', createdAt: new Date(1) },
  { id: 'eg-draft', title: 'Egypt draft', status: 'draft', is_deleted: false, facility_id: 'guest:device-1234', guest_device_id: 'device-1234', contact_phone: '+201000000000', market_id: 'EG', createdAt: new Date(4) },
  { id: 'sa-draft', title: 'Saudi draft', status: 'draft', is_deleted: false, facility_id: 'f-sa', market_id: 'SA', createdAt: new Date(5) },
];

function makeService() {
  const chain = (rows: any[]) => ({
    sort: () => chain(rows),
    limit: () => chain(rows),
    lean: async () => rows,
  });
  const jobs: any = {
    find: (filter: any) => chain(ROWS.filter((r) => matches(r, filter))),
    findOne: (filter: any) => ({ lean: async () => ROWS.find((r) => matches(r, filter)) ?? null }),
    countDocuments: async () => 0,
  };
  const candidates: any = {
    findOne: () => ({ lean: async () => ({ id: 'c1', user_id: 'u1' }) }),
  };
  const apps: any = {
    findOne: () => ({ lean: async () => null }),
    create: async (doc: any) => ({ ...doc, toObject: () => ({ id: 'a1', ...doc }) }),
  };
  return new RecruitmentService(candidates, jobs, apps);
}

describe('RecruitmentService public reads market scope', () => {
  it('EG list shows only Egypt-stamped published jobs (never Saudi or unstamped legacy)', async () => {
    const svc = makeService();
    const out: any[] = await runWithMarketContext(ctx('EG'), () => svc.listJobs({}, null));
    expect(out.map((j) => j.id)).toEqual(['eg-1']);
  });

  it('SA list keeps Saudi + unstamped legacy published jobs and excludes Egypt-stamped', async () => {
    const svc = makeService();
    const out: any[] = await runWithMarketContext(ctx('SA'), () => svc.listJobs({}, null));
    expect(out.map((j) => j.id).sort()).toEqual(['legacy-1', 'sa-1']);
  });

  it('EG detail of a Saudi/legacy job is not found; SA detail of legacy still works, Egypt job does not', async () => {
    const svc = makeService();
    await expect(runWithMarketContext(ctx('EG'), () => svc.getJob('sa-1'))).rejects.toThrow('Job posting not found');
    await expect(runWithMarketContext(ctx('EG'), () => svc.getJob('legacy-1'))).rejects.toThrow('Job posting not found');
    const ok: any = await runWithMarketContext(ctx('SA'), () => svc.getJob('legacy-1'));
    expect(ok.id).toBe('legacy-1');
    await expect(runWithMarketContext(ctx('SA'), () => svc.getJob('eg-1'))).rejects.toThrow('Job posting not found');
  });

  it('public detail never answers a draft (guest contact details stay behind admin review); owner and admin still can', async () => {
    const svc = makeService();
    await expect(runWithMarketContext(ctx('EG'), () => svc.getJob('eg-draft'))).rejects.toThrow('Job posting not found');
    await expect(runWithMarketContext(ctx('SA'), () => svc.getJob('sa-draft'))).rejects.toThrow('Job posting not found');
    const own: any = await runWithMarketContext(ctx('EG'), () => (svc as any).getJob('sa-draft', { id: 'f-sa', role: 'hospital' }));
    expect(own.id).toBe('sa-draft');
    const admin: any = await runWithMarketContext(ctx('SA'), () => (svc as any).getJob('eg-draft', { id: 'admin-1', role: 'admin' }));
    expect(admin.id).toBe('eg-draft');
  });

  it('owner own-jobs list and admin list are not hidden by the request market', async () => {
    const svc = makeService();
    const own: any[] = await runWithMarketContext(ctx('SA'), () =>
      svc.listJobs({ facility_id: 'f-eg' }, { id: 'f-eg', role: 'hospital' }));
    expect(own.map((j) => j.id)).toEqual(['eg-1']);
    const admin: any[] = await runWithMarketContext(ctx('SA'), () =>
      svc.listJobs({ status: 'draft' }, { id: 'admin-1', role: 'admin' }));
    expect(admin.map((j) => j.id).sort()).toEqual(['eg-draft', 'sa-draft']);
  });

  it('applying cross-market is refused for guest and account applicants; same-market guest apply works', async () => {
    const svc = makeService();
    await expect(runWithMarketContext(ctx('EG'), () =>
      svc.guestApply('device-9999', 'sa-1', { name: 'N', phone: '01' }))).rejects.toThrow('not open for applications');
    await expect(runWithMarketContext(ctx('EG'), () =>
      svc.applyForJob('u1', 'legacy-1', {}))).rejects.toThrow('not open for applications');
    const ok: any = await runWithMarketContext(ctx('EG'), () =>
      svc.guestApply('device-9999', 'eg-1', { name: 'N', phone: '01' }));
    expect(ok.job_id).toBe('eg-1');
  });

  it('no request context keeps the global published read', async () => {
    const svc = makeService();
    const out: any[] = await svc.listJobs({}, null);
    expect(out.map((j) => j.id).sort()).toEqual(['eg-1', 'legacy-1', 'sa-1']);
  });
});
