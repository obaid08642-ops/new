import { BillingService } from './billing.module';
import { readVatRate } from '../business-rules/business-rules.module';
import { buildQuote, readQuoteVatRate } from '../../common/quote';
import { runWithMarketContext, MarketContext } from '../markets/market-context';
import { EG_CONFIG_V1 } from '../markets/eg-market.seed';
import { SA_CONFIG_V1 } from '../markets/sa-market.seed';

/**
 * EG-7 negative controls (money): a non-SA market must never carry Saudi VAT —
 * not on the quote, not on the invoice/receipt, not via business-rules — while
 * the Saudi path stays exactly as it was. Egypt's scheme is unconfirmed
 * (`eg-vat-unconfirmed`), so Egypt gets NO VAT line until counsel confirms it.
 */
const ctx = (market_id: string, config: MarketContext['config'], currency: string): MarketContext => ({
  market_id, country: market_id, operator_id: 'op', currency, timezone: config.timezone,
  config_version: 1, source: 'default', config,
});
const EG = ctx('EG', EG_CONFIG_V1, 'EGP');
const EG_CONFIRMED = ctx('EG', { ...EG_CONFIG_V1, tax: { scheme: 'eg-vat', vat_percent: 14, inclusive: false } }, 'EGP');
const SA = ctx('SA', SA_CONFIG_V1, 'SAR');

function build(o: { booking?: any; txns?: any[]; cfg?: Record<string, any> } = {}) {
  const store: any[] = [];
  const match = (q: any) => (d: any) => Object.entries(q).every(([k, v]: [string, any]) =>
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
    transactions: { find: jest.fn(() => ({ toArray: async () => o.txns ?? [{ amount: 115 }] })), findOne: jest.fn(async () => null) },
    insuranceservicerequests: { find: jest.fn(() => ({ limit: () => ({ toArray: async () => [] }) })), findOne: jest.fn(async () => null) },
    // Saudi finance config present with 15% — the leak these controls exist to catch
    finance_config: { findOne: jest.fn(async (q: any) => o.cfg?.[q.key] ?? (q.key === 'commissions' ? { tax: { vat_percent: 15 } } : null)) },
    pharmacy_orders: { findOne: jest.fn(async () => null) },
    counters: { findOneAndUpdate: jest.fn(async () => ({ seq: 7 })) },
  };
  const conn: any = {
    model: (n: string) => (n === 'EInvoice' ? invoices : { findOne: () => ({ lean: async () => o.booking ?? { patient_id: 'p1', delivery_fee: 15 } }) }),
    collection: (n: string) => collections[n],
  };
  return { svc: new BillingService(conn), store, conn };
}
const patient = { id: 'p1', role: 'patient' };
const env = { ...process.env };
beforeEach(() => { process.env.ZATCA_SELLER_NAME = 'Test Seller'; process.env.ZATCA_VAT_NUMBER = '300000000000003'; });
afterEach(() => { process.env = { ...env }; });

describe('EG-7 billing/business-rules tax consumption', () => {
  it('EG unconfirmed: receipt, no VAT line, no ZATCA QR, no Saudi seller — despite a configured Saudi seller and 15% config', async () => {
    const { svc } = build();
    const inv: any = await runWithMarketContext(EG, () => svc.issue(patient, 'lab', 'b1'));
    expect(inv).toMatchObject({
      document_kind: 'receipt', vat_rate: 0, vat_amount: 0, qr_base64: null,
      seller_name: null, vat_number: null, market_id: 'EG', total: 115, subtotal: 115,
    });
    expect(inv.invoice_no).toMatch(/^RCT-/);
    const presented: any = await runWithMarketContext(EG, () => svc.present(inv));
    expect(presented).toMatchObject({ vat_rate: null, vat_amount: null, subtotal: 115, qr: null, title: { en: 'Payment receipt' } });
  });

  it('SA unchanged: tax invoice at 15% with ZATCA QR and no market stamp', async () => {
    const { svc } = build();
    const inv: any = await runWithMarketContext(SA, () => svc.issue(patient, 'lab', 'b1'));
    expect(inv.document_kind).toBe('tax_invoice');
    expect(inv.vat_rate).toBeCloseTo(0.15);
    expect(inv.vat_amount).toBeGreaterThan(0);
    expect(inv.qr_base64).toBeTruthy();
    expect(inv.market_id).toBeUndefined();
    expect(inv.invoice_no).toMatch(/^INV-/);
  });

  it('no market context: legacy Saudi behaviour, unchanged', async () => {
    const { svc } = build();
    const inv: any = await svc.issue(patient, 'lab', 'b1');
    expect(inv).toMatchObject({ document_kind: 'tax_invoice' });
    expect(inv.vat_rate).toBeCloseTo(0.15);
    expect(inv.qr_base64).toBeTruthy();
  });

  it('EG confirmed scheme: tax invoice at Egypt\'s own rate, still no ZATCA QR / Saudi VAT number', async () => {
    const { svc } = build();
    const inv: any = await runWithMarketContext(EG_CONFIRMED, () => svc.issue(patient, 'lab', 'b1'));
    expect(inv.document_kind).toBe('tax_invoice');
    expect(inv.vat_rate).toBeCloseTo(0.14);
    expect(inv.vat_amount).toBeCloseTo(1.84); // VAT inside the 15 delivery fee at 14%
    expect(inv.qr_base64).toBeNull();
    expect(inv.vat_number).toBeNull();
    expect(inv.market_id).toBe('EG');
  });

  it('EG refund reverses as a refund receipt with no VAT and keeps the market stamp', async () => {
    const { svc } = build();
    await runWithMarketContext(EG, () => svc.issue(patient, 'lab', 'b1'));
    const note: any = await runWithMarketContext(EG, () =>
      svc.issueCreditNote({ booking_kind: 'lab', booking_id: 'b1', amount: 115, refund_ref: 'r1' }));
    expect(note).toMatchObject({ document_kind: 'receipt', vat_rate: 0, vat_amount: 0, qr_base64: null, market_id: 'EG', total: -115 });
    expect(note.invoice_no).toMatch(/^RRC-/);
  });

  it('business-rules readVatRate: EG unconfirmed = 0, EG confirmed = own rate, SA = finance_config 15%', async () => {
    const db = { collection: () => ({ findOne: async () => ({ tax: { vat_percent: 15 } }) }) };
    await runWithMarketContext(EG, async () => expect(await readVatRate(db)).toBe(0));
    await runWithMarketContext(EG_CONFIRMED, async () => expect(await readVatRate(db)).toBeCloseTo(0.14));
    await runWithMarketContext(SA, async () => expect(await readVatRate(db)).toBeCloseTo(0.15));
    expect(await readVatRate(db)).toBeCloseTo(0.15);
  });

  it('EG quote carries no Saudi VAT and is priced in EGP', async () => {
    const { conn } = build();
    await runWithMarketContext(EG, async () => {
      expect(await readQuoteVatRate(conn)).toBeNull();
      const quote = buildQuote({ kind: 'lab', lines: [{ key: 'delivery_fee', amount: 15 }, { key: 'service', amount: 100 }], vat_rate: null, allowed_methods: ['cash'] });
      expect(quote).toMatchObject({ currency: 'EGP', vat_rate: null, vat: null, subtotal: 115, total: 115, tax_registered: false });
    });
  });
});
