/** H-16: only the admin who started an impersonation session may revoke it. */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AdminImpersonationController } from './admin-impersonation.controller';

function build() {
  const session: any = { id: 'imp_1', target_user_id: 'u9', impersonator_id: 'admin-1', status: 'active' };
  const coll = {
    findOne: jest.fn(async (q: any) => (q.id === 'imp_1' ? session : null)),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
  const conn: any = { collection: jest.fn(() => coll) };
  const audit: any = { write: jest.fn(async () => undefined) };
  const ctl = new AdminImpersonationController(conn, {} as any, audit);
  return { ctl, coll, audit };
}

const body: any = { reason: 'support case closed' };

describe('impersonation revoke ownership (H-16)', () => {
  it('the starting admin revokes the session', async () => {
    const { ctl, coll, audit } = build();
    await expect(ctl.revoke('imp_1', { id: 'admin-1' }, body)).resolves.toMatchObject({ ok: true, status: 'revoked' });
    expect(coll.updateOne).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'impersonation_revoke' }));
  });

  it('another admin holding user.impersonate gets 403 and nothing is written', async () => {
    const { ctl, coll, audit } = build();
    await expect(ctl.revoke('imp_1', { id: 'admin-2' }, body)).rejects.toBeInstanceOf(ForbiddenException);
    expect(coll.updateOne).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('an unknown session id is a 400, as before', async () => {
    const { ctl } = build();
    await expect(ctl.revoke('imp_nope', { id: 'admin-1' }, body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
