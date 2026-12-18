/** Mongoose 9: update pipelines throw unless updatePipeline:true is set.
 * The refund cap reservation is a pipeline update; this runs it against a
 * real Mongoose model (the SEC-4 fake-model spec cannot catch this class). */
import mongoose, { Connection, Model } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { PaymentsService } from './payments.module';
import { TransactionSchema } from '../../schemas/transaction.schema';

jest.setTimeout(120_000);

describe('refund pipeline update under real Mongoose', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let Txn: Model<any>;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'rp' }).asPromise();
    Txn = conn.model('Transaction', TransactionSchema);
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('refundTransactionAsSystem reserves and completes a full refund', async () => {
    const t: any = await Txn.create({ booking_kind: 'lab', booking_id: 'b1', patient_id: 'p1', amount: 100, status: 'paid', gateway_charge_id: 'pay_1' });
    const svc = Object.create(PaymentsService.prototype) as any;
    Object.assign(svc, {
      txns: Txn,
      adapterForTxn: () => ({ refund: jest.fn(async () => ({ refunded: true, raw: { id: 'rf_1' } })) }),
      events: { emit: jest.fn() }, realtime: { emitToUser: jest.fn() },
      modelFor: jest.fn(() => ({ updateOne: jest.fn(async () => ({})) })),
      durable: undefined,
    });
    const { txn } = await svc.refundTransactionAsSystem(t.id, 100, 'test');
    expect(txn.status).toBe('refunded');
    expect(txn.refunded_amount).toBe(100);
    const row: any = await conn.collection('transactions').findOne({ id: t.id } as any);
    expect(row.status).toBe('refunded');
  });
});
