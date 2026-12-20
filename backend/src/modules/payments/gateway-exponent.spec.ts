import { MoyasarAdapter, PaymentsService, StripeAdapter, TapAdapter } from './payments.module';

// Egypt programme 2.3: gateway amounts are converted by the currency's ISO 4217
// exponent (common/currency.ts via common/money-minor.ts), never a hardcoded
// x100/toHalalas. SAR/EGP (exponent 2) keep the exact amounts they always sent;
// a 0-exponent currency (JPY) sends whole units and a 3-exponent currency
// (KWD) sends thousandths. Stripe/Moyasar take minor units; Tap takes major
// units rounded to the exponent. An unknown currency is refused, never
// guessed as exponent 2.
describe('gateway amounts by currency exponent (Egypt 2.3)', () => {
  const env = { ...process.env };
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    process.env.TAP_API_KEY = 'sk_test_x';
    process.env.MOYASAR_API_KEY = 'sk_test_x';
    process.env.PAYMENT_RESULT_URL = 'https://result.test/payments/result';
    fetchSpy = jest.spyOn(global, 'fetch' as any).mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 'inv_1', url: 'https://pay.test/x', source: {}, transaction: { url: 'https://pay.test/x' } }), text: async () => '{}' } as any);
  });
  afterEach(() => { fetchSpy.mockRestore(); process.env = { ...env }; });
  const jsonBody = () => JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
  const formBody = () => new URLSearchParams((fetchSpy.mock.calls[0][1] as any).body.toString());

  it('Stripe createIntent: SAR/EGP unchanged, JPY whole units, KWD thousandths', async () => {
    await new StripeAdapter().createIntent({ amount: 150, currency: 'SAR', description: 'x', metadata: {} });
    expect(formBody().get('amount')).toBe('15000');
    expect(formBody().get('currency')).toBe('sar');
    fetchSpy.mockClear();
    await new StripeAdapter().createIntent({ amount: 150, currency: 'EGP', description: 'x', metadata: {} });
    expect(formBody().get('amount')).toBe('15000');
    fetchSpy.mockClear();
    await new StripeAdapter().createIntent({ amount: 150, currency: 'JPY', description: 'x', metadata: {} });
    expect(formBody().get('amount')).toBe('150');            // x100 would send 15000
    fetchSpy.mockClear();
    await new StripeAdapter().createIntent({ amount: 1.234, currency: 'KWD', description: 'x', metadata: {} });
    expect(formBody().get('amount')).toBe('1234');           // x100 would send 123
  });

  it('Stripe SAR amounts equal the legacy x100 formula for every clean 2-decimal amount', async () => {
    for (const amount of [0.01, 0.1, 1, 8.32, 12.34, 99.99, 150, 1234.56]) {
      fetchSpy.mockClear();
      await new StripeAdapter().createIntent({ amount, currency: 'SAR', description: 'x', metadata: {} });
      expect(formBody().get('amount')).toBe(String(Math.round(amount * 100)));
    }
  });

  it('Stripe refund converts by the refund currency, defaulting to SAR', async () => {
    await new StripeAdapter().refund('ch_1', 1.234, 'KWD');
    expect(formBody().get('amount')).toBe('1234');
    fetchSpy.mockClear();
    await new StripeAdapter().refund('ch_1', 150, 'JPY');
    expect(formBody().get('amount')).toBe('150');
    fetchSpy.mockClear();
    await new StripeAdapter().refund('ch_1', 12.34);
    expect(formBody().get('amount')).toBe('1234');
  });

  it('Moyasar createIntent and refund: EGP unchanged, JPY/KWD by exponent', async () => {
    await new MoyasarAdapter().createIntent({ amount: 150, currency: 'EGP', description: 'x', metadata: {}, return_ref: 't1' });
    expect(jsonBody().amount).toBe(15000);
    fetchSpy.mockClear();
    await new MoyasarAdapter().createIntent({ amount: 1.234, currency: 'KWD', description: 'x', metadata: {}, return_ref: 't2' });
    expect(jsonBody().amount).toBe(1234);
    fetchSpy.mockClear();
    await new MoyasarAdapter().refund('pay_1', 150, 'JPY');
    expect(jsonBody().amount).toBe(150);
    fetchSpy.mockClear();
    await new MoyasarAdapter().refund('pay_1', 12.34);
    expect(jsonBody().amount).toBe(1234);                    // default SAR, as before
  });

  it('Tap sends major units rounded to the exponent (SAR unchanged)', async () => {
    await new TapAdapter().createIntent({ amount: 150.25, currency: 'SAR', description: 'x', metadata: {} });
    expect(jsonBody().amount).toBe(150.25);
    fetchSpy.mockClear();
    await new TapAdapter().createIntent({ amount: 1.2345, currency: 'KWD', description: 'x', metadata: {} });
    expect(jsonBody().amount).toBe(1.235);                   // 3 decimals kept, half away from zero
    fetchSpy.mockClear();
    await new TapAdapter().createIntent({ amount: 150.5, currency: 'JPY', description: 'x', metadata: {} });
    expect(jsonBody().amount).toBe(151);                     // 0 decimals: whole yen only
    fetchSpy.mockClear();
    await new TapAdapter().refund('ch_1', 1.234, 'KWD');
    expect(jsonBody().amount).toBe(1.234);
  });

  it('an unknown currency is refused before any gateway call, never guessed as x100', async () => {
    await expect(new StripeAdapter().createIntent({ amount: 10, currency: 'XXX', description: 'x', metadata: {} })).rejects.toThrow(/unknown_currency/);
    await expect(new MoyasarAdapter().createIntent({ amount: 10, currency: 'XXX', description: 'x', metadata: {}, return_ref: 't' })).rejects.toThrow(/unknown_currency/);
    await expect(new TapAdapter().createIntent({ amount: 10, currency: 'XXX', description: 'x', metadata: {} })).rejects.toThrow(/unknown_currency/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('gatewayAmountMatches by exponent', () => {
    const svc: any = Object.create(PaymentsService.prototype);
    const match = (adapter: string, t: any, raw: any): boolean => { svc.adapter = { name: adapter }; return svc.gatewayAmountMatches(t, raw); };

    it('KWD: minor-unit gateways must report thousandths, Tap major units convert exactly', () => {
      expect(match('moyasar', { amount: 1.234, currency: 'KWD' }, { amount: 1234, currency: 'KWD' })).toBe(true);
      expect(match('moyasar', { amount: 1.234, currency: 'KWD' }, { amount: 123, currency: 'KWD' })).toBe(false);   // the old x100 figure never settles
      expect(match('tap', { amount: 1.234, currency: 'KWD' }, { amount: 1.234, currency: 'KWD' })).toBe(true);
      expect(match('tap', { amount: 1.234, currency: 'KWD' }, { amount: 1.23, currency: 'KWD' })).toBe(false);
    });
    it('JPY: whole units only; the x100 figure never settles', () => {
      expect(match('stripe', { amount: 150, currency: 'JPY' }, { amount: 150, currency: 'JPY' })).toBe(true);
      expect(match('stripe', { amount: 150, currency: 'JPY' }, { amount: 15000, currency: 'JPY' })).toBe(false);
      expect(match('tap', { amount: 150, currency: 'JPY' }, { amount: 150, currency: 'JPY' })).toBe(true);
    });
    it('the x100 shadow is not the minor count outside exponent 2', () => {
      expect(match('moyasar', { amount: 1.234, amount_halalas: 123, currency: 'KWD' }, { amount: 1234, currency: 'KWD' })).toBe(true);
      expect(match('moyasar', { amount: 100, amount_halalas: 9999, currency: 'SAR' }, { amount: 9999, currency: 'SAR' })).toBe(true);   // SAR shadow still wins, as before
    });
    it('an unknown currency never settles', () => {
      expect(match('moyasar', { amount: 10, currency: 'XXX' }, { amount: 1000, currency: 'XXX' })).toBe(false);
    });
  });
});
