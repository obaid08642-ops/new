/** A9: WhatsApp OTP channel abstraction — fail-closed without provider config/adapter. */
import {
  deliverWhatsAppOtp,
  resolveWhatsAppOtpAdapter,
  whatsAppOtpConfig,
  type OtpChannelAdapter,
} from './otp-channel';

const fake = (provider: string, ok = true): OtpChannelAdapter & { calls: Array<[string, string]> } => {
  const calls: Array<[string, string]> = [];
  return {
    provider,
    calls,
    async sendOtp(phone: string, code: string) {
      calls.push([phone, code]);
      return ok;
    },
  };
};

describe('A9 WhatsApp OTP channel (fail-closed)', () => {
  it('unconfigured deployment delivers nothing, even with a registered adapter', async () => {
    const a = fake('acme');
    expect(whatsAppOtpConfig({} as NodeJS.ProcessEnv)).toEqual({ provider: null, configured: false });
    expect(resolveWhatsAppOtpAdapter([a], {} as NodeJS.ProcessEnv)).toBeNull();
    await expect(deliverWhatsAppOtp([a], '+201000000000', '123456', {} as NodeJS.ProcessEnv)).resolves.toBe(false);
    expect(a.calls).toEqual([]);
  });

  it('provider named but credential missing is still unconfigured', async () => {
    const env = { WHATSAPP_OTP_PROVIDER: 'acme' } as NodeJS.ProcessEnv;
    expect(whatsAppOtpConfig(env).configured).toBe(false);
    await expect(deliverWhatsAppOtp([fake('acme')], '+966500000001', '123456', env)).resolves.toBe(false);
  });

  it('configured provider with no registered adapter fails closed (no invented provider call)', async () => {
    const env = { WHATSAPP_OTP_PROVIDER: 'acme', WHATSAPP_OTP_API_KEY: 'secret-value' } as NodeJS.ProcessEnv;
    expect(resolveWhatsAppOtpAdapter([], env)).toBeNull();
    expect(resolveWhatsAppOtpAdapter([fake('other')], env)).toBeNull();
    await expect(deliverWhatsAppOtp([], '+201000000000', '123456', env)).resolves.toBe(false);
    // The credential is presence-checked only: it never appears in the config view.
    expect(JSON.stringify(whatsAppOtpConfig(env))).not.toContain('secret-value');
  });

  it('configured + registered adapter delivers and reports acceptance only', async () => {
    const env = { WHATSAPP_OTP_PROVIDER: 'acme', WHATSAPP_OTP_API_KEY: 'k' } as NodeJS.ProcessEnv;
    const a = fake('acme');
    await expect(deliverWhatsAppOtp([a], '+201000000000', '654321', env)).resolves.toBe(true);
    expect(a.calls).toEqual([['+201000000000', '654321']]);
    await expect(deliverWhatsAppOtp([fake('acme', false)], '+201000000000', '654321', env)).resolves.toBe(false);
  });

  it('a throwing adapter is a non-delivery, never an exception into the OTP flow', async () => {
    const env = { WHATSAPP_OTP_PROVIDER: 'acme', WHATSAPP_OTP_API_KEY: 'k' } as NodeJS.ProcessEnv;
    const boom: OtpChannelAdapter = {
      provider: 'acme',
      async sendOtp() {
        throw new Error('provider down');
      },
    };
    await expect(deliverWhatsAppOtp([boom], '+201000000000', '123456', env)).resolves.toBe(false);
  });
});
