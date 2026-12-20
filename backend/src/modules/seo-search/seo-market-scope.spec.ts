import { applySeoMarketScope, isOfferedForSeo, offeredConceptIdsForSeo, SEO_SURFACE_MARKET_ID } from './seo-market-scope';

/**
 * S4 guard: SEO surfaces are market-scoped, fail-closed. An item with no
 * active registration in the surface's market (SA today) is not in the
 * surface; SA-offered items pass through byte-equivalent (the scope only
 * adds the id restriction the patient reads already apply).
 */
describe('SEO market scope (S4)', () => {
  const registrations = [
    { kind: 'medicine', concept_id: 'sa-1', market_id: 'SA', status: 'active', effective_from: new Date(0) },
    { kind: 'medicine', concept_id: 'sa-2', market_id: 'SA', status: 'active', effective_from: new Date(0) },
    { kind: 'medicine', concept_id: 'eg-1', market_id: 'EG', status: 'active', effective_from: new Date(0) },
    { kind: 'medicine', concept_id: 'sa-retired', market_id: 'SA', status: 'retired', effective_from: new Date(0) },
    { kind: 'medicine', concept_id: 'sa-future', market_id: 'SA', status: 'active', effective_from: new Date(Date.now() + 86_400_000) },
    { kind: 'lab_test', concept_id: 'lab-1', market_id: 'SA', status: 'active', effective_from: new Date(0) },
  ];

  const matches = (row: Record<string, unknown>, filter: Record<string, unknown>): boolean =>
    Object.entries(filter).every(([k, v]) => {
      if (v !== null && typeof v === 'object' && '$lte' in (v as Record<string, unknown>)) {
        return (row[k] as Date).getTime() <= ((v as Record<string, unknown>).$lte as Date).getTime();
      }
      return row[k] === v;
    });

  const db = {
    collection: (name: string) => {
      expect(name).toBe('catalogue_registrations');
      return {
        find: (filter: Record<string, unknown>) => ({
          toArray: async () => registrations.filter((r) => matches(r as never, filter)),
        }),
        findOne: async (filter: Record<string, unknown>) =>
          registrations.find((r) => matches(r as never, filter)) ?? null,
      };
    },
  };

  it('the surface market is the launch market', () => {
    expect(SEO_SURFACE_MARKET_ID).toBe('SA');
  });

  it('offered ids are exactly the active, effective SA registrations of the kind', async () => {
    await expect(offeredConceptIdsForSeo(db as never, 'medicine')).resolves.toEqual(['sa-1', 'sa-2']);
    await expect(offeredConceptIdsForSeo(db as never, 'medicine', 'EG')).resolves.toEqual(['eg-1']);
  });

  it('an EG-only, retired, future or unregistered item is not offered in SA', async () => {
    await expect(isOfferedForSeo(db as never, 'medicine', 'sa-1')).resolves.toBe(true);
    await expect(isOfferedForSeo(db as never, 'medicine', 'eg-1')).resolves.toBe(false);
    await expect(isOfferedForSeo(db as never, 'medicine', 'sa-retired')).resolves.toBe(false);
    await expect(isOfferedForSeo(db as never, 'medicine', 'sa-future')).resolves.toBe(false);
    await expect(isOfferedForSeo(db as never, 'medicine', 'never-registered')).resolves.toBe(false);
  });

  it('applying the scope to a governance filter only adds the id restriction', () => {
    const filter: Record<string, unknown> = {
      is_deleted: { $ne: true }, public_eligibility: true,
      medical_review_status: 'approved', indexing_eligibility: true,
    };
    const scoped = applySeoMarketScope({ ...filter }, ['sa-1', 'sa-2']);
    expect(scoped).toEqual({ ...filter, id: { $in: ['sa-1', 'sa-2'] } });
  });

  it('fail-closed: an empty offered set matches nothing (no not-configured escape)', () => {
    expect(applySeoMarketScope({}, [])).toEqual({ id: { $in: [] } });
  });

  it('an existing id constraint is intersected, never widened', () => {
    expect(applySeoMarketScope({ id: 'eg-1' }, ['sa-1'])).toEqual({ id: { $in: [] } });
    expect(applySeoMarketScope({ id: 'sa-1' }, ['sa-1', 'sa-2'])).toEqual({ id: { $in: ['sa-1'] } });
    expect(applySeoMarketScope({ id: { $in: ['sa-1', 'eg-1'] } }, ['sa-1', 'sa-2']))
      .toEqual({ id: { $in: ['sa-1'] } });
    expect(applySeoMarketScope({ id: { $ne: 'x' } }, ['sa-1']))
      .toEqual({ id: { $ne: 'x' }, $and: [{ id: { $in: ['sa-1'] } }] });
  });
});
