import { LocationService } from './location.service';

/**
 * Market isolation for the public location reads EG-9 left unscoped
 * (districts / by-code / resolve) and for the seed packs that insert the
 * rows those reads scope over. The fake model really applies the filters,
 * so a missing market clause shows up as another market's rows.
 */
const ROWS: any[] = [
  { code: 'sa-riyadh', name_ar: 'الرياض', name_en: 'Riyadh', type: 'city', parent_code: 'sa-central', aliases: [], is_active: true, market_id: 'SA' },
  { code: 'sa-riyadh-001', name_ar: 'حي العليا', name_en: 'Al Olaya', type: 'district', parent_code: 'sa-riyadh', aliases: [], is_active: true, market_id: 'SA' },
  // Legacy Saudi district the backfill has not reached: belongs to SA only.
  { code: 'sa-riyadh-002', name_ar: 'حي الملز', name_en: 'Al Malaz', type: 'district', parent_code: 'sa-riyadh', aliases: [], is_active: true },
  { code: 'eg-cai', name_ar: 'القاهرة', name_en: 'Cairo', type: 'city', parent_code: 'eg-cairo-gov', aliases: [], is_active: true, market_id: 'EG' },
  { code: 'eg-cai-001', name_ar: 'حي المعادي', name_en: 'Maadi', type: 'district', parent_code: 'eg-cai', aliases: [], is_active: true, market_id: 'EG' },
];

function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: any) => matches(row, c));
    if (key === '$or') return cond.some((c: any) => matches(row, c));
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('$exists' in cond) return (row[key] !== undefined) === cond.$exists;
      if ('$in' in cond) return cond.$in.includes(row[key] ?? null);
      if ('$nin' in cond) return !cond.$nin.includes(row[key] ?? null);
      return false;
    }
    return (row[key] ?? null) === cond;
  });
}

function makeService(egStatus: string | null) {
  const model: any = {
    find: jest.fn((filter: any) => {
      const rows = ROWS.filter((r) => matches(r, filter));
      return { sort: () => ({ lean: async () => rows }), lean: async () => rows };
    }),
    findOne: jest.fn((filter: any) => ({ lean: async () => ROWS.find((r) => matches(r, filter)) ?? null })),
    bulkWrite: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({}),
    db: {
      collection: (name: string) => ({
        findOne: async (filter: any) =>
          name === 'markets' && filter.id === 'EG' && egStatus ? { status: egStatus } : null,
      }),
    },
  };
  return { svc: new LocationService(model), model };
}

describe('location public reads are market-scoped', () => {
  it('districts on the launch surface exclude EG rows but keep legacy unstamped SA rows', async () => {
    const { svc } = makeService('live');
    const codes = (await svc.getDistricts()).map((r: any) => r.code);
    expect(codes).toEqual(expect.arrayContaining(['sa-riyadh-001', 'sa-riyadh-002']));
    expect(codes).not.toContain('eg-cai-001');
  });

  it('districts for a served EG market answer EG rows only, never SA or legacy rows', async () => {
    const { svc } = makeService('live');
    const codes = (await (svc as any).getDistricts(undefined, 'EG')).map((r: any) => r.code);
    expect(codes).toEqual(['eg-cai-001']);
  });

  it('districts for a draft EG market answer empty, never the launch market rows', async () => {
    const { svc } = makeService('draft');
    expect(await (svc as any).getDistricts(undefined, 'EG')).toEqual([]);
    expect(await (svc as any).getDistricts('eg-cai', 'EG')).toEqual([]);
  });

  it('by-code does not open another market row', async () => {
    const { svc } = makeService('live');
    expect(await svc.findByCode('eg-cai')).toBeNull();
    expect((await (svc as any).findByCode('eg-cai', 'EG'))?.code).toBe('eg-cai');
    expect((await svc.findByCode('sa-riyadh'))?.code).toBe('sa-riyadh');
  });

  it('resolve does not match another market city, and resolves it on its own surface', async () => {
    const { svc } = makeService('live');
    expect(await svc.resolveFromText('عيادات في القاهرة')).toBeNull();
    const eg = await (svc as any).resolveFromText('عيادات في القاهرة', 'EG');
    expect(eg?.city?.code).toBe('eg-cai');
    const sa = await svc.resolveFromText('عيادات في الرياض');
    expect(sa?.city?.code).toBe('sa-riyadh');
  });

  it('seed packs insert rows stamped with their own market', async () => {
    const { svc, model } = makeService('live');
    const prev = process.env.LOCATIONS_SEED_EGYPT;
    process.env.LOCATIONS_SEED_EGYPT = 'yes';
    try {
      await svc.seedInitialLocations();
    } finally {
      if (prev === undefined) delete process.env.LOCATIONS_SEED_EGYPT;
      else process.env.LOCATIONS_SEED_EGYPT = prev;
    }
    const inserted = model.bulkWrite.mock.calls.flatMap((c: any[]) =>
      c[0].map((op: any) => op.updateOne.update.$setOnInsert),
    );
    const sa = inserted.filter((r: any) => String(r.code).startsWith('sa'));
    const eg = inserted.filter((r: any) => String(r.code).startsWith('eg'));
    expect(sa.length).toBeGreaterThan(0);
    expect(eg.length).toBeGreaterThan(0);
    expect(sa.every((r: any) => r.market_id === 'SA')).toBe(true);
    expect(eg.every((r: any) => r.market_id === 'EG')).toBe(true);
  });
});
