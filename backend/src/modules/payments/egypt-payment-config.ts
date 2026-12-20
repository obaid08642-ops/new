import { ServiceUnavailableException } from '@nestjs/common';

/**
 * FP-B-16 readiness (owner order 2026-12-20): Egypt payment configuration,
 * fail-closed. Egypt is draft/unserved; no merchant account, licence value or
 * key exists yet, so every provider resolves to `disabled` until the owner
 * supplies contracted credentials. BNPL/installments are never a method
 * (owner decision), insurance stays display-only, and the platform never
 * holds patient money: settlement is provider -> provider bank accounts,
 * commission invoiced separately.
 */
export type EgyptPaymentProvider = 'paymob' | 'kashier' | 'paytabs' | 'disabled';
export const EGYPT_PAYMENT_METHODS = [
  'card', 'meeza', 'mobile_wallet', 'kiosk_cash_reference', 'instapay', 'apple_pay',
] as const;
export type EgyptPaymentMethod = (typeof EGYPT_PAYMENT_METHODS)[number];

const ENV_SLOTS: Record<Exclude<EgyptPaymentProvider, 'disabled'>, string[]> = {
  paymob: ['PAYMOB_SECRET_KEY', 'PAYMOB_PUBLIC_KEY', 'PAYMOB_INTEGRATION_ID_CARD'],
  kashier: ['KASHIER_API_KEY', 'KASHIER_MERCHANT_ID'],
  paytabs: ['PAYTABS_PROFILE_ID', 'PAYTABS_SERVER_KEY'],
};

export function egyptPaymentProvider(env: NodeJS.ProcessEnv = process.env): EgyptPaymentProvider {
  const requested = (env.EG_PAYMENT_PROVIDER || '').trim().toLowerCase();
  if (!requested || requested === 'disabled') return 'disabled';
  if (!(requested in ENV_SLOTS)) throw new ServiceUnavailableException(`egypt_payment_provider_unknown:${requested}`);
  const missing = ENV_SLOTS[requested as Exclude<EgyptPaymentProvider, 'disabled'>]
    .filter((k) => !(env[k] || '').trim());
  if (missing.length) {
    throw new ServiceUnavailableException(`egypt_payment_not_configured:${requested}:missing=${missing.join(',')}`);
  }
  return requested as EgyptPaymentProvider;
}

export function assertEgyptMethodAllowed(method: string): EgyptPaymentMethod {
  if (!(EGYPT_PAYMENT_METHODS as readonly string[]).includes(method)) {
    // Covers bnpl/installment/valU/Souhoola and anything unlisted.
    throw new ServiceUnavailableException(`egypt_payment_method_not_allowed:${method}`);
  }
  return method as EgyptPaymentMethod;
}
