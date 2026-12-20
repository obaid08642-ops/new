import { BadRequestException, HttpException } from '@nestjs/common';
import { FamilyService } from './family.service';

/**
 * F-09: the family invite code was Math.random() over 6 base-36 chars and
 * POST /family/join was unthrottled — an invite code was brute-forceable.
 * Pins: (1) crypto-strength 10-char codes over an unambiguous alphabet;
 * (2) a per-user lockout after 10 failed joins inside 15 minutes, checked
 * before any code lookup; (3) failed joins increment the counter;
 * (4) a successful join clears it.
 */
function build(attemptsDoc?: any) {
  const store = new Map<string, any>();
  if (attemptsDoc) store.set(attemptsDoc.user_id, { ...attemptsDoc });
  const coll = {
    findOne: jest.fn(async (q: any) => store.get(q.user_id) ?? null),
    updateOne: jest.fn(async (q: any, u: any) => {
      const cur = store.get(q.user_id) ?? { user_id: q.user_id };
      if (u.$inc) cur.fails = (cur.fails ?? 0) + u.$inc.fails;
      if (u.$set) Object.assign(cur, u.$set);
      store.set(q.user_id, cur);
      return { matchedCount: 1 };
    }),
    deleteOne: jest.fn(async (q: any) => { store.delete(q.user_id); return { deletedCount: 1 }; }),
  };
  const connection: any = { db: { collection: jest.fn(() => coll) }, model: jest.fn() };
  const group = {
    id: 'grp-1', owner_id: 'owner-1', invite_code: 'GOODCODE1',
    invite_expires_at: new Date(Date.now() + 3600_000), members: [] as any[],
  };
  const groupM: any = {
    findOne: jest.fn((q: any) => ({ lean: async () => (q.invite_code === 'GOODCODE1' ? group : null) })),
    updateOne: jest.fn(async () => ({ matchedCount: 1 })),
  };
  const svc = new FamilyService(connection, groupM, {} as any, {} as any);
  return { svc, store, groupM, coll };
}

describe('family join hardening (F-09)', () => {
  it('generates 10-char crypto codes from the unambiguous alphabet', () => {
    const { svc } = build();
    const code = (svc as any).generateInviteCode();
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/);
  });

  it('locks out a user with 10 recent failures before any code lookup', async () => {
    const { svc, groupM } = build({ user_id: 'u1', fails: 10, window_start: new Date() });
    const err: any = await svc.joinGroup('u1', 'GOODCODE1').catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(groupM.updateOne).not.toHaveBeenCalled();
  });

  it('an expired failure window does not lock the user out', async () => {
    const { svc } = build({ user_id: 'u1', fails: 10, window_start: new Date(Date.now() - 16 * 60 * 1000) });
    await expect(svc.joinGroup('u1', 'GOODCODE1')).resolves.toEqual({ ok: true, group_id: 'grp-1' });
  });

  it('a failed join increments the counter', async () => {
    const { svc, store } = build();
    await expect(svc.joinGroup('u2', 'WRONGCODE')).rejects.toBeInstanceOf(BadRequestException);
    expect(store.get('u2')?.fails).toBe(1);
  });

  it('a successful join clears the counter', async () => {
    const { svc, store } = build({ user_id: 'u3', fails: 3, window_start: new Date() });
    await expect(svc.joinGroup('u3', 'GOODCODE1')).resolves.toEqual({ ok: true, group_id: 'grp-1' });
    expect(store.has('u3')).toBe(false);
  });
});
