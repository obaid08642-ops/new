import { BansService } from './bans.service';

/** ADMIN F-6: unban is type-scoped; re-banning an active (type, value) refreshes instead of stacking. */
function serviceFor(repo: any) {
  const service: any = Object.create(BansService.prototype);
  service.banModel = repo;
  service.activeBans = new Set<string>();
  return service as BansService;
}

function repoFor(overrides: any = {}) {
  return {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: 'ban-1' }),
    updateOne: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({}),
    ...overrides,
  };
}

describe('BansService (ADMIN F-6)', () => {
  it('unban filters by type AND value, so an ip unban cannot lift a device ban with the same value', async () => {
    const repo = repoFor();
    const svc = serviceFor(repo);
    await svc.unban('ip', '203.0.113.7');
    expect(repo.updateMany).toHaveBeenCalledWith({ type: 'ip', value: '203.0.113.7' }, { $set: { is_active: false } });
  });

  it('re-banning an already-active (type, value) refreshes the row instead of stacking a duplicate', async () => {
    const existing = { _id: 'mongo-1', type: 'device', value: 'dev-9', is_active: true };
    const repo = repoFor({ findOne: jest.fn().mockResolvedValue(existing) });
    const svc = serviceFor(repo);
    await svc.ban('admin-1', 'device', 'dev-9', 'second offence', undefined);
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.updateOne).toHaveBeenCalledWith(
      { _id: 'mongo-1' },
      { $set: { reason: 'second offence', banned_by_admin_id: 'admin-1', expires_at: undefined } },
    );
  });

  it('a first ban creates the row', async () => {
    const repo = repoFor();
    const svc = serviceFor(repo);
    await svc.ban('admin-1', 'ip', '198.51.100.3', 'spam', undefined);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'ip', value: '198.51.100.3', reason: 'spam' }));
  });
});
