import { ForbiddenException } from '@nestjs/common';
import { createHash } from 'crypto';
import { StepUpService, StepUpGuard } from './step-up.guard';

// F-B2: token records live in the shared Redis store in production. Tests
// substitute an in-memory store SHARED by every TestStepUp instance in this
// file — two instances over one backing store stand in for two backend
// processes over one Redis (the old process-local Map failed exactly there).
const sharedTokenStore = new Map<string, any>();
class TestStepUp extends StepUpService {
  protected async setTokenRecord(hash: string, rec: any) { sharedTokenStore.set(hash, rec); }
  protected async takeTokenRecord(hash: string) { const r = sharedTokenStore.get(hash) ?? null; sharedTokenStore.delete(hash); return r; }
}

describe('C4: Step-up re-authentication', () => {
  let service: StepUpService;
  let guard: StepUpGuard;
  let reflector: any;
  let passkeyModel: any;

  // Whether the account has an enrolled passkey. Step-up is a SECOND factor, so
  // the guard can only enforce it once one exists; with no factor there is
  // nothing to re-present and demanding a token would lock the admin out of every
  // sensitive action. Both branches are covered below.
  let enrolledFactor: any;

  beforeEach(() => {
    // StepUpService and StepUpGuard both take the PasskeyCredential model, and the
    // guard queries it on every canActivate. A bare `{}` is not enough: the call is
    // `findOne(...).lean().catch(...)`, and a missing method throws synchronously,
    // which .catch() cannot absorb.
    passkeyModel = { findOne: () => ({ lean: async () => enrolledFactor }) };
    sharedTokenStore.clear();
    service = new TestStepUp(passkeyModel);
    reflector = { getAllAndOverride: jest.fn() };
    guard = new StepUpGuard(reflector, service, passkeyModel);
    enrolledFactor = { credential_id: 'cred-1' };
  });

  const ctx = (user: any, headers: Record<string, string> = {}, path = '/api/v1/admin/refunds') => ({
    switchToHttp: () => ({ getRequest: () => ({ user, headers, path, method: 'POST' }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  });

  it('issues and verifies a step-up token', async () => {
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    await expect(service.verify('u1', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(true);
  });

  it('rejects a used token (single-use)', async () => {
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    await expect(service.verify('u1', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(true);
    await expect(service.verify('u1', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(false);
  });

  it('rejects token for different action', async () => {
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    await expect(service.verify('u1', 'POST:/api/v1/admin/payouts', token)).resolves.toBe(false);
  });

  it('rejects token for different user', async () => {
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    await expect(service.verify('u2', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(false);
  });

  it('F-B2: a token issued by one instance verifies on another (shared store)', async () => {
    const otherInstance = new TestStepUp(passkeyModel);
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    await expect(otherInstance.verify('u1', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(true);
    // …and it is burned for both: single-use across instances too.
    await expect(service.verify('u1', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(false);
  });

  it('F-B2: an expired token is rejected', async () => {
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    const hash = createHash('sha256').update(token).digest('hex');
    sharedTokenStore.set(hash, { ...sharedTokenStore.get(hash), expires_at: Date.now() - 1 });
    await expect(service.verify('u1', 'POST:/api/v1/admin/refunds', token)).resolves.toBe(false);
  });

  // canActivate became async when the guard started querying the passkey model to
  // decide whether the admin has a second factor, so a synchronous toThrow() no
  // longer observes the rejection — it has to be awaited.
  it('guard rejects without token', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    await expect(guard.canActivate(ctx({ id: 'u1' }) as any)).rejects.toThrow(ForbiddenException);
  });

  it('guard rejects with invalid token', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    await expect(guard.canActivate(ctx({ id: 'u1' }, { 'x-step-up-token': 'invalid' }) as any)).rejects.toThrow(ForbiddenException);
  });

  it('guard allows with valid token', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    const token = await service.issue('u1', 'POST:/api/v1/admin/refunds');
    const result = await guard.canActivate(ctx({ id: 'u1' }, { 'x-step-up-token': token }) as any);
    expect(result).toBe(true);
  });

  it('guard allows a step-up endpoint when no second factor is enrolled yet', async () => {
    // Documented bootstrap: the base authentication is the strongest factor that
    // exists, so requiring a token the admin cannot present would be a lockout.
    enrolledFactor = null;
    reflector.getAllAndOverride.mockReturnValue(true);
    const result = await guard.canActivate(ctx({ id: 'u1' }) as any);
    expect(result).toBe(true);
  });

  it('guard skips non-step-up endpoints', async () => {
    reflector.getAllAndOverride.mockReturnValue(false);
    const result = await guard.canActivate(ctx({ id: 'u1' }, {}, '/api/v1/patient/orders') as any);
    expect(result).toBe(true);
  });
});
