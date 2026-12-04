/**
 * M-01 (finding D-3): the runtime stamping path. A write on a market-scoped collection that runs inside a
 * MarketContext is born stamped with that context's `market_id`/`operator_id`; an explicit market on the write
 * always wins; a context-less write is left for the explicit writers (backfill/seeds/jobs). Real MongoDB.
 */
import mongoose, { Connection, Model, Schema } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { FamilyGroupSchema } from '../../schemas/family.schemas';
import { isMarketScopedCollection, marketScopePlugin, stampMarketFields } from './market-scope';
import { currentMarketContext, runWithMarketContext, MarketContext } from './market-context';
import { SA_CONFIG_V1 } from './sa-market.seed';

jest.setTimeout(120_000);

const saCtx: MarketContext = { market_id: 'SA', country: 'SA', operator_id: 'op-sa-default', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'default', config: SA_CONFIG_V1 };
const bhCtx: MarketContext = { market_id: 'BH', country: 'BH', operator_id: 'op-bh-test', currency: 'BHD', timezone: 'Asia/Bahrain', config_version: 1, source: 'header', config: SA_CONFIG_V1 };

describe('stampMarketFields (the raw-write insert helper)', () => {
  it('no context -> no stamp (context-less writers stamp explicitly)', () => {
    expect(currentMarketContext()).toBeUndefined();
    expect(stampMarketFields({})).toEqual({});
  });
  it('fills both fields from the context when the write carries neither', () => {
    expect(stampMarketFields({}, saCtx)).toEqual({ market_id: 'SA', operator_id: 'op-sa-default' });
  });
  it('an explicit market on the write always wins; only the missing key is filled', () => {
    expect(stampMarketFields({ market_id: 'EG' }, saCtx)).toEqual({ operator_id: 'op-sa-default' });
    expect(stampMarketFields({ market_id: 'EG', operator_id: 'op-eg' }, saCtx)).toEqual({});
  });
});

describe('isMarketScopedCollection (the backfill inventory is the scope)', () => {
  it.each([['orders'], ['family_groups'], ['appointments'], ['transactions'], ['users']])('%s is scoped', (c) => {
    expect(isMarketScopedCollection(c)).toBe(true);
  });
  it.each([['markets'], ['market_configs'], ['catalogue_registrations'], ['revoked_sessions'], [undefined]])('%s is not scoped', (c) => {
    expect(isMarketScopedCollection(c)).toBe(false);
  });
});

describe('marketScopePlugin application', () => {
  it('declares market_id/operator_id on a scoped schema that lacks them', () => {
    const schema = new Schema({ name: { type: String } }, { collection: 'orders' });
    marketScopePlugin(schema, { stampOnly: true });
    expect(schema.path('market_id')).toBeDefined();
    expect(schema.path('operator_id')).toBeDefined();
  });
  it('leaves a non-scoped schema untouched', () => {
    const schema = new Schema({ name: { type: String } }, { collection: 'markets' });
    marketScopePlugin(schema, { stampOnly: true });
    expect(schema.path('market_id')).toBeUndefined();
    expect(schema.path('operator_id')).toBeUndefined();
  });
  it('never redeclares a market_id the schema already has (its required rule survives)', () => {
    const schema = new Schema({ market_id: { type: String, required: true } }, { collection: 'orders' });
    marketScopePlugin(schema, { stampOnly: true });
    const M = mongoose.model('M01RedeclareProbe', schema);
    const err = new M({}).validateSync();
    expect(err?.errors?.market_id).toBeDefined();
  });
});

describe('market stamping + scoped reads on a real scoped schema (family_groups)', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let Group: Model<any>;
  let n = 0;
  const make = (over: Record<string, unknown> = {}) => ({ id: `g${++n}`, owner_id: 'owner-1', name: 'Family', ...over });
  const raw = (id: string) => conn.collection('family_groups').findOne({ id } as any) as Promise<any>;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'm01' }).asPromise();
    const schema = FamilyGroupSchema.clone();
    marketScopePlugin(schema); // direct opt-in: stamping + read guard
    Group = conn.model('FamilyGroupM01', schema);
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('a create inside a market context is born stamped with that market (the unstamped-write pin)', async () => {
    const g = await runWithMarketContext(saCtx, () => Group.create(make()));
    const row = await raw(g.id);
    expect(row.market_id).toBe('SA');
    expect(row.operator_id).toBe('op-sa-default');
  });

  it('the stamp follows the context, not a default: a BH-context create is stamped BH', async () => {
    const g = await runWithMarketContext(bhCtx, () => Group.create(make()));
    const row = await raw(g.id);
    expect(row.market_id).toBe('BH');
    expect(row.operator_id).toBe('op-bh-test');
  });

  it('an explicit market_id on the write wins over the context', async () => {
    const g = await runWithMarketContext(saCtx, () => Group.create(make({ market_id: 'EG' })));
    const row = await raw(g.id);
    expect(row.market_id).toBe('EG');
  });

  it('insertMany stamps every document', async () => {
    const docs = await runWithMarketContext(saCtx, () => Group.insertMany([make(), make()]));
    for (const d of docs) {
      const row = await raw((d as any).id);
      expect(row.market_id).toBe('SA');
    }
  });

  it('an upsert is born stamped via $setOnInsert', async () => {
    await runWithMarketContext(bhCtx, async () => { await Group.findOneAndUpdate({ id: 'g-upsert' }, { $set: { name: 'Upserted' } }, { upsert: true, new: true }); });
    const row = await raw('g-upsert');
    expect(row.market_id).toBe('BH');
    expect(row.operator_id).toBe('op-bh-test');
  });

  it('cross-market fixture: an SA-scoped list never returns a BH record', async () => {
    const saRows = await runWithMarketContext(saCtx, async () => Group.find({}).lean());
    expect(saRows.length).toBeGreaterThan(0);
    expect(saRows.every((r: any) => r.market_id === 'SA')).toBe(true);
  });

  it('the all-markets option still sees every market (global admin / jobs)', async () => {
    const all = await runWithMarketContext(saCtx, async () => Group.find({}).setOptions({ allMarkets: true }).lean());
    const markets = new Set(all.map((r: any) => r.market_id));
    expect(markets.has('SA')).toBe(true);
    expect(markets.has('BH')).toBe(true);
  });

  it('a scoped read with no context and no filter market is refused', async () => {
    await expect(Group.find({}).lean()).rejects.toThrow('market_scope_missing:family_groups');
  });
});
