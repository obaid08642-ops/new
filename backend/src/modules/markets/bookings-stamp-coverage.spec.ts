import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { LabBookingSchema } from '../../schemas/lab.schema';
import { RadiologyBookingSchema } from '../../schemas/radiology.schema';
import { HomeCareBookingSchema } from '../../schemas/home-care.schema';
import { RadiologyBookingSchema as CenterBookingSchema } from '../radiology/schemas/radiology-booking.schema';
import { marketScopePlugin } from './market-scope';
import { runWithMarketContext } from './market-context';
import { applyBookingsMarketScope, resolveBookingsMarketScope } from './bookings-market-scope';

jest.setTimeout(120_000);

const SA: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'default', config: {} };

/**
 * M-03b writer-coverage pin (fix, 2026-12-05 — reviewer journeys j_lab / j_web_nursing_visits):
 * the M-03b scoped booking lists only return rows whose `market_id` matches the request market,
 * so every booking writer must be born stamped by the M-01 runtime plugin. The plugin resolves a
 * schema's collection from its explicit `collection:` option; the four booking schemas were
 * name-derived, so the plugin silently skipped them and EVERY booking was born unstamped — the
 * scoped lists then returned [] for real bookings (lab inbox empty, nursing visits empty).
 * This spec mirrors app.module.ts (plugin registered on the connection with { stampOnly: true }
 * before the models compile) and pins, per booking family: the plugin sees the schema, a create
 * inside a request is born stamped, the same-market scoped read returns it, a foreign-market row
 * stays hidden, and a context-less read is unchanged.
 */
describe('M-03b booking writer coverage (plugin stamps every booking family)', () => {
  let mongo: MongoMemoryServer;
  let conn: mongoose.Connection;
  const models: Record<string, mongoose.Model<any>> = {};

  const FAMILIES: Array<{ name: string; schema: any; collection: string; doc: () => Record<string, any> }> = [
    {
      name: 'LabBooking', schema: LabBookingSchema, collection: 'labbookings',
      doc: () => ({ patient_id: 'pat-1', provider_account_id: 'lab-1', total: 100, scheduled_at: new Date(), items: [] }),
    },
    {
      name: 'RadiologyBooking', schema: RadiologyBookingSchema, collection: 'radiologybookings',
      doc: () => ({ patient_id: 'pat-1', provider_account_id: 'rad-1', total: 100, scheduled_at: new Date(), items: [] }),
    },
    {
      name: 'HomeCareBooking', schema: HomeCareBookingSchema, collection: 'homecarebookings',
      doc: () => ({ patient_id: 'pat-1', provider_account_id: 'nurse-1', service_name_ar: 'زيارة تمريض', service_name_en: 'Nursing visit', scheduled_at: new Date(), items: [], total: 100, duration: 60 }),
    },
    {
      name: 'RadiologyCenterBooking', schema: CenterBookingSchema, collection: 'radiologycenterbookings',
      doc: () => ({ patient_id: new mongoose.Types.ObjectId(), scan_type_code: 'RAD-MRI-BRAIN', scan_name_ar: 'رنين', scan_name_en: 'MRI', delivery_mode: 'IN_CENTER' }),
    },
  ];

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'm03b' }).asPromise();
    conn.plugin(marketScopePlugin as any, { stampOnly: true });
    for (const f of FAMILIES) models[f.name] = conn.model(f.name, f.schema);
  });

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  });

  for (const f of FAMILIES) {
    describe(f.name, () => {
      it('the plugin resolves the schema (market_id path declared)', () => {
        expect(f.schema.path('market_id')).toBeDefined();
        expect(f.schema.path('operator_id')).toBeDefined();
      });

      it('a booking created inside an SA request is born stamped SA and the scoped read returns it', async () => {
        const Model = models[f.name];
        await runWithMarketContext(SA, () => Model.create(f.doc()));
        const raw = await conn.db!.collection(f.collection).findOne({});
        expect(raw?.market_id).toBe('SA');
        const rows = await runWithMarketContext(SA, () => {
          const filter: any = {};
          applyBookingsMarketScope(filter, resolveBookingsMarketScope());
          return Model.find(filter).lean();
        });
        expect(rows.length).toBe(1);
      });

      it('a BH-stamped row stays hidden from the SA scoped read; a context-less read is unchanged', async () => {
        const Model = models[f.name];
        await conn.db!.collection(f.collection).insertOne({ ...f.doc(), id: 'foreign-1', market_id: 'BH' });
        const scoped = await runWithMarketContext(SA, () => {
          const filter: any = {};
          applyBookingsMarketScope(filter, resolveBookingsMarketScope());
          return Model.find(filter).lean();
        });
        expect(scoped.length).toBe(1);
        expect((scoped[0] as any).market_id).toBe('SA');
        const all = await Model.find({}).lean();
        expect(all.length).toBe(2);
      });
    });
  }
});
