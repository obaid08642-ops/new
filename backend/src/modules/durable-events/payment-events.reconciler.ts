import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { COLLECTION, DurableEventsService } from './durable-events.service';
import { bookingMarketFieldsFor } from '../markets/payment-event-market';

export const paymentCompletedKey = (transactionId: string) => `payment.completed:${transactionId}`;
const META = 'durable_meta';
const GRACE_MS = 2 * 60_000;

/**
 * The one window the outbox cannot close by itself: `transaction.save()` (status paid) and `enqueue()` are two writes. If the process dies between
 * them, nobody announces the payment (booking stays unconfirmed). This finds paid transactions with no `payment.completed:<id>` row after a grace period
 * and enqueues the same event. It only looks at payments made after it first ran, so deploying it never re-announces history.
 */
@Injectable()
export class PaymentEventsReconciler {
  private readonly logger = new Logger('PaymentEventsReconciler');
  constructor(@InjectConnection() private readonly connection: Connection, private readonly durable: DurableEventsService) {}

  async reconcile(now = new Date()): Promise<number> {
    const meta = this.connection.collection(META);
    const since: Date = ((await meta.findOneAndUpdate({ _id: 'payment_reconcile_since' as any }, { $setOnInsert: { at: now } }, { upsert: true, returnDocument: 'after' })) as any)?.at ?? now;
    // F-EH-16: keyset-page past the first 200 paid rows; a bare limit(200)
    // re-scanned the same head forever and never reconciled row 201+.
    let n = 0;
    let cursor: { paid_at: Date; id: string } | null = null;
    for (;;) {
    const pageFilter: any = { status: { $in: ['paid', 'partially_refunded', 'refunded'] }, paid_at: { $gte: since, $lte: new Date(now.getTime() - GRACE_MS) } };
    if (cursor) pageFilter.$or = [{ paid_at: { $gt: cursor.paid_at } }, { paid_at: cursor.paid_at, id: { $gt: cursor.id } }];
    const txns = await this.connection.collection('transactions')
      .find(pageFilter, { projection: { id: 1, booking_kind: 1, booking_id: 1, patient_id: 1, amount: 1, currency: 1, paid_at: 1 } })
      .sort({ paid_at: 1, id: 1 }).limit(200).toArray();
    if (!txns.length) break;
    cursor = { paid_at: (txns[txns.length - 1] as any).paid_at, id: (txns[txns.length - 1] as any).id };
    const have = new Set((await this.connection.collection(COLLECTION).find({ key: { $in: txns.map((t: any) => paymentCompletedKey(t.id)) } }, { projection: { key: 1 } }).toArray()).map((r: any) => r.key));
    for (const t of txns as any[]) {
      const key = paymentCompletedKey(t.id);
      if (have.has(key)) continue;
      // EG-10: same booking-derived market stamp as the live emitters (this path has no request at all).
      const market = await bookingMarketFieldsFor(this.connection as never, t.booking_kind, t.booking_id, t.currency);
      const { duplicate } = await this.durable.enqueue('payment.completed', { kind: t.booking_kind, id: t.booking_id, booking_kind: t.booking_kind, booking_id: t.booking_id, patient_id: t.patient_id, amount: t.amount, transaction_id: t.id, ...market }, { key });
      if (!duplicate) { n++; this.logger.warn(`reconciled_unannounced_payment txn=${t.id}`); }
    }
    if (txns.length < 200) break;
    }
    return n;
  }
}
