import { ServiceUnavailableException } from '@nestjs/common';
import { MarketContext, runWithMarketContext } from '../markets/market-context';
import { SA_CONFIG_V1 } from '../markets/sa-market.seed';
import { BH_CONFIG_V1 } from '../markets/test-markets/bh-internal-test';
import { MoyasarService } from './moyasar.module';

/**
 * Blueprint step 8, PR 3: the Moyasar module's direct money-moving routes serve only
 * markets whose payment config lists Moyasar. SA (golden): its config lists Moyasar, so
 * the gate passes and the call proceeds to the pre-existing validation (here: the booking
 * lookup, stubbed to "not found", proving the gate did not block). A market without
 * Moyasar in its gateways is refused before any booking or gateway work happens.
 */
function ctxFor(market_id: string, config: unknown): MarketContext {
  return {
    market_id,
    country: market_id,
    operator_id: 'op',
    currency: 'SAR',
    timezone: 'Asia/Riyadh',
    config_version: 1,
    source: 'header',
    config: config as MarketContext['config'],
  };
}

function makeService() {
  const svc: any = Object.create(MoyasarService.prototype);
  svc.paymentModel = { findOne: jest.fn(async () => null) };
  svc.conn = { collection: jest.fn(() => ({ findOne: jest.fn(async () => null) })) };
  return svc as MoyasarService;
}

const createParams = { bookingId: 'bk1', bookingKind: 'consultation', patientId: 'pat1', amount: 100, skipBookingValidation: false };

describe('step 8 PR 3: Moyasar module market gate', () => {
  it('no market context: create proceeds to the old validation (booking_not_found), gate inert', async () => {
    const svc = makeService();
    await expect(svc.createPayment(createParams)).rejects.toThrow('booking_not_found');
  });

  it('golden SA: a market whose gateways list Moyasar proceeds exactly as before', async () => {
    const svc = makeService();
    await expect(
      runWithMarketContext(ctxFor('SA', SA_CONFIG_V1), () => svc.createPayment(createParams)),
    ).rejects.toThrow('booking_not_found');
  });

  it('a market whose gateways do not list Moyasar is refused before any work', async () => {
    const svc: any = makeService();
    const bhLike = { ...BH_CONFIG_V1, payments: { gateways: ['tap'], methods: [], currency: 'BHD' } };
    await expect(
      runWithMarketContext(ctxFor('BH', bhLike), () => svc.createPayment(createParams)),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      runWithMarketContext(ctxFor('BH', bhLike), () => svc.createPayment(createParams)),
    ).rejects.toThrow(/payment_gateway_not_for_market/);
    expect(svc.conn.collection).not.toHaveBeenCalled();
    expect(svc.paymentModel.findOne).not.toHaveBeenCalled();
  });

  it('refund is gated the same way; SA refund proceeds to its old first check', async () => {
    const svc = makeService();
    const bhLike = { ...BH_CONFIG_V1, payments: { gateways: ['tap'], methods: [], currency: 'BHD' } };
    await expect(
      runWithMarketContext(ctxFor('BH', bhLike), () => svc.refundPayment('pay_123')),
    ).rejects.toThrow(/payment_gateway_not_for_market/);
    // SA: passes the gate, then the sandbox/production guard is the next pre-existing step
    // (no API key in tests -> sandbox path -> payment lookup returns null -> ok sandbox).
    await expect(
      runWithMarketContext(ctxFor('SA', SA_CONFIG_V1), () => svc.refundPayment('pay_123')),
    ).resolves.toEqual({ ok: true, sandbox: true });
  });
});
