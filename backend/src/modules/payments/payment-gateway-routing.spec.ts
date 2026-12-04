import { PaymentGateway } from './payment-gateway';
import { clearPaymentGatewayCache, gatewayByProviderId } from './payment-gateway-registry';
import { MoyasarAdapter, PaymentsService, StripeAdapter, TapAdapter } from './payments.module';

/**
 * Blueprint step 8, PR 2: verify/refund/webhook settle through the gateway recorded on the
 * transaction at creation time (`txn.gateway`), not through whatever gateway the deployment
 * happens to select today. The golden SA rule: when the recorded gateway is the boot
 * adapter's own, the boot adapter instance itself serves the call (identical behaviour);
 * legacy rows with no recorded gateway keep the boot adapter exactly as before.
 */
const FACTORIES = {
  stripe: () => new StripeAdapter(),
  tap: () => new TapAdapter(),
  moyasar: () => new MoyasarAdapter(),
};

function fakeGateway(name: string): PaymentGateway {
  return {
    name: name as PaymentGateway['name'],
    createIntent: jest.fn(),
    verify: jest.fn(async () => ({ status: 'pending' as const })),
    refund: jest.fn(async () => ({ refunded: true })),
  };
}

describe('step 8 PR 2: gatewayByProviderId', () => {
  beforeEach(() => clearPaymentGatewayCache());
  afterEach(() => clearPaymentGatewayCache());

  it('builds the adapter of the recorded provider, independent of env selection', () => {
    delete process.env.PAYMENT_PROVIDER;
    expect(gatewayByProviderId('moyasar', FACTORIES)?.name).toBe('moyasar');
    expect(gatewayByProviderId('stripe', FACTORIES)?.name).toBe('stripe');
    expect(gatewayByProviderId('tap', FACTORIES)?.name).toBe('tap');
  });

  it('caches one adapter per provider id', () => {
    expect(gatewayByProviderId('moyasar', FACTORIES)).toBe(gatewayByProviderId('moyasar', FACTORIES));
  });

  it('returns undefined for unknown ids, the disabled adapter and providers with no factory', () => {
    expect(gatewayByProviderId('bogus', FACTORIES)).toBeUndefined();
    expect(gatewayByProviderId('disabled', FACTORIES)).toBeUndefined();
    expect(gatewayByProviderId('', FACTORIES)).toBeUndefined();
    // hyperpay is a known provider id but this deployment has no adapter factory for it.
    expect(gatewayByProviderId('hyperpay', FACTORIES)).toBeUndefined();
  });
});

describe('step 8 PR 2: PaymentsService.adapterForTxn', () => {
  const make = (bootName: string) => {
    const svc: any = Object.create(PaymentsService.prototype);
    svc.adapter = fakeGateway(bootName);
    return svc;
  };

  it('golden SA: a transaction recorded on the boot gateway uses the boot adapter instance itself', () => {
    const svc = make('moyasar');
    expect(svc.adapterForTxn({ gateway: 'moyasar' })).toBe(svc.adapter);
  });

  it('a transaction recorded on another gateway routes to that gateway adapter', () => {
    const svc = make('stripe');
    const routed = svc.adapterForTxn({ gateway: 'moyasar' });
    expect(routed).not.toBe(svc.adapter);
    expect(routed.name).toBe('moyasar');
    expect(svc.adapterForTxn({ gateway: 'tap' }).name).toBe('tap');
  });

  it('legacy rows (no gateway, unknown gateway, non-string gateway) keep the boot adapter', () => {
    const svc = make('moyasar');
    expect(svc.adapterForTxn({})).toBe(svc.adapter);
    expect(svc.adapterForTxn({ gateway: '' })).toBe(svc.adapter);
    expect(svc.adapterForTxn({ gateway: 'bogus' })).toBe(svc.adapter);
    expect(svc.adapterForTxn({ gateway: 42 })).toBe(svc.adapter);
    expect(svc.adapterForTxn(null)).toBe(svc.adapter);
  });
});

describe('step 8 PR 2: webhook receiver routed by the recorded gateway', () => {
  const OLD = process.env.MOYASAR_WEBHOOK_SECRET;
  beforeEach(() => { process.env.MOYASAR_WEBHOOK_SECRET = 'hook-secret'; });
  afterEach(() => { if (OLD === undefined) delete process.env.MOYASAR_WEBHOOK_SECRET; else process.env.MOYASAR_WEBHOOK_SECRET = OLD; });

  const make = (txn: unknown) => {
    const svc: any = Object.create(PaymentsService.prototype);
    svc.txns = { findOne: jest.fn(async () => txn) };
    svc.verifyPayment = jest.fn(async () => ({ status: 'paid' }));
    return svc;
  };
  const body = () => ({ id: 'evt_1', type: 'payment_paid', secret_token: 'hook-secret', data: { id: 'pay_1', status: 'paid' } });

  it('a Moyasar webhook for a Moyasar transaction settles it (SA path unchanged)', async () => {
    const svc = make({ id: 'txn_1', patient_id: 'pat_1', gateway: 'moyasar' });
    expect(await svc.handleWebhook('moyasar', body(), undefined, JSON.stringify(body()))).toEqual({ ok: true });
    expect(svc.verifyPayment).toHaveBeenCalledWith({ id: 'pat_1', role: 'system' }, 'txn_1');
  });

  it('a webhook under another provider name never settles a transaction recorded on a different gateway', async () => {
    const svc = make({ id: 'txn_1', patient_id: 'pat_1', gateway: 'tap' });
    expect(await svc.handleWebhook('moyasar', body(), undefined, JSON.stringify(body()))).toEqual({ ok: false, reason: 'gateway_mismatch' });
    expect(svc.verifyPayment).not.toHaveBeenCalled();
  });

  it('legacy transactions with no recorded gateway keep the pre-registry webhook behaviour', async () => {
    const svc = make({ id: 'txn_1', patient_id: 'pat_1' });
    expect(await svc.handleWebhook('moyasar', body(), undefined, JSON.stringify(body()))).toEqual({ ok: true });
    expect(svc.verifyPayment).toHaveBeenCalledWith({ id: 'pat_1', role: 'system' }, 'txn_1');
  });
});
