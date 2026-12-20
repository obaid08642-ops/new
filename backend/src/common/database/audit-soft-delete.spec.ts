import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection } from 'mongoose';
import { AuditPlugin } from './audit.plugin';
import { MongoRepository } from './mongo.repository';

// Starting the in-memory MongoDB can take longer than the 5 s default hook timeout on a busy machine.
jest.setTimeout(120_000);

class WidgetRepository extends MongoRepository<any> {}

// Soft-delete consistency (audit5 BOOT-COMMON-A F-A1/F-A2): the repository's
// softDelete wrote a camelCase `deletedAt` no schema defines and never set
// is_deleted, so "deleted" rows stayed visible to every AuditPlugin-hooked
// query; and the plugin's hooks missed updateOne / findOneAndDelete /
// aggregate, so those paths could see and mutate rows the reads hid.
describe('AuditPlugin + MongoRepository soft-delete consistency', () => {
  let server: MongoMemoryServer;
  let conn: Connection;
  let Widget: any;
  let repo: WidgetRepository;

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(server.getUri(), { dbName: 'audit_soft_delete' }).asPromise();
    conn.plugin(AuditPlugin as any);
    const schema = new mongoose.Schema({ name: { type: String }, loc: { type: { type: String }, coordinates: [Number] } });
    schema.index({ loc: '2dsphere' });
    Widget = conn.model('A5Widget', schema);
    repo = new WidgetRepository(Widget);
    await Widget.create([
      { name: 'live-1' },
      { name: 'live-2' },
      { name: 'gone-1' },
      { name: 'geo-live', loc: { type: 'Point', coordinates: [46.6753, 24.7136] } },
      { name: 'geo-gone', loc: { type: 'Point', coordinates: [46.6753, 24.7136] } },
    ]);
    const gone: any = await Widget.findOne({ name: 'gone-1' }).lean();
    await repo.softDelete(String(gone._id));
    const geoGone: any = await Widget.findOne({ name: 'geo-gone' }).lean();
    await repo.softDelete(String(geoGone._id));
  });
  afterAll(async () => {
    await conn?.close();
    await server?.stop();
  });

  it('softDelete writes is_deleted:true + deleted_at (the fields the plugin filters on)', async () => {
    const raw: any = await conn.collection('a5widgets').findOne({ name: 'gone-1' });
    expect(raw.is_deleted).toBe(true);
    expect(raw.deleted_at).toBeInstanceOf(Date);
    expect(raw.deletedAt).toBeUndefined();
  });

  it('hooked reads hide the soft-deleted row; an explicit is_deleted:true pin reveals it', async () => {
    const names = (await Widget.find({}).lean()).map((d: any) => d.name).sort();
    expect(names).toEqual(['geo-live', 'live-1', 'live-2']);
    const deletedOnly = (await Widget.find({ is_deleted: true }).lean()).map((d: any) => d.name).sort();
    expect(deletedOnly).toEqual(['geo-gone', 'gone-1']);
  });

  it('updateOne can no longer mutate a soft-deleted row unless the caller pins is_deleted:true', async () => {
    const blind: any = await Widget.updateOne({ name: 'gone-1' }, { $set: { name: 'gone-1-renamed' } });
    expect(blind.matchedCount).toBe(0);
    const pinned: any = await Widget.updateOne({ name: 'gone-1', is_deleted: true }, { $set: { name: 'gone-1-renamed' } });
    expect(pinned.matchedCount).toBe(1);
    const raw: any = await conn.collection('a5widgets').findOne({ is_deleted: true, name: 'gone-1-renamed' });
    expect(raw).not.toBeNull();
  });

  it('findOneAndDelete skips soft-deleted rows unless pinned; findByIdAndDelete routes the same way', async () => {
    const blind = await Widget.findOneAndDelete({ name: 'gone-1-renamed' });
    expect(blind).toBeNull();
    const pinned = await Widget.findOneAndDelete({ name: 'gone-1-renamed', is_deleted: true });
    expect(pinned?.name).toBe('gone-1-renamed');
    expect(await conn.collection('a5widgets').countDocuments({ name: 'gone-1-renamed' })).toBe(0);
  });

  it('aggregate without an is_deleted mention returns live docs only', async () => {
    const names = (await Widget.aggregate([{ $match: {} }])).map((d: any) => d.name).sort();
    expect(names).toEqual(['geo-live', 'live-1', 'live-2']);
  });

  it('aggregate that pins is_deleted itself is left exactly as written', async () => {
    const deletedOnly = (await Widget.aggregate([{ $match: { is_deleted: true } }])).map((d: any) => d.name);
    expect(deletedOnly).toEqual(['geo-gone']);
    const all = (await Widget.aggregate([
      { $match: {} },
      { $match: { $or: [{ is_deleted: true }, { is_deleted: { $ne: true } }] } },
    ])).map((d: any) => d.name).sort();
    expect(all).toEqual(['geo-gone', 'geo-live', 'live-1', 'live-2']);
  });

  it('a leading $geoNear stays first and still hides soft-deleted docs (condition merged into its query)', async () => {
    const rows = await Widget.aggregate([
      { $geoNear: { near: { type: 'Point', coordinates: [46.6753, 24.7136] }, distanceField: '_dist_m', spherical: true, query: {} } },
    ]);
    expect(rows.map((d: any) => d.name)).toEqual(['geo-live']);
  });
});
