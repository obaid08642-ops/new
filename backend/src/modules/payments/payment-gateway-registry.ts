import { ServiceUnavailableException } from '@nestjs/common';
import { MarketConfig, PaymentsConfig } from '../markets/market-config.types';
import { MarketContext, currentMarketContext } from '../markets/market-context';
import { SA_CONFIG_V1, SA_MARKET_ID } from '../markets/sa-market.seed';
import {
  DisabledGatewayAdapter,
  PAYMENT_PROVIDER_IDS,
  PaymentGateway,
  PaymentProvider,
  isProviderConfigured,
  selectGateway,
} from './payment-gateway';

/**
 * Blueprint step 8, PR 1 of 3: the payment gateway stops being one-per-deployment and becomes a
 * per-market registry, keyed by `MarketContext.market_id` — the same shape as the identity/phone/
 * address plugin registry in `modules/markets/plugins/registry.ts`.
 *
 * What this PR does:
 * - `MarketConfig.payments` carries each market's gateway list (in auto-selection order), its
 *   advertised payment methods and its settlement currency. SA's section is the live behaviour
 *   expressed as data (see sa-market.seed.ts); the golden tests in
 *   `payment-gateway-registry.spec.ts` pin that SA selection and the Moyasar request bodies are
 *   unchanged across the whole PAYMENT_PROVIDER / key-presence matrix.
 * - `PaymentsService` resolves the gateway for the request's market when it creates an intent and
 *   advertises the market's methods in the capabilities responses.
 *
 * PR 2 of 3 (this file's `gatewayByProviderId`, used by `PaymentsService`):
 * - verify/refund no longer use the boot adapter unconditionally: they run on the gateway
 *   recorded on the transaction when it was created (`txn.gateway`), so a payment made
 *   through one market's gateway settles/refunds through that same gateway even after the
 *   deployment default changes. A transaction whose recorded gateway IS the boot adapter
 *   uses the boot adapter instance itself, and legacy rows with no recorded gateway keep
 *   the boot adapter — so SA behaviour is unchanged byte for byte.
 * - `payments/webhook/:provider` refuses a webhook whose URL provider does not match the
 *   gateway recorded on the transaction it names (a Moyasar webhook never settles a Tap
 *   payment); the settlement itself then verifies through the recorded gateway.
 *
 * PR 3 of 3: the Moyasar module's own money-moving routes (create + refund in
 * `moyasar.module.ts`) refuse to run inside a market whose payment config does not list
 * Moyasar (`assertMoyasarServesCurrentMarket` there, reusing `paymentsConfigFor` and the
 * registry's error wording); its read/receiver paths stay ungated because they only
 * describe Moyasar payments that already exist.
 */

export type GatewayFactories = Partial<Record<PaymentProvider, () => PaymentGateway>>;

/**
 * The payments section of a market's config. The stored SA config v1 predates the `payments`
 * field; for SA only, a missing section is filled from the seed so Saudi payments cannot change
 * because of an older stored row (publish SA v2 to retire this — same pattern as phoneConfigFor).
 * Any other market with no payments section is refused, never defaulted to Saudi gateways.
 */
export function paymentsConfigFor(market: string, config: MarketConfig): PaymentsConfig {
  if (config?.payments) return config.payments;
  if (market === SA_MARKET_ID && SA_CONFIG_V1.payments) return SA_CONFIG_V1.payments;
  throw new Error(`market_payments_config_missing:${market}`);
}

/**
 * Resolve the gateway for one market. Semantics mirror `selectGateway` exactly, restricted to the
 * market's own gateway list:
 * - An explicit PAYMENT_PROVIDER wins, but only if the market allows that gateway; an explicit
 *   request the market does not allow is a configuration error, never a silent cross-market charge.
 * - With PAYMENT_PROVIDER unset, the first configured gateway in the market's list order wins.
 * - Nothing configured yields the fail-closed DisabledGatewayAdapter, exactly as today.
 */
export function selectGatewayForMarket(
  market: string,
  config: MarketConfig,
  factories: GatewayFactories,
): PaymentGateway {
  const payments = paymentsConfigFor(market, config);
  const requested = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();

  if (requested) {
    if (!(PAYMENT_PROVIDER_IDS as string[]).includes(requested)) {
      // Not a provider id at all: selectGateway throws the deployment-level
      // payment_provider_unknown, unchanged for every market including SA.
      return selectGateway(factories);
    }
    if (!(payments.gateways as string[]).includes(requested)) {
      throw new ServiceUnavailableException(
        `payment_gateway_not_for_market: PAYMENT_PROVIDER="${requested}" is not one of market ${market}'s gateways (${payments.gateways.join(', ')})`,
      );
    }
    // The market allows it: the deployment-level checks (known id, key present, adapter exists)
    // are selectGateway's, unchanged.
    return selectGateway(factories);
  }

  for (const id of payments.gateways) {
    const provider = id as PaymentProvider;
    if (isProviderConfigured(provider)) {
      const factory = factories[provider];
      if (factory) return factory();
    }
  }
  return new DisabledGatewayAdapter();
}

const recordedGatewayCache = new Map<string, PaymentGateway>();

/**
 * The adapter for one provider id, built from the caller's factories — independent of any
 * market config and of the deployment's PAYMENT_PROVIDER selection. Step 8 PR 2 uses it to
 * settle and refund a transaction through the gateway recorded on it at creation time.
 * Returns undefined for an id that is not a known provider or has no adapter factory, so
 * callers fall back to their boot adapter for legacy/unknown rows instead of guessing.
 * Key presence is NOT checked here: an unconfigured recorded gateway must fail at call
 * time through its own adapter (fail-closed), never silently reroute to another gateway.
 */
export function gatewayByProviderId(
  provider: string,
  factories: GatewayFactories,
): PaymentGateway | undefined {
  if (!(PAYMENT_PROVIDER_IDS as string[]).includes(provider)) return undefined;
  let gateway = recordedGatewayCache.get(provider);
  if (!gateway) {
    const factory = factories[provider as PaymentProvider];
    if (!factory) return undefined;
    gateway = factory();
    recordedGatewayCache.set(provider, gateway);
  }
  return gateway;
}

const gatewayCache = new Map<string, PaymentGateway>();

/** The gateway of one resolved market context, cached per market + config version (as currentPhonePlugin does). */
export function gatewayForContext(ctx: MarketContext, factories: GatewayFactories): PaymentGateway {
  const key = `${ctx.market_id}:${ctx.config_version}`;
  let gateway = gatewayCache.get(key);
  if (!gateway) {
    gateway = selectGatewayForMarket(ctx.market_id, ctx.config, factories);
    gatewayCache.set(key, gateway);
  }
  return gateway;
}

/**
 * The gateway for the current request's market, or undefined outside a market context — callers
 * keep their boot-time deployment adapter there, so non-request paths behave exactly as before.
 */
export function currentPaymentGateway(factories: GatewayFactories): PaymentGateway | undefined {
  const ctx = currentMarketContext();
  return ctx ? gatewayForContext(ctx, factories) : undefined;
}

/** Test hook: env-driven selection must not leak between cases through the cache. */
export function clearPaymentGatewayCache(): void {
  gatewayCache.clear();
  recordedGatewayCache.clear();
}
