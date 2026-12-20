/** H-4: provider logout may only revoke a session that belongs to the authenticated provider. */
import { ForbiddenException } from '@nestjs/common';
import { ProviderAuthService } from './provider-auth.service';

function build() {
  const session: any = { id: 's1', provider_account_id: 'a1', status: 'active' };
  const sessions: any = {
    findOne: jest.fn(async (q: any) => (q.id === 's1' ? session : null)),
    model: { updateOne: jest.fn(async () => ({ modifiedCount: 1 })) },
  };
  const audit: any = { create: jest.fn(async () => undefined) };
  const svc = new ProviderAuthService({} as any, {} as any, audit, sessions, {} as any, {} as any, undefined, undefined);
  return { svc, sessions, audit };
}

describe('provider logout ownership (H-4)', () => {
  it('the owner revokes its own session and the audit row is written', async () => {
    const { svc, sessions, audit } = build();
    await expect(svc.logout({ session_id: 's1', user_id: 'a1', meta: { ip: '1.1.1.1' } })).resolves.toEqual({ ok: true });
    expect(sessions.model.updateOne).toHaveBeenCalledWith({ id: 's1' }, { status: 'revoked' });
    expect(audit.create).toHaveBeenCalledWith(expect.objectContaining({ provider_account_id: 'a1', action: 'auth.logout' }));
  });

  it('another provider cannot revoke the session: 403 and no write', async () => {
    const { svc, sessions, audit } = build();
    await expect(svc.logout({ session_id: 's1', user_id: 'someone-else', meta: {} })).rejects.toBeInstanceOf(ForbiddenException);
    expect(sessions.model.updateOne).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
  });

  it('an unknown session id still answers ok (no enumeration signal)', async () => {
    const { svc, sessions } = build();
    await expect(svc.logout({ session_id: 'nope', user_id: 'a1', meta: {} })).resolves.toEqual({ ok: true });
    expect(sessions.model.updateOne).toHaveBeenCalledWith({ id: 'nope' }, { status: 'revoked' });
  });
});
