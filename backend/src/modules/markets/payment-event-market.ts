import { isKnownCurrency } from '../../common/currency';
import { MarketContext, runWithMarketContext } from './market-context';

/**
 * EG-10 (money-adjacent): market context for `payment.completed`.
 *
 * The event is emitted from paths that have no trustworthy request market
 * (gateway webhook, capture, the durable-events reconciler, worker redelivery),
 * so the market must come from the BOOKING row itself — stamped at booking
 * creation by the market-scope plugin — never from the request, the client
 * header, the IP, or the transaction's own stamp (that one records the market
 * that created the payment intent, which is request-derived).
 *
 * Rules:
 *  - booking carries a valid `market_id`  -> the payload carries
 *    `market_id` (+ `currency` when a known currency is on the booking or,
 *    failing that, the currency actually charged on the transaction);
 *  - booking has no/invalid market        -> NO fields are added: the payload
 *    is byte-identical to the legacy event and every consumer keeps today's
 *    behaviour. A market is never guessed (in particular never guessed EG);
 *  - SA                                    -> consumers run the legacy path
 *    untouched (see runWithPaymentEventMarket), so Saudi documents stay
 *    byte-identical;
 *  - non-SA                                -> the consumer that makes tax /
 *    invoice decisions (billing) reconstructs that market's context from the
 *    stored market + config rows and decides under EG-3/EG-7 market-tax.
 *    If that context cannot be loaded it FAILS CLOSED (throws) rather than
 *    falling back to the Saudi legacy path and issuing a Saudi VAT document
 *    for a non-Saudi booking.
 */

export interface PaymentEventMarketFields {
  market_id?: string;
  currency?: string;
}

/** A market id is exactly the two-letter code the markets table uses (`SA`, `EG`, …). Anything else is not a market. */
export function validMarketId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Z]{2}$/.test(value) ? value : null;
}

/**
 * The market fields a `payment.completed` payload must carry for this booking.
 * `{}` (legacy payload, unchanged) when the booking has no valid market stamp.
 */
export function bookingMarketFields(
  booking: { market_id?: unknown; currency?: unknown } | null | undefined,
  chargedCurrency?: unknown,
): PaymentEventMarketFields {
  const marketId = validMarketId(booking?.market_id);
  if (!marketId) return {};
  const currency = isKnownCurrency(booking?.currency)
    ? booking.currency
    : isKnownCurrency(chargedCurrency)
      ? chargedCurrency
      : undefined;
  return currency ? { market_id: marketId, currency } : { market_id: marketId };
}

/** Booking kind (as transactions store it) -> the collection its rows live in. */
const BOOKING_COLLECTIONS: Readonly<Record<string, string>> = {
  consultation: 'appointments',
  lab: 'labbookings',
  radiology: 'radiologybookings',
  nursing: 'homecarebookings',
  pharmacy: 'orders',
  diagnostics: 'diagnostic_orders',
  insurance: 'insuranceservicerequests',
};

interface RawCollection {
  findOne(filter: Record<string, unknown>, opts?: Record<string, unknown>): Promise<any>;
  find(filter: Record<string, unknown>): { toArray(): Promise<any[]> };
}
export interface RawConnection {
  collection(name: string): RawCollection;
}

/**
 * Market fields for a booking read straight from its collection (the
 * reconciler has no Mongoose models). Governed pharmacy orders live in
 * `pharmacy_orders`, so that store is the fallback for `pharmacy`, mirroring
 * billing's findBooking. Any read failure = `{}` (legacy payload); billing
 * re-derives from the booking before issuing, so a missed stamp here can
 * never turn into a Saudi document for a non-SA booking.
 */
export async function bookingMarketFieldsFor(
  conn: RawConnection,
  bookingKind: unknown,
  bookingId: unknown,
  chargedCurrency?: unknown,
): Promise<PaymentEventMarketFields> {
  const collection = BOOKING_COLLECTIONS[String(bookingKind || '')];
  const id = typeof bookingId === 'string' && bookingId ? bookingId : null;
  if (!collection || !id) return {};
  try {
    const projection = { projection: { market_id: 1, currency: 1, _id: 0 } };
    let booking = await conn.collection(collection).findOne({ id: { $eq: id } }, projection);
    if (!booking && collection === 'orders') {
      booking = await conn.collection('pharmacy_orders').findOne({ id: { $eq: id } }, projection);
    }
    return bookingMarketFields(booking, chargedCurrency);
  } catch {
    return {};
  }
}

/**
 * Rebuild a MarketContext for a non-SA market from the stored rows (the same
 * rows MarketsService reads: `markets` + active `market_configs`, highest
 * effective version). Returns null when the market or its config cannot be
 * read — the caller must then fail closed, never guess a tax scheme.
 * Draft markets are NOT refused here: this context is for deciding the tax
 * treatment of a booking that already exists in that market, not for serving
 * new traffic (the middleware keeps refusing draft markets to requests).
 */
export async function loadEventMarketContext(conn: RawConnection, marketId: string): Promise<MarketContext | null> {
  try {
    const market = await conn.collection('markets').findOne({ id: { $eq: marketId } });
    if (!market || market.id !== marketId) return null;
    const rows = await conn.collection('market_configs').find({ market_id: marketId, status: 'active' }).toArray();
    const now = Date.now();
    const live = (Array.isArray(rows) ? rows : []).filter(
      (r: any) => r && r.config && new Date(r.effective_from).getTime() <= now,
    );
    if (!live.length) return null;
    const picked = live.reduce((a: any, b: any) => (Number(b.version) > Number(a.version) ? b : a));
    const config = picked.config;
    if (!isKnownCurrency(config?.currency?.code) || typeof config?.timezone !== 'string' || !config.timezone) return null;
    return {
      market_id: market.id,
      country: typeof market.country === 'string' && market.country ? market.country : market.id,
      operator_id: typeof market.operator_id === 'string' ? market.operator_id : '',
      currency: config.currency.code,
      timezone: config.timezone,
      config_version: Number(picked.version) || 1,
      source: 'event',
      config,
    };
  } catch {
    return null;
  }
}

/**
 * Run a tax/invoice decision under the market a payment event (or its
 * booking) carries:
 *  - absent/invalid/`SA` market -> `fn()` untouched: exactly today's legacy
 *    path, Saudi behaviour byte-identical;
 *  - non-SA market -> `fn()` inside that market's reconstructed context;
 *  - non-SA market whose context cannot be loaded -> throws
 *    `payment_event_market_context_unavailable:<id>` (fail closed: no
 *    document is issued under the wrong market's tax rules).
 */
export async function runWithPaymentEventMarket<T>(
  conn: RawConnection,
  marketIdRaw: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  const marketId = validMarketId(marketIdRaw);
  if (!marketId || marketId === 'SA') return fn();
  const ctx = await loadEventMarketContext(conn, marketId);
  if (!ctx) throw new Error(`payment_event_market_context_unavailable:${marketId}`);
  return runWithMarketContext(ctx, fn);
}
