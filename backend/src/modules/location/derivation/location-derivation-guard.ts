/**
 * EG-6 structural guard for derived location layers: pure, no I/O, so the
 * spec can prove it both ways — clean on the real packs, and failing on an
 * injected orphan / duplicate (negative control). A layer that cannot pass
 * this guard must never be seeded, whatever its source claims.
 */
export interface GuardRow {
  code: string;
  name_ar: string;
  name_en: string;
  type: string;
  parent_code?: string | null;
  coordinates?: { lat: number; lng: number };
}

export interface GuardViolation {
  code: string;
  reason:
    | 'duplicate_code'
    | 'orphan_parent'
    | 'parent_wrong_type'
    | 'duplicate_name_same_parent'
    | 'arabic_in_name_en'
    | 'missing_name'
    | 'invalid_coordinates';
}

/**
 * Validate `rows` against `known` (rows already trusted, e.g. the Egypt
 * seed tree the villages hang under) plus the rows themselves.
 * `expectedParent` maps a row type to the parent type it must hang under;
 * types absent from the map (e.g. country) need no parent.
 */
export function validateDerivedLocations(
  rows: GuardRow[],
  known: GuardRow[],
  expectedParent: Record<string, string>,
): GuardViolation[] {
  const violations: GuardViolation[] = [];
  const byCode = new Map<string, GuardRow>();
  for (const r of known) byCode.set(r.code, r);
  for (const r of rows) {
    if (byCode.has(r.code)) violations.push({ code: r.code, reason: 'duplicate_code' });
    else byCode.set(r.code, r);
  }
  const nameKeys = new Set<string>();
  for (const r of rows) {
    if (!r.name_ar?.trim() || !r.name_en?.trim()) {
      violations.push({ code: r.code, reason: 'missing_name' });
      continue;
    }
    if (/[\u0600-\u06FF]/.test(r.name_en)) {
      violations.push({ code: r.code, reason: 'arabic_in_name_en' });
    }
    if (
      r.coordinates &&
      (!Number.isFinite(r.coordinates.lat) ||
        !Number.isFinite(r.coordinates.lng) ||
        Math.abs(r.coordinates.lat) > 90 ||
        Math.abs(r.coordinates.lng) > 180)
    ) {
      violations.push({ code: r.code, reason: 'invalid_coordinates' });
    }
    const wantParent = expectedParent[r.type];
    if (wantParent) {
      const parent = r.parent_code ? byCode.get(r.parent_code) : undefined;
      if (!parent) violations.push({ code: r.code, reason: 'orphan_parent' });
      else if (parent.type !== wantParent) {
        violations.push({ code: r.code, reason: 'parent_wrong_type' });
      }
    }
    for (const key of [
      `${r.parent_code}|ar|${r.name_ar.trim()}`,
      `${r.parent_code}|en|${r.name_en.trim().toLowerCase()}`,
    ]) {
      if (nameKeys.has(key)) {
        violations.push({ code: r.code, reason: 'duplicate_name_same_parent' });
      } else nameKeys.add(key);
    }
  }
  return violations;
}
