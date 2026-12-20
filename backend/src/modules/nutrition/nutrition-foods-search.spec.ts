import { NutritionFoodsController, seedNutritionFoodsIfEmpty } from './nutrition-compat.controller';

/**
 * Audit5 B2 clinical-tail F5: the food search interpolated the raw query into a
 * Mongo $regex (regex injection / ReDoS-shaped input, unbounded length) and ran an
 * insertMany seed inside the GET handler. The search now escapes + caps the term
 * and never writes; seeding is a boot-time, idempotent function.
 */
function fakeConn(rows: any[] = []) {
  const state = { rows: [...rows], inserts: [] as any[], lastFilter: null as any };
  const conn: any = {
    collection: () => ({
      estimatedDocumentCount: async () => state.rows.length,
      insertMany: async (docs: any[]) => { state.inserts.push(...docs); state.rows.push(...docs); return { insertedCount: docs.length }; },
      find: (filter: any) => {
        state.lastFilter = filter;
        return { limit: () => ({ toArray: async () => state.rows }) };
      },
    }),
  };
  return { conn, state };
}

describe('nutrition food search (F5)', () => {
  it('escapes regex metacharacters in the query instead of interpolating them raw', async () => {
    const { conn, state } = fakeConn([{ name_ar: 'أرز' }]);
    const c = new NutritionFoodsController(conn);
    await c.search('.*(a+)+$');
    expect(state.lastFilter.name_ar.$regex).toBe('\\.\\*\\(a\\+\\)\\+\\$');
    expect(state.lastFilter.name_ar.$options).toBe('i');
  });

  it('caps the query length at 100 chars', async () => {
    const { conn, state } = fakeConn([]);
    const c = new NutritionFoodsController(conn);
    await c.search('x'.repeat(500));
    expect(state.lastFilter.name_ar.$regex).toHaveLength(100);
  });

  it('never writes on a GET, even when the collection is empty', async () => {
    const { conn, state } = fakeConn([]);
    const c = new NutritionFoodsController(conn);
    await c.search('رز');
    expect(state.inserts).toHaveLength(0);
  });

  it('an empty query lists without a filter', async () => {
    const { conn, state } = fakeConn([]);
    const c = new NutritionFoodsController(conn);
    await c.search('');
    expect(state.lastFilter).toEqual({});
  });

  it('seeding inserts the reference foods only when the collection is empty', async () => {
    const empty = fakeConn([]);
    await expect(seedNutritionFoodsIfEmpty(empty.conn)).resolves.toBe(24);
    expect(empty.state.inserts).toHaveLength(24);
    const filled = fakeConn([{ name_ar: 'موجود' }]);
    await expect(seedNutritionFoodsIfEmpty(filled.conn)).resolves.toBe(0);
    expect(filled.state.inserts).toHaveLength(0);
  });
});
