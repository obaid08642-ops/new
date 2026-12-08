import { AuthService } from './auth.service';

/**
 * U-40 (audit3 J1-N2 = audit5 BACKEND-1 AUTH-CARE F-12): the patient OTP response must not claim
 * channel 'email' when the code actually went by push only. The unknown/disabled-identifier path
 * keeps the opaque anti-enumeration shape; a real delivery reports the channel that carried the
 * code (the first delivered channel, mirroring sendOtp).
 */
describe('requestPatientOtp channel truthfulness (U-40)', () => {
  const build = (over: { user?: any; push?: any; mail?: any } = {}) => {
    const data = new Map<string, any>();
    const userModel = { findOne: jest.fn().mockResolvedValue(over.user ?? null), create: jest.fn(), updateOne: jest.fn() };
    const redis = {
      checkRateLimit: jest.fn().mockResolvedValue({ allowed: true, remaining: 1 }),
      exists: jest.fn().mockResolvedValue(false),
      setJson: jest.fn(async (key: string, value: any) => { data.set(key, value); }),
      getJson: jest.fn(async (key: string) => data.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => { data.set(key, value); }),
      get: jest.fn(async (key: string) => data.get(key) ?? null),
      del: jest.fn(async (key: string) => { data.delete(key); }),
      ttl: jest.fn().mockResolvedValue(300),
      getClient: jest.fn(() => ({ set: jest.fn(async () => 'OK'), del: jest.fn(async () => 1), sadd: jest.fn(async () => 1), expire: jest.fn(async () => 1) })),
    };
    const service = new AuthService(
      userModel as any,
      { create: jest.fn() } as any,
      { sign: jest.fn().mockReturnValue('tok') } as any,
      { emit: jest.fn() } as any,
      redis as any,
      undefined, // passkeys
      undefined, // deviceTrust
      undefined, // adminDevices
      undefined, // adminSession
      over.push, // push (10th slot)
      over.mail, // mail (11th slot)
    );
    return { service, userModel };
  };

  it('unknown identifier keeps the opaque anti-enumeration response', async () => {
    const { service } = build();
    await expect(service.requestPatientOtp('ghost@example.test')).resolves.toEqual({
      otp_sent: true,
      channel: 'email',
      expires_in: 300,
    });
  });

  it('push-only delivery reports channel push, not email', async () => {
    const push = { sendTemplated: jest.fn(async () => ({ sent: 1, failed: 0 })) };
    // Phone-identifier account with a device and no email anywhere: push is the only channel.
    const { service } = build({ user: { id: 'u-push', phone: '+966500000001', active: true, role: 'patient' }, push });
    await expect(service.requestPatientOtp('+966500000001')).resolves.toEqual({
      otp_sent: true,
      channel: 'push',
      expires_in: 300,
    });
    expect(push.sendTemplated).toHaveBeenCalled();
  });

  it('email-only delivery reports channel email', async () => {
    const mail = { sendOtp: jest.fn(async () => ({ ok: true, provider: 'resend', fallback_used: false })) };
    const { service } = build({ user: { id: 'u-mail', email: 'patient@example.test', active: true, role: 'patient' }, mail });
    await expect(service.requestPatientOtp('patient@example.test')).resolves.toEqual({
      otp_sent: true,
      channel: 'email',
      expires_in: 300,
    });
  });

  it('push + email delivery reports the first delivered channel (push, as in sendOtp)', async () => {
    const push = { sendTemplated: jest.fn(async () => ({ sent: 1, failed: 0 })) };
    const mail = { sendOtp: jest.fn(async () => ({ ok: true, provider: 'resend', fallback_used: false })) };
    const { service } = build({ user: { id: 'u-both', email: 'patient@example.test', active: true, role: 'patient' }, push, mail });
    const res: any = await service.requestPatientOtp('patient@example.test');
    expect(res.channel).toBe('push');
    expect(mail.sendOtp).toHaveBeenCalled();
  });
});
