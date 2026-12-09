import { ForbiddenException } from '@nestjs/common';
import { Binary } from 'bson';
import { generateRegistrationOptions, verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { StepUpService } from './step-up.guard';
import { storedPublicKeyBytes, webauthnOrigins, webauthnRpId } from './webauthn-config';

jest.mock('@simplewebauthn/server', () => ({
  ...jest.requireActual('@simplewebauthn/server'),
  verifyAuthenticationResponse: jest.fn(),
}));

class TestStepUp extends StepUpService {
  store = new Map<string, string>();
  tokenStore = new Map<string, any>();
  protected async setChallenge(k: string, c: string) { this.store.set(k, c); }
  protected async takeChallenge(k: string) { const v = this.store.get(k) ?? null; this.store.delete(k); return v; }
  // F-B2: token records moved to the shared store; same in-memory seam.
  protected async setTokenRecord(h: string, r: any) { this.tokenStore.set(h, r); }
  protected async takeTokenRecord(h: string) { const r = this.tokenStore.get(h) ?? null; this.tokenStore.delete(h); return r; }
}

describe('webauthn-config + step-up on the admin origin', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; jest.clearAllMocks(); });

  it('defaults: rpID nabd.plus, origins admin.nabd.plus and nabd.plus', () => {
    delete process.env.WEBAUTHN_RP_ID; delete process.env.PASSKEY_RP_ID;
    delete process.env.WEBAUTHN_ORIGIN; delete process.env.PASSKEY_ORIGIN;
    expect(webauthnRpId()).toBe('nabd.plus');
    expect(webauthnOrigins()).toEqual(['https://admin.nabd.plus', 'https://nabd.plus']);
  });

  it('APP_ORIGIN/localhost no longer leaks into the rpID', () => {
    process.env.APP_ORIGIN = 'http://localhost:3001';
    delete process.env.WEBAUTHN_RP_ID; delete process.env.PASSKEY_RP_ID;
    expect(webauthnRpId()).toBe('nabd.plus');
  });

  it('options → issue verifies with rpID nabd.plus and the admin origin', async () => {
    const model: any = {
      find: () => ({ lean: async () => [{ credential_id: 'cred-1', transports: ['internal'] }] }),
      findOne: () => ({ lean: async () => ({ credential_id: 'cred-1', public_key: Buffer.from([1, 2]), counter: 0 }) }),
      updateOne: jest.fn(),
    };
    const svc = new TestStepUp(model);
    const options = await svc.startAssertion('u1');
    expect(options.rpId).toBe('nabd.plus');
    (verifyAuthenticationResponse as jest.Mock).mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 0 } });
    const token = await svc.issueFromAssertion('u1', 'POST:/x', { id: 'cred-1' });
    const args = (verifyAuthenticationResponse as jest.Mock).mock.calls[0][0];
    expect(args.expectedRPID).toBe('nabd.plus');
    expect(args.expectedOrigin).toContain('https://admin.nabd.plus');
    expect(args.expectedChallenge).toBe(options.challenge);
    expect(await svc.verify('u1', 'POST:/x', token)).toBe(true);
  });

  it('storedPublicKeyBytes returns the bytes for every stored shape', () => {
    expect(Array.from(storedPublicKeyBytes(Buffer.from([1, 2, 3])))).toEqual([1, 2, 3]);
    expect(Array.from(storedPublicKeyBytes(new Binary(Buffer.from([4, 5]))))).toEqual([4, 5]);
    expect(Array.from(storedPublicKeyBytes(new Uint8Array([6])))).toEqual([6]);
    expect(Array.from(storedPublicKeyBytes({ type: 'Buffer', data: [7, 8] }))).toEqual([7, 8]);
    expect(storedPublicKeyBytes(undefined).length).toBe(0);
    expect(storedPublicKeyBytes(null).length).toBe(0);
  });

  it('hands the verifier the real key bytes when the stored key is a BSON Binary (the .lean() shape)', async () => {
    // A real Mongo .lean() read returns public_key as a BSON Binary; passing it
    // through new Uint8Array() gave the verifier an EMPTY key and every step-up
    // assertion was rejected. The bytes must survive the conversion.
    const model: any = {
      find: () => ({ lean: async () => [{ credential_id: 'cred-1', transports: ['internal'] }] }),
      findOne: () => ({ lean: async () => ({ credential_id: 'cred-1', public_key: new Binary(Buffer.from([1, 2])), counter: 0 }) }),
      updateOne: jest.fn(),
    };
    const svc = new TestStepUp(model);
    await svc.startAssertion('u1');
    (verifyAuthenticationResponse as jest.Mock).mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
    await svc.issueFromAssertion('u1', 'POST:/x', { id: 'cred-1' });
    const args = (verifyAuthenticationResponse as jest.Mock).mock.calls[0][0];
    expect(args.credential.publicKey).toBeInstanceOf(Uint8Array);
    expect(Array.from(args.credential.publicKey)).toEqual([1, 2]);
  });

  it('a failed verification is rejected (reason logged, not leaked)', async () => {
    const model: any = {
      find: () => ({ lean: async () => [{ credential_id: 'c' }] }),
      findOne: () => ({ lean: async () => ({ credential_id: 'c', public_key: Buffer.from([1]), counter: 0 }) }),
    };
    const svc = new TestStepUp(model);
    await svc.startAssertion('u1');
    (verifyAuthenticationResponse as jest.Mock).mockRejectedValue(new Error('Unexpected authentication response origin'));
    await expect(svc.issueFromAssertion('u1', 'a', { id: 'c' })).rejects.toThrow(ForbiddenException);
  });

  it('the credential lookup only takes a string id and matches it with $eq (no operator object reaches the query)', async () => {
    const findOne = jest.fn(() => ({ lean: async () => ({ credential_id: 'cred-1', public_key: Buffer.from([1, 2]), counter: 0 }) }));
    const model: any = { find: () => ({ lean: async () => [{ credential_id: 'cred-1' }] }), findOne, updateOne: jest.fn() };
    const svc = new TestStepUp(model);
    await svc.startAssertion('u1');
    (verifyAuthenticationResponse as jest.Mock).mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
    await svc.issueFromAssertion('u1', 'POST:/x', { id: 'cred-1' });
    expect(findOne).toHaveBeenCalledWith({ user_id: { $eq: 'u1' }, credential_id: { $eq: 'cred-1' } });
    findOne.mockClear();
    for (const id of [{ $ne: '' }, { $gt: '' }, 5, undefined, '']) {
      await expect(svc.issueFromAssertion('u1', 'POST:/x', { id })).rejects.toThrow(ForbiddenException);
    }
    expect(findOne).not.toHaveBeenCalled();
  });
});
