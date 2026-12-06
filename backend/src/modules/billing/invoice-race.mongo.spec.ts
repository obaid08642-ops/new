import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { BillingService, EInvoiceSchema } from './billing.module';
import { INVOICE_KEY_INDEX, countInvoiceDuplicates } from './invoice-key';

/** The payment event and the patient's request issue the invoice of one booking at the same moment, against a real MongoDB: one invoice, every caller gets it. */
jest.setTimeout(120_000);
describe('issue() against a real MongoDB: parallel issuing for one booking', () => {
  let mongod: MongoMemoryServer; let conn: Connection; let dbDir: string;
  const einvoices = () => conn.collection('einvoices');
  beforeAll(async () => {
    // The data files must NOT sit on the OS temp volume: MongoDB refuses to build an index when the volume holding
    // the data files has less than 500 MiB free ("available disk space ... is less than required minimum of
    // 524288000"), and MongoMemoryServer's default data directory is that temp volume — on a small tmpfs /tmp the
    // unique invoice index then never builds, `ensureInvoiceUniqueIndex` degrades silently (by design, so a deploy
    // never breaks), and this suite's race runs with no judge: every parallel writer inserts its own invoice.
    // A per-run directory on the checkout volume (the disk the dependencies and the mongod binary already live on)
    // guarantees the index can build, on any machine.
    dbDir = mkdtempSync(join(__dirname, '..', '..', '..', '.mongo-invoice-race-'));
    mongod = await MongoMemoryServer.create({ instance: { dbPath: dbDir, launchTimeout: 120_000 } });
    conn = await mongoose.createConnection(mongod.getUri()).asPromise();
    conn.model('EInvoice', EInvoiceSchema);
    conn.model('LabBooking', new mongoose.Schema({}, { strict: false, collection: 'labbookings' }));
  });
  afterAll(async () => { await conn.close(); await mongod.stop(); rmSync(dbDir, { recursive: true, force: true }); });
  beforeEach(async () => {
    await einvoices().deleteMany({});
    await conn.collection('labbookings').deleteMany({});
    await conn.collection('transactions').deleteMany({});
    await conn.collection('counters').deleteMany({});
    try { await einvoices().dropIndex(INVOICE_KEY_INDEX); } catch { /* none yet */ }
    await conn.collection('labbookings').insertOne({ id: 'b1', patient_id: 'p1', total: 115 });
    await conn.collection('transactions').insertOne({ booking_kind: 'lab', booking_id: 'b1', status: 'paid', amount: 115 });
  });

  it('eight parallel issues of the same paid booking leave exactly one issued invoice, and every caller gets it', async () => {
    const svc = new BillingService(conn);
    const out: any[] = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? svc.issue(null, 'lab', 'b1') : svc.issue({ id: 'p1', role: 'patient' }, 'lab', 'b1'))));
    expect(await einvoices().countDocuments({ booking_kind: 'lab', booking_id: 'b1', type: 'invoice', status: 'ISSUED' })).toBe(1);
    expect(new Set(out.map((o) => o.invoice_no)).size).toBe(1);
    // gapless: the losers took no number, so the series moved exactly once
    const counters: any[] = await conn.collection('counters').find({}).toArray();
    expect(counters.reduce((sum, c) => sum + Number(c.seq || 0), 0)).toBe(1);
    expect(out[0].invoice_no).toMatch(/-000001$/);
    expect((await einvoices().indexes()).some((i: any) => i.name === INVOICE_KEY_INDEX && i.unique)).toBe(true);
  });

  it('a credit note of the booking is outside the index (several are allowed)', async () => {
    const svc = new BillingService(conn);
    await svc.issue(null, 'lab', 'b1');
    await einvoices().insertMany([
      { invoice_no: 'CN-2026-000001', type: 'credit_note', status: 'ISSUED', booking_kind: 'lab', booking_id: 'b1', total: -10 },
      { invoice_no: 'CN-2026-000002', type: 'credit_note', status: 'ISSUED', booking_kind: 'lab', booking_id: 'b1', total: -5 },
    ]);
    expect(await einvoices().countDocuments({ booking_id: 'b1' })).toBe(3);
  });

  it('with two issued invoices already on a booking the index is not built, and issuing still works for another booking', async () => {
    await einvoices().insertMany([
      { invoice_no: 'INV-2026-900001', type: 'invoice', status: 'ISSUED', booking_kind: 'lab', booking_id: 'dup', total: 1 },
      { invoice_no: 'INV-2026-900002', type: 'invoice', status: 'ISSUED', booking_kind: 'lab', booking_id: 'dup', total: 1 },
    ]);
    expect(await countInvoiceDuplicates(conn)).toEqual({ groups: 1, extra_rows: 1 });
    const svc = new BillingService(conn);
    const out: any = await svc.issue(null, 'lab', 'b1');
    expect(out.booking_id).toBe('b1');
    expect((await einvoices().indexes()).some((i: any) => i.name === INVOICE_KEY_INDEX)).toBe(false);
  });
});
