/**
 * `family_members` is a raw collection with no schema, and until now no index defined anywhere in code (D-6), while the
 * ordering booking path reads it by `{ id, $or: [{ owner_id }, { user_id }, { patient_id }] }` on every insured booking.
 * These ensures give it the indexes its reads need, following the invoice-key pattern (billing/invoice-key.ts): the unique
 * id index is built only when no two members share an id (Mongo would refuse to build it otherwise, and a deploy must
 * never break on dirty data); the owner/user lookup indexes are not unique and are always ensured. Nothing here throws.
 */
export const FAMILY_MEMBER_ID_INDEX = 'family_member_id_unique';
export const FAMILY_MEMBER_OWNER_INDEX = 'family_member_owner';
export const FAMILY_MEMBER_USER_INDEX = 'family_member_user';
/** Only rows that carry a string id take part in the unique index (legacy rows without one stay outside it). */
export const FAMILY_MEMBER_ID_FILTER = { id: { $type: 'string' } };

type Db = { collection(name: string): any };

/** Counts only: how many member ids are shared by more than one row, and how many rows are extra. */
export async function countFamilyMemberIdDuplicates(db: Db): Promise<{ groups: number; extra_rows: number }> {
  const rows: Array<{ n: number }> = await db.collection('family_members').aggregate([
    { $match: FAMILY_MEMBER_ID_FILTER },
    { $group: { _id: '$id', n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
  ], { allowDiskUse: true }).toArray();
  return { groups: rows.length, extra_rows: rows.reduce((s, r) => s + (r.n - 1), 0) };
}

export async function familyMemberIdIndexPresent(db: Db): Promise<boolean> {
  try {
    const idx: Array<{ name?: string }> = await db.collection('family_members').listIndexes().toArray();
    return idx.some((i) => i.name === FAMILY_MEMBER_ID_INDEX);
  } catch { return false; }
}

export type FamilyIndexResult = 'created' | 'present' | 'duplicates' | 'failed';

/** Ensures the family_members indexes; the unique id index is skipped (with a warning) while duplicate ids exist. */
export async function ensureFamilyMemberIndexes(db: Db, warn: (msg: string) => void = () => undefined): Promise<FamilyIndexResult> {
  const members = db.collection('family_members');
  try {
    await members.createIndex({ owner_id: 1 }, { name: FAMILY_MEMBER_OWNER_INDEX });
    await members.createIndex({ user_id: 1 }, { name: FAMILY_MEMBER_USER_INDEX });
  } catch (e: any) {
    warn(`ordering: the family_members lookup indexes could not be built: ${e?.message}`);
  }
  try {
    // the index already exists (every start after the first): nothing to check, and no scan of the members
    if (await familyMemberIdIndexPresent(db)) return 'present';
    const dup = await countFamilyMemberIdDuplicates(db);
    if (dup.groups > 0) {
      warn(`ordering: ${dup.groups} family member ids are shared by ${dup.extra_rows} extra rows: the unique index ${FAMILY_MEMBER_ID_INDEX} was not built; resolve the duplicates first`);
      return 'duplicates';
    }
    await members.createIndex({ id: 1 }, { unique: true, name: FAMILY_MEMBER_ID_INDEX, partialFilterExpression: FAMILY_MEMBER_ID_FILTER });
    return 'created';
  } catch (e: any) {
    warn(`ordering: the unique index ${FAMILY_MEMBER_ID_INDEX} could not be built: ${e?.message}`);
    return 'failed';
  }
}
