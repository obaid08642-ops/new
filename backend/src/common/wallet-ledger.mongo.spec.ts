/** R11 P1: the wallet ledger writes integer halalas next to the doubles on a real MongoDB (upsert, repeat, debit). */
import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { postWalletEntry, WalletInsufficientError } from './wallet-ledger';

jest.setTimeout(120_000);

describe('postWalletEntry halala shadows (real MongoDB)', () => {
  let mongo: MongoMemoryServer; let conn: Connection;
  beforeAll(async () => { mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } }); conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'wl' }).asPromise(); });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('credit, repeat and debit keep amount_halalas and balance_halalas equal to the doubles', async () => {
    const base = { ownerId: 'p1', ownerType: 'patient', description: 'x' };
    await postWalletEntry(conn as never, { ...base, amount: 40.1, type: 'credit', referenceType: 'refund', referenceId: 'r1' }, { createWalletIfMissing: true });
    let w: any = await conn.collection('wallets').findOne({ ownerId: 'p1' });
    expect([w.balance, w.balance_halalas]).toEqual([40.1, 4010]);
    const repeat = await postWalletEntry(conn as never, { ...base, amount: 40.1, type: 'credit', referenceType: 'refund', referenceId: 'r1' });
    expect(repeat.credited).toBe(false);
    await postWalletEntry(conn as never, { ...base, amount: 15.05, type: 'debit', referenceType: 'booking', referenceId: 'b1' });
    w = await conn.collection('wallets').findOne({ ownerId: 'p1' });
    expect([w.balance, w.balance_halalas]).toEqual([25.05, 2505]);
    const rows: any[] = await conn.collection('wallet_transactions').find({ walletId: w.id }).sort({ createdAt: 1 }).toArray();
    expect(rows.map((r) => [r.amount, r.amount_halalas])).toEqual([[40.1, 4010], [15.05, 1505]]);
  });

  it('F-B5: two concurrent debits of 80 against a balance of 100 — exactly one lands, the other is refused, no negative rows', async () => {
    const base = { ownerId: 'race-1', ownerType: 'patient', description: 'x' };
    await postWalletEntry(conn as never, { ...base, amount: 100, type: 'credit', referenceType: 'topup', referenceId: 'seed' }, { createWalletIfMissing: true });
    const debit = (ref: string) => postWalletEntry(conn as never, { ...base, amount: 80, type: 'debit', referenceType: 'booking', referenceId: ref });
    const results = await Promise.allSettled([debit('race-a'), debit('race-b')]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(WalletInsufficientError);
    const w: any = await conn.collection('wallets').findOne({ ownerId: 'race-1' });
    expect(w.balance).toBe(20);
    const rows: any[] = await conn.collection('wallet_transactions').find({ walletId: w.id }).toArray();
    expect(rows.filter((r) => r.type === 'debit')).toHaveLength(1);
    expect(rows.every((r) => r.amount > 0)).toBe(true);
  });
});
