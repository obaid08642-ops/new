import {
  applyProjectionMarketScope,
  deriveProjectionMarketStamp,
  projectionMarketClause,
  projectionStampMatches,
  resolveProjectionMarketStamp,
} from './projection-market-stamp';

describe('deriveProjectionMarketStamp', () => {
  it('stamped source belongs to its own market', () => {
    expect(deriveProjectionMarketStamp('provider', { market_id: 'EG' })).toEqual({ market_id: 'EG', market_ids: ['EG'] });
    expect(deriveProjectionMarketStamp('doctor', { market_id: 'SA' })).toEqual({ market_id: 'SA', market_ids: ['SA'] });
  });

  it('unstamped legacy stamped-type source is the launch market (never vanishes)', () => {
    expect(deriveProjectionMarketStamp('facility', {})).toEqual({ market_id: 'SA', market_ids: ['SA'] });
    expect(deriveProjectionMarketStamp('pharmacy', { market_id: null })).toEqual({ market_id: 'SA', market_ids: ['SA'] });
  });

  it('global concept belongs to its registration markets; primary is SA when offered there', () => {
    expect(deriveProjectionMarketStamp('medicine', {}, ['EG', 'SA'])).toEqual({ market_id: 'SA', market_ids: ['EG', 'SA'] });
    expect(deriveProjectionMarketStamp('lab_service', {}, ['EG'])).toEqual({ market_id: 'EG', market_ids: ['EG'] });
    expect(deriveProjectionMarketStamp('service', {}, ['EG', 'EG'])).toEqual({ market_id: 'EG', market_ids: ['EG'] });
  });

  it('global concept with no registrations: launch-market legacy (not configured yet)', () => {
    expect(deriveProjectionMarketStamp('radiology_service', {}, [])).toEqual({ market_id: 'SA', market_ids: ['SA'] });
  });
});

describe('resolveProjectionMarketStamp', () => {
  const dbWith = (rows: any[]) => ({
    collection: jest.fn(() => ({
      findOne: jest.fn(async () => null),
      find: jest.fn(() => ({ toArray: async () => rows })),
    })),
  }) as any;

  it('concept: reads active registrations for the concept', async () => {
    const db = dbWith([{ market_id: 'EG' }]);
    expect(await resolveProjectionMarketStamp(db, 'lab_test', {}, 'lab-1')).toEqual({ market_id: 'EG', market_ids: ['EG'] });
    expect(db.collection).toHaveBeenCalledWith('catalogue_registrations');
  });

  it('stamped type: no registration read', async () => {
    const db = dbWith([{ market_id: 'EG' }]);
    expect(await resolveProjectionMarketStamp(db, 'provider', { market_id: 'SA' }, 'p1')).toEqual({ market_id: 'SA', market_ids: ['SA'] });
    expect(db.collection).not.toHaveBeenCalled();
  });

  it('registration read failure falls back to launch legacy, never fails the write', async () => {
    const db = { collection: () => ({ findOne: async () => null, find: () => ({ toArray: async () => { throw new Error('down'); } }) }) } as any;
    expect(await resolveProjectionMarketStamp(db, 'medicine', {}, 'm1')).toEqual({ market_id: 'SA', market_ids: ['SA'] });
  });
});

describe('projectionMarketClause (reader scope)', () => {
  it('non-launch: exact membership only — unstamped projections are excluded', () => {
    expect(projectionMarketClause('EG')).toEqual({ market_ids: 'EG' });
  });

  it('launch: membership or unstamped legacy; EG-only rows excluded by construction', () => {
    const clause = projectionMarketClause('SA') as any;
    expect(clause.$or).toContainEqual({ market_ids: 'SA' });
    expect(clause.$or).toContainEqual({ market_ids: { $exists: false } });
    const f: Record<string, any> = { indexable: true };
    applyProjectionMarketScope(f, 'EG');
    expect(f).toEqual({ indexable: true, $and: [{ market_ids: 'EG' }] });
  });
});

describe('projectionStampMatches (reconciliation drift)', () => {
  it('exact stamp matches regardless of stored order; legacy unstamped drifts', () => {
    const stamp = { market_id: 'SA', market_ids: ['EG', 'SA'] };
    expect(projectionStampMatches({ market_id: 'SA', market_ids: ['SA', 'EG'] }, stamp)).toBe(true);
    expect(projectionStampMatches({}, stamp)).toBe(false);
    expect(projectionStampMatches({ market_id: 'EG', market_ids: ['EG'] }, stamp)).toBe(false);
  });
});
