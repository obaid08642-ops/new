import { BillingService } from './billing.module';
import {
  bookingMarketFields,
  bookingMarketFieldsFor,
  runWithPaymentEventMarket,
} from '../markets/payment-event-market';
import { currentMarketContext, runWithMarketContext, MarketContext } from '../markets/market-context';
import { EG_CONFIG_V1, EG_MARKET } from '../markets/eg-market.seed';
import { SA_CONFIG_V1 } from '../markets/sa-market.seed';

/**
 * EG-10 negative controls (money): `payment.completed` carries the BOOKING's
 * market; billing decides tax/invoice under that market (EG-3/EG-7), never
 * Saudi VAT/ZATCA for an EG booking — including on a legacy event with no
 * stamp, where billing re-derives from the booking. SA and missing-market
 * paths stay exactly as today; a non-SA market whose context cannot be
 * loaded issues nothing (fail closed) instead of a Saudi document.
 */

describe('EG-10 bookingMarketFields (emitter stamp)', () => {
  it('EG booking => EG market + EGP currency', () => {
    expect(bookingMarketFields({ market_id: 'EG', currency: 'EGP' }, 'SAR')).toEqual({ market_id: 'EG', currency: 'EGP' });
  });
  it('currency falls back to the charged currency only when the booking carries none', () => {
    expect(bookingMarketFields({ market_id: 'EG' }, 'EGP')).toEqual({ market_id: 'EG', currency: 'EGP' });
    expect(bookingMarketFields({ market_id: 'EG' }, 'XXX')).toEqual({ market_id: 'EG' });
  });
  it('SA booking => SA stamp (consumers keep the legacy path)', () => {
    expect(bookingMarketFields({ market_id: 'SA', currency: 'SAR' })).toEqual({ market_id: 'SA', currency: 'SAR' });
  });
  it('missing/invalid booking market => no fields, legacy payload, never guessed EG', () => {
    for (const booking of [null, undefined, {}, { market_id: null }, { market_id: 'eg' }, { market_id: 'EGY' }, { market_id: 20 }]) {
      expect(bookingMarketFields(booking as never, 'EGP')).toEqual({});
    }
  });
  it('reconciler read: lab booking market from its collection; pharmacy falls back to pharmacy_orders; unknown kind/read failure = legacy', async () => {
    const conn: any = {
      collection: (n: string) => ({
        findOne: async () => {
          if (n === 'labbookings') return { market_id: 'EG', currency: 'EGP' };
          if (n === 'pharmacy_orders') return { market_id: 'EG' };
          if (n === 'orders') return null;
          throw new Error('boom');
        },
      }),
    };
    await expect(bookingMarketFieldsFor(conn, 'lab', 'b1', 'EGP')).resolves.toEqual({ market_id: 'EG', currency: 'EGP' });
    await expect(bookingMarketFieldsFor(conn, 'pharmacy', 'o1', 'EGP')).resolves.toEqual({ market_id: 'EG', currency: 'EGP' });
    await expect(bookingMarketFieldsFor(conn, 'nope', 'x1', 'EGP')).resolves.toEqual({});
    await expect(bookingMarketFieldsFor(conn, 'consultation', 'a1', 'EGP')).resolves.toEqual({});
  });
});

const egConn = (withConfig = true): any => ({
  collection: (n: string) => ({
    findOne: async () => (n === 'markets' ? { ...EG_MARKET } : null),
    find: () => ({
      toArray: async () =>
        n === 'market_configs' && withConfig
          ? [{ market_id: 'EG', version: 1, effective_from: new Date(0), status: 'active', config: EG_CONFIG_V1 }]
          : [],
    }),
  }),
});

describe('EG-10 runWithPaymentEventMarket (consumer context)', () => {
  it('absent/SA/invalid market runs untouched with no context (legacy byte-identical)', async () => {
    for (const m of [undefined, null, 'SA', 'eg', '']) {
      await runWithPaymentEventMarket(egConn(), m, async () => {
        expect(currentMarketContext()).toBeUndefined();
      });
    }
  });
  it('EG market reconstructs the EG context (draft market included: deciding an existing booking, not serving traffic)', async () => {
    await runWithPaymentEventMarket(egConn(), 'EG', async () => {
      const ctx = currentMarketContext();
      expect(ctx).toMatchObject({ market_id: 'EG', currency: 'EGP', source: 'event' });
      expect(ctx?.config.tax.scheme).toBe('eg-vat-unconfirmed');
    });
  });
  it('EG market with no readable config fails closed instead of falling back to Saudi', async () => {
    await expect(runWithPaymentEventMarket(egConn(false), 'EG', async () => 'issued')).rejects.toThrow(
      'payment_event_market_context_unavailable:EG',
    );
  });
});

// ── Billing integration (fake conn in the EG-7 spec's shape) ────────────────
function build(o: { booking?: any; withEgConfig?: boolean } = {}) {
  const store: any[] = [];
  const match = (q: any) => (d: any) =>
    Object.entries(q).every(([k, v]: [string, any]) =>
      v && typeof v === 'object' && '$ne' in v ? d[k] !== v.$ne
      : v && typeof v === 'object' && '$eq' in v ? d[k] === v.$eq
      : v && typeof v === 'object' && '$in' in v ? v.$in.includes(d[k]) : d[k] === v);
  const invoices = {
    findOne: jest.fn((q: any) => ({ lean: async () => store.find(match(q)) ?? null })),
    find: jest.fn((q: any) => ({ lean: async () => store.filter(match(q)) })),
    updateOne: jest.fn(async (q: any, u: any) => {
      const row = store.find((r: any) => r.id === q?.id && (q.invoice_no === undefined || r.invoice_no === q.invoice_no));
      if (row && u?.$set) Object.assign(row, u.$set);
      return { modifiedCount: row ? 1 : 0 };
    }),
    create: jest.fn(async (d: any) => { const row = { id: `i${store.length + 1}`, status: 'ISSUED', ...d }; store.push(row); return row; }),
  };
  const collections: Record<string, any> = {
    transactions: { find: jest.fn(() => ({ toArray: async () => [{ amount: 115 }] })), findOne: jest.fn(async () => null) },
    insuranceservicerequests: { find: jest.fn(() => ({ limit: () => ({ toArray: async () => [] }) })), findOne: jest.fn(async () => null) },
    finance_config: { findOne: jest.fn(async (q: any) => (q.key === 'commissions' ? { tax: { vat_percent: 15 } } : null)) },
    pharmacy_orders: { findOne: jest.fn(async () => null) },
    counters: { findOneAndUpdate: jest.fn(async () => ({ seq: 7 })) },
    markets: { findOne: jest.fn(async () => ({ ...EG_MARKET })) },
    market_configs: {
      find: jest.fn(() => ({
        toArray: async () =>
          o.withEgConfig === false
            ? []
            : [{ market_id: 'EG', version: 1, effective_from: new Date(0), status: 'active', config: EG_CONFIG_V1 }],
      })),
    },
  };
  const conn: any = {
    model: (n: string) => (n === 'EInvoice' ? invoices : { findOne: () => ({ lean: async () => o.booking ?? { patient_id: 'p1', delivery_fee: 15 } }) }),
    collection: (n: string) => collections[n],
  };
  return { svc: new BillingService(conn), store };
}
const EG_BOOKING = { patient_id: 'p1', delivery_fee: 15, market_id: 'EG', currency: 'EGP' };
const SA_BOOKING = { patient_id: 'p1', delivery_fee: 15, market_id: 'SA', currency: 'SAR' };
const env = { ...process.env };
beforeEach(() => { process.env.ZATCA_SELLER_NAME = 'Test Seller'; process.env.ZATCA_VAT_NUMBER = '300000000000003'; });
afterEach(() => { process.env = { ...env }; });

describe('EG-10 billing decides under the booking/event market', () => {
  it('EG booking + stamped event, no request context: receipt, no VAT/ZATCA/Saudi seller, EGP', async () => {
    const { svc, store } = build({ booking: EG_BOOKING });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1', market_id: 'EG', currency: 'EGP' });
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({
      document_kind: 'receipt', vat_rate: 0, vat_amount: 0, qr_base64: null,
      seller_name: null, vat_number: null, market_id: 'EG', currency: 'EGP', total: 115,
    });
    expect(store[0].invoice_no).toMatch(/^RCT-/);
  });

  it('EG booking + LEGACY event (no stamp): billing re-derives from the booking — still no Saudi document', async () => {
    const { svc, store } = build({ booking: EG_BOOKING });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1' });
    expect(store[0]).toMatchObject({ document_kind: 'receipt', vat_amount: 0, qr_base64: null, market_id: 'EG', currency: 'EGP' });
  });

  it('EG event stamp + unstamped booking: the event market decides (receipt, EG)', async () => {
    const { svc, store } = build({ booking: { patient_id: 'p1', delivery_fee: 15 } });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1', market_id: 'EG', currency: 'EGP' });
    expect(store[0]).toMatchObject({ document_kind: 'receipt', vat_amount: 0, qr_base64: null, market_id: 'EG', currency: 'EGP' });
  });

  it('SA booking + SA event: Saudi tax invoice unchanged, no market stamp', async () => {
    const { svc, store } = build({ booking: SA_BOOKING });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1', market_id: 'SA', currency: 'SAR' });
    expect(store[0].document_kind).toBe('tax_invoice');
    expect(store[0].vat_rate).toBeCloseTo(0.15);
    expect(store[0].qr_base64).toBeTruthy();
    expect(store[0].market_id).toBeUndefined();
    expect(store[0].invoice_no).toMatch(/^INV-/);
  });

  it('booking wins over a mismatched event stamp (EG event, SA booking => Saudi document)', async () => {
    const { svc, store } = build({ booking: SA_BOOKING });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1', market_id: 'EG', currency: 'EGP' });
    expect(store[0].document_kind).toBe('tax_invoice');
    expect(store[0].qr_base64).toBeTruthy();
    expect(store[0].market_id).toBeUndefined();
  });

  it('SA booking reached from an EG request context: legacy Saudi document (booking market wins)', async () => {
    const { svc, store } = build({ booking: SA_BOOKING });
    const egCtx: MarketContext = {
      market_id: 'EG', country: 'EG', operator_id: 'op', currency: 'EGP',
      timezone: EG_CONFIG_V1.timezone, config_version: 1, source: 'header', config: EG_CONFIG_V1,
    };
    await runWithMarketContext(egCtx, () => svc.issue({ id: 'p1', role: 'patient' }, 'lab', 'b1'));
    expect(store[0].document_kind).toBe('tax_invoice');
    expect(store[0].vat_rate).toBeCloseTo(0.15);
    expect(store[0].qr_base64).toBeTruthy();
    expect(store[0].market_id).toBeUndefined();
  });

  it('missing booking market + legacy event + no context: legacy Saudi path, never guessed EG', async () => {
    const { svc, store } = build({ booking: { patient_id: 'p1', delivery_fee: 15 } });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1' });
    expect(store[0].document_kind).toBe('tax_invoice');
    expect(store[0].vat_rate).toBeCloseTo(0.15);
    expect(store[0].market_id).toBeUndefined();
  });

  it('EG booking but EG config unreadable: nothing is issued (fail closed, no Saudi fallback)', async () => {
    const { svc, store } = build({ booking: EG_BOOKING, withEgConfig: false });
    await svc.issueOnPayment({ booking_kind: 'lab', booking_id: 'b1', market_id: 'EG', currency: 'EGP' });
    expect(store).toHaveLength(0);
    await expect(svc.issue(null, 'lab', 'b1')).rejects.toThrow('payment_event_market_context_unavailable:EG');
    expect(store).toHaveLength(0);
  });

  it('SA config constant untouched by the EG path (sanity: seed still Saudi VAT scheme)', () => {
    expect(SA_CONFIG_V1.currency.code).toBe('SAR');
  });
});
