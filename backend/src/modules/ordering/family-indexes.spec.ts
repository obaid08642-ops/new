import {
  FAMILY_MEMBER_ID_FILTER,
  FAMILY_MEMBER_ID_INDEX,
  FAMILY_MEMBER_OWNER_INDEX,
  FAMILY_MEMBER_USER_INDEX,
  countFamilyMemberIdDuplicates,
  ensureFamilyMemberIndexes,
} from './family-indexes';

function dbWith(groups: Array<{ n: number }>, createIndex: any = jest.fn().mockResolvedValue('ok')) {
  const members = { aggregate: jest.fn(() => ({ toArray: async () => groups })), createIndex };
  return { db: { collection: (n: string) => (n === 'family_members' ? members : undefined) }, members };
}

describe('family_members indexes (D-6): the booking-path collection had none in code', () => {
  it('builds the owner/user lookup indexes and the unique id index when no id is shared', async () => {
    const { db, members } = dbWith([]);
    expect(await ensureFamilyMemberIndexes(db)).toBe('created');
    expect(members.createIndex).toHaveBeenCalledWith({ owner_id: 1 }, { name: FAMILY_MEMBER_OWNER_INDEX });
    expect(members.createIndex).toHaveBeenCalledWith({ user_id: 1 }, { name: FAMILY_MEMBER_USER_INDEX });
    expect(members.createIndex).toHaveBeenCalledWith({ id: 1 }, { unique: true, name: FAMILY_MEMBER_ID_INDEX, partialFilterExpression: FAMILY_MEMBER_ID_FILTER });
    expect(FAMILY_MEMBER_ID_FILTER).toEqual({ id: { $type: 'string' } }); // legacy rows without a string id stay outside the unique index
  });

  it('when the unique index already exists it does NOT scan the members at all', async () => {
    const { db, members } = dbWith([{ n: 2 }]);
    (members as any).listIndexes = () => ({ toArray: async () => [{ name: FAMILY_MEMBER_ID_INDEX }] });
    expect(await ensureFamilyMemberIndexes(db)).toBe('present');
    expect(members.aggregate).not.toHaveBeenCalled();
    expect(members.createIndex).not.toHaveBeenCalledWith({ id: 1 }, expect.anything());
  });

  it('is NOT built while an id is shared (it says so, nothing breaks); the lookup indexes still land', async () => {
    const { db, members } = dbWith([{ n: 2 }, { n: 3 }]);
    const warn = jest.fn();
    expect(await ensureFamilyMemberIndexes(db, warn)).toBe('duplicates');
    expect(members.createIndex).not.toHaveBeenCalledWith({ id: 1 }, expect.anything());
    expect(members.createIndex).toHaveBeenCalledWith({ owner_id: 1 }, { name: FAMILY_MEMBER_OWNER_INDEX });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('2 family member ids are shared by 3 extra rows'));
    expect(await countFamilyMemberIdDuplicates(db)).toEqual({ groups: 2, extra_rows: 3 });
  });

  it('a build failure is reported, never thrown', async () => {
    const { db } = dbWith([], jest.fn().mockRejectedValue(new Error('not authorized')));
    const warn = jest.fn();
    expect(await ensureFamilyMemberIndexes(db, warn)).toBe('failed');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not authorized'));
  });
});
