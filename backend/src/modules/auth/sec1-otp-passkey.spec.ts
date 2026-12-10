import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';
import { PasskeyController } from './passkey.controller';
import { PasskeyService } from './passkey.service';

/**
 * SEC-1 (security sweep 2026-12-10, F1+F2): an e-mailed/pushed OTP code alone
 * must never mint an admin session, and passkey enrol/remove must never run on
 * the session alone once a credential exists.
 */
describe('SEC-1 admin OTP + passkey management hardening', () => {
  const build = (over: { user?: any; keyCount?: number } = {}) => {
    const data = new Map<string, any>();
    const userModel = {
      findOne: jest.fn(async () => over.user ?? null),
      findOneAndUpdate: jest.fn(async () => null),
      create: jest.fn(),
      updateOne: jest.fn(),
    };
    const redis = {
      data,
      checkRateLimit: jest.fn().mockResolvedValue({ allowed: true, remaining: 1 }),
      exists: jest.fn(async (key: string) => data.has(key)),
      setJson: jest.fn(async (key: string, value: any) => { data.set(key, value); }),
      getJson: jest.fn(async (key: string) => data.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => { data.set(key, value); }),
      get: jest.fn(async (key: string) => data.get(key) ?? null),
      del: jest.fn(async (key: string) => { data.delete(key); }),
      ttl: jest.fn().mockResolvedValue(300),
      getClient: jest.fn(() => ({
        set: jest.fn(async (key: string, value: string) => {
          if (data.has(key)) return null;
          data.set(key, value);
          return 'OK';
        }),
        del: jest.fn(async (key: string) => { data.delete(key); }),
        sadd: jest.fn(async () => 1),
        expire: jest.fn(async () => 1),
      })),
    };
    const passkeys = { countCredentials: jest.fn(async () => over.keyCount ?? 0) };
    const mail = { sendOtp: jest.fn(async () => ({ ok: true })) };
    const service = new AuthService(
      userModel as any,
      { create: jest.fn() } as any,
      { sign: jest.fn().mockReturnValue('tok') } as any,
      { emit: jest.fn() } as any,
      redis as any,
      passkeys as any,
      undefined, // deviceTrust
      undefined, // adminDevices
      undefined, // adminSession
      undefined, // push
      mail as any,
    );
    return { service, userModel, redis, passkeys, mail, data };
  };

  const admin = (over: any = {}) => ({
    id: 'admin-1',
    email: 'admin@example.test',
    phone: '+966500000001',
    role: 'admin',
    active: true,
    save: jest.fn(async () => true),
    ...over,
  });

  describe('verify2fa (admin OTP door)', () => {
    it('refuses an enrolled admin even with a valid OTP: passkey is mandatory', async () => {
      const { service } = build({ user: admin(), keyCount: 1 });
      jest.spyOn(service, 'verifyOtp').mockResolvedValue({ ok: true } as any);
      await expect(service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.1' }))
        .rejects.toThrow('passkey_required');
    });

    it('refuses a bootstrap admin (no passkey yet) with OTP alone: no password proof, no session', async () => {
      const { service } = build({ user: admin(), keyCount: 0 });
      jest.spyOn(service, 'verifyOtp').mockResolvedValue({ ok: true } as any);
      await expect(service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.1' }))
        .rejects.toThrow('password_proof_required');
    });

    it('refuses a disabled admin', async () => {
      const { service } = build({ user: admin({ active: false }), keyCount: 0 });
      jest.spyOn(service, 'verifyOtp').mockResolvedValue({ ok: true } as any);
      await expect(service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.1' }))
        .rejects.toThrow('Account disabled');
    });

    it('refuses a non-admin account on the admin 2FA door', async () => {
      const { service } = build({ user: admin({ role: 'patient' }), keyCount: 0 });
      jest.spyOn(service, 'verifyOtp').mockResolvedValue({ ok: true } as any);
      await expect(service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.1' }))
        .rejects.toThrow('Invalid credentials');
    });

    it('bootstrap login (password verified) leaves a proof and verify2fa then succeeds once', async () => {
      const user = admin({ password_hash: await bcrypt.hash('correct-password', 4) });
      const { service, data } = build({ user, keyCount: 0 });
      const login: any = await service.login('admin@example.test', 'correct-password', { ip: '10.0.0.1' });
      expect(login.requires_2fa).toBe(true);
      expect(login.passkey_bootstrap).toBe(true);
      const proofKeys = [...data.keys()].filter((k) => k.includes('password-proof'));
      expect(proofKeys).toHaveLength(1);

      jest.spyOn(service, 'verifyOtp').mockResolvedValue({ ok: true } as any);
      const res: any = await service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.1' });
      expect(res.user.id).toBe('admin-1');
      expect(res.token).toBeDefined();
      // The proof is single-use: a second OTP completion cannot reuse it.
      await expect(service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.1' }))
        .rejects.toThrow('password_proof_required');
    });

    it('a password proof bound to another IP does not complete 2FA', async () => {
      const user = admin({ password_hash: await bcrypt.hash('correct-password', 4) });
      const { service } = build({ user, keyCount: 0 });
      await service.login('admin@example.test', 'correct-password', { ip: '10.0.0.1' });
      jest.spyOn(service, 'verifyOtp').mockResolvedValue({ ok: true } as any);
      await expect(service.verify2fa('admin@example.test', '123456', { ip: '10.0.0.2' }))
        .rejects.toThrow('password_proof_required');
    });
  });

  describe('patient OTP bridge refuses non-patient accounts', () => {
    it('request: admin identifier gets the opaque response and no code is stored or sent', async () => {
      const { service, redis, mail } = build({ user: admin() });
      await expect(service.requestPatientOtp('admin@example.test')).resolves.toEqual({
        otp_sent: true,
        channel: 'email',
        expires_in: 300,
      });
      expect(redis.setJson).not.toHaveBeenCalled();
      expect(mail.sendOtp).not.toHaveBeenCalled();
    });

    it('verify: a live patient-OTP entry for an admin mints no exchange token', async () => {
      const { service, data, redis } = build({ user: admin() });
      data.set('auth:otp:patient:admin@example.test', {
        code_hash: await bcrypt.hash('123456', 4),
        user_id: 'admin-1',
        attempts: 0,
      });
      await expect(service.verifyPatientOtp('admin@example.test', '123456'))
        .rejects.toThrow('otp_invalid');
      const exchangeKeys = [...data.keys()].filter((k) => k.includes('session:exchange'));
      expect(exchangeKeys).toHaveLength(0);
      expect(redis.del).toHaveBeenCalledWith('auth:otp:patient:admin@example.test');
    });

    it('exchange: an exchange token naming an admin mints no session', async () => {
      const { service, data } = build({ user: admin() });
      data.set('auth:session:exchange:tok-1', { user_id: 'admin-1', device_id: null });
      await expect(service.exchangePatientSession('tok-1')).rejects.toThrow('exchange_token_invalid');
    });

    it('exchange: a patient still signs in (control)', async () => {
      const patient = { id: 'patient-1', email: 'patient@example.test', role: 'patient', active: true };
      const { service, data } = build({ user: patient });
      data.set('auth:session:exchange:tok-2', { user_id: 'patient-1', device_id: null });
      await expect(service.exchangePatientSession('tok-2')).resolves.toEqual(
        expect.objectContaining({ access_token: 'tok', refresh_token: 'tok' }),
      );
    });
  });

  describe('passkey enrol/remove require a fresh step-up assertion once a credential exists', () => {
    const req = (method: string, path: string, token?: string) => ({
      method,
      path,
      headers: token ? { 'x-step-up-token': token } : {},
    }) as any;

    const buildController = (existing: number, over: { bootstrapProof?: boolean; stepUpOk?: boolean } = {}) => {
      const auth = {
        assertPasskeyBootstrapProof: jest.fn(async () => {
          if (!over.bootstrapProof) throw new Error('passkey_bootstrap_proof_required');
        }),
        consumePasskeyBootstrapProof: jest.fn(async () => undefined),
      };
      const passkeys = {
        countCredentials: jest.fn(async () => existing),
        startEnrollment: jest.fn(async () => ({ challenge: 'c' })),
        finishEnrollment: jest.fn(async () => ({ ok: true })),
        assertEnrollmentAllowed: jest.fn(async () => ({ role: 'admin' })),
        removeCredential: jest.fn(async () => ({ ok: true })),
      };
      const stepUp = { verify: jest.fn(async () => over.stepUpOk === true) };
      const ctrl: any = new (PasskeyController as any)(auth, passkeys, stepUp);
      return { ctrl, auth, passkeys, stepUp };
    };

    const user = { id: 'admin-1', role: 'admin' };

    it('enroll/options with an existing credential and no step-up token is refused', async () => {
      const { ctrl, passkeys } = buildController(1);
      await expect(ctrl.enrollOptions(user, req('POST', '/api/v1/auth/passkey/enroll/options')))
        .rejects.toThrow('step_up_required');
      expect(passkeys.startEnrollment).not.toHaveBeenCalled();
    });

    it('enroll/verify with an existing credential and no step-up token is refused', async () => {
      const { ctrl, passkeys } = buildController(1);
      await expect(ctrl.enrollVerify(user, { response: { id: 'x' } } as any, req('POST', '/api/v1/auth/passkey/enroll/verify')))
        .rejects.toThrow('step_up_required');
      expect(passkeys.finishEnrollment).not.toHaveBeenCalled();
    });

    it('remove with an existing credential and no step-up token is refused', async () => {
      const { ctrl, passkeys } = buildController(2);
      await expect(ctrl.remove(user, 'cred-1', req('DELETE', '/api/v1/auth/passkey/devices/cred-1')))
        .rejects.toThrow('step_up_required');
      expect(passkeys.removeCredential).not.toHaveBeenCalled();
    });

    it('an invalid step-up token is refused as step_up_invalid', async () => {
      const { ctrl } = buildController(1, { stepUpOk: false });
      await expect(ctrl.enrollOptions(user, req('POST', '/api/v1/auth/passkey/enroll/options', 'bad-token')))
        .rejects.toThrow('step_up_invalid');
    });

    it('a valid step-up token bound to the exact action allows enrolment', async () => {
      const { ctrl, passkeys, stepUp } = buildController(1, { stepUpOk: true });
      await expect(ctrl.enrollOptions(user, req('POST', '/api/v1/auth/passkey/enroll/options', 'good-token')))
        .resolves.toEqual({ challenge: 'c' });
      expect(stepUp.verify).toHaveBeenCalledWith('admin-1', 'POST:/api/v1/auth/passkey/enroll/options', 'good-token');
      expect(passkeys.startEnrollment).toHaveBeenCalled();
    });

    it('first enrolment without the bootstrap proof is refused (session alone is not enough)', async () => {
      const { ctrl, passkeys } = buildController(0, { bootstrapProof: false });
      await expect(ctrl.enrollOptions(user, req('POST', '/api/v1/auth/passkey/enroll/options')))
        .rejects.toThrow('passkey_bootstrap_proof_required');
      expect(passkeys.startEnrollment).not.toHaveBeenCalled();
    });

    it('first enrolment with the bootstrap proof proceeds and consumes it on verify', async () => {
      const { ctrl, auth, passkeys } = buildController(0, { bootstrapProof: true });
      await expect(ctrl.enrollOptions(user, req('POST', '/api/v1/auth/passkey/enroll/options')))
        .resolves.toEqual({ challenge: 'c' });
      await expect(ctrl.enrollVerify(user, { response: { id: 'x' } } as any, req('POST', '/api/v1/auth/passkey/enroll/verify')))
        .resolves.toEqual({ ok: true });
      expect(passkeys.finishEnrollment).toHaveBeenCalled();
      expect(auth.consumePasskeyBootstrapProof).toHaveBeenCalledWith('admin-1');
    });
  });

  describe('passkey service enrolment gate fails closed on a missing/disabled DB row', () => {
    const buildService = (dbUser: any) => new PasskeyService(
      { countDocuments: jest.fn(async () => 1) } as any,
      { findOne: jest.fn(() => ({ lean: async () => dbUser })) } as any,
      { getClient: jest.fn(() => null) } as any,
    );

    it('a deleted admin (no DB row) cannot enrol on the JWT role alone', async () => {
      const svc = buildService(null);
      await expect(svc.assertEnrollmentAllowed({ id: 'gone', role: 'admin' }))
        .rejects.toThrow('admin_only');
      await expect(svc.isEligible({ id: 'gone', role: 'admin' })).resolves.toEqual({ eligible: false });
    });

    it('a disabled admin cannot enrol', async () => {
      const svc = buildService({ id: 'admin-1', role: 'admin', active: false });
      await expect(svc.assertEnrollmentAllowed({ id: 'admin-1', role: 'admin' }))
        .rejects.toThrow('admin_only');
    });
  });
});
