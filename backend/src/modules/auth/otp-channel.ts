/**
 * A9 (owner+lawyer decisions 2026-12-13): WhatsApp-first OTP for the
 * guest-conversion / registration phone-ownership proof, behind a
 * provider-agnostic channel abstraction.
 *
 * Fail-closed by design: no provider account, credentials or adapter ship
 * with this code. A channel only delivers when BOTH hold:
 *   1. the deployment configures a provider (WHATSAPP_OTP_PROVIDER names it,
 *      WHATSAPP_OTP_API_KEY carries its credential — read here only to check
 *      presence, never logged or returned), and
 *   2. an adapter for that provider name is registered in code
 *      (OTP_CHANNEL_ADAPTERS provider in auth.module.ts).
 * Until then deliverOtp() gets no WhatsApp delivery and the existing
 * `otp_no_channel` 503 stands — a phone-only guest still cannot convert
 * without a real ownership proof, which is the approved behaviour.
 *
 * This is a one-time ownership proof at conversion/registration, not 2FA
 * on every sign-in (owner rule: no patient 2FA).
 */

export interface OtpChannelAdapter {
  /** Provider name this adapter implements, matched against WHATSAPP_OTP_PROVIDER. */
  readonly provider: string;
  /** Send the code to the phone (E.164). Resolves true only when the provider accepted it. */
  sendOtp(phone: string, code: string): Promise<boolean>;
}

/** DI token: the registered WhatsApp OTP adapters (empty until a provider is contracted). */
export const OTP_CHANNEL_ADAPTERS = 'OTP_CHANNEL_ADAPTERS';

export interface WhatsAppOtpConfig {
  provider: string | null;
  configured: boolean;
}

/** Presence-only config read: the credential value never leaves this function. */
export function whatsAppOtpConfig(env: NodeJS.ProcessEnv = process.env): WhatsAppOtpConfig {
  const provider = typeof env.WHATSAPP_OTP_PROVIDER === 'string' ? env.WHATSAPP_OTP_PROVIDER.trim() : '';
  const hasCredential = typeof env.WHATSAPP_OTP_API_KEY === 'string' && env.WHATSAPP_OTP_API_KEY.trim().length > 0;
  return { provider: provider || null, configured: !!provider && hasCredential };
}

/**
 * The adapter that may deliver right now, or null (fail closed): unconfigured
 * deployment, or a configured provider with no registered adapter, both
 * deliver nothing.
 */
export function resolveWhatsAppOtpAdapter(
  adapters: readonly OtpChannelAdapter[] | undefined,
  env: NodeJS.ProcessEnv = process.env,
): OtpChannelAdapter | null {
  const { provider, configured } = whatsAppOtpConfig(env);
  if (!configured || !provider) return null;
  return (adapters ?? []).find((a) => a && a.provider === provider) ?? null;
}

/** True only when a registered, configured adapter accepted the code. Never throws. */
export async function deliverWhatsAppOtp(
  adapters: readonly OtpChannelAdapter[] | undefined,
  phone: string,
  code: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const adapter = resolveWhatsAppOtpAdapter(adapters, env);
  if (!adapter) return false;
  try {
    return (await adapter.sendOtp(phone, code)) === true;
  } catch {
    return false;
  }
}
