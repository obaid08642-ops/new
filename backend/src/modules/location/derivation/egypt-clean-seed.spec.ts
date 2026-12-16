import {
  composeEgyptCleanSeed,
  EGYPT_CLEAN_SEED_SOURCE,
} from '../seeds/egypt-clean-seed';
import { EGYPT_LOCATIONS_SEED } from '../seeds/egypt-locations.data';

/**
 * Phase 1 item 16 cutover census. Reference counts (comparison only,
 * never inputs): the unlicensed QA-fixed staged tree is
 * 27 regions / 258 cities / 497 districts / 2,613 sub_areas; the other
 * product's measured tree is 27 / 266 / 678 / 4,770. The clean seed must
 * stand on original sources (CAPMAS directory + COD-AB CC BY-IGO +
 * GeoNames CC BY 4.0) with every hold counted, Egypt draft (all rows
 * inactive), and no code inherited from the QA-fixed tree below region
 * level.
 */
describe('egypt clean seed composition', () => {
  const { rows, census } = composeEgyptCleanSeed();
  const byCode = new Map(rows.map((r) => [r.code, r]));

  it('census is pinned and every hold is counted', () => {
    expect(census.regions).toBe(27);
    expect(census.cities).toBe(367);
    expect(census.en_unverified_cities).toBe(238);
    expect(census.districts).toBe(370);
    expect(census.sub_areas).toBe(3936);
    expect(census.total).toBe(4701);
    expect(census.villages_held_parent_review).toBe(1);
    expect(census.villages_held_unresolved_official_unit).toBe(33);
    expect(census.districts_held_duplicate_name_under_parent).toBe(0);
    expect(census.districts_held_no_official_unit_in_governorate).toBe(0);
    expect(census.total).toBe(
      census.country + census.regions + census.cities +
        census.districts + census.sub_areas,
    );
    expect(census.sub_areas + census.villages_held_parent_review +
      census.villages_held_unresolved_official_unit).toBe(3970);
    expect(census.districts +
      census.districts_held_duplicate_name_under_parent +
      census.districts_held_no_official_unit_in_governorate).toBe(370);
  });

  it('is draft: every row inactive, source names all three layers', () => {
    expect(rows.every((r) => r.is_active === false)).toBe(true);
    expect(EGYPT_CLEAN_SEED_SOURCE).toContain('capmas-directory-2023-01');
    expect(EGYPT_CLEAN_SEED_SOURCE).toContain('cod-ab-egy');
    expect(EGYPT_CLEAN_SEED_SOURCE).toContain('geonames-eg');
  });

  it('structure: unique codes, parents resolve, levels never skip', () => {
    expect(byCode.size).toBe(rows.length);
    const parentType: Record<string, string | null> = {
      country: null, region: 'country', city: 'region',
      district: 'city', sub_area: 'city',
    };
    for (const row of rows) {
      if (row.type === 'country') {
        expect(row.parent_code).toBeNull();
        continue;
      }
      const parent = byCode.get(row.parent_code as string);
      expect(parent).toBeDefined();
      expect(parent?.type).toBe(parentType[row.type]);
    }
  });

  it('inherits no QA-fixed tree code below region level', () => {
    const oldCodes = new Set(
      EGYPT_LOCATIONS_SEED.filter((r) => r.type !== 'country' && r.type !== 'region')
        .map((r) => r.code),
    );
    const inherited = rows.filter((r) => oldCodes.has(r.code));
    expect(inherited).toEqual([]);
  });

  it('spot checks: Helwan is a Cairo city; villages sit under official units', () => {
    const helwan = rows.find((r) => r.type === 'city' && r.name_ar === 'حلوان');
    expect(helwan?.parent_code).toBe('eg-cai');
    const village = rows.find((r) => r.source_layer === 'geonames-village-codab-parentage');
    expect(village?.parent_code).toMatch(/^eg-adm2-\d{4}$/);
    const district = rows.find((r) => r.source_layer === 'geonames-district-candidate');
    expect(district?.parent_code).toMatch(/^eg-adm2-\d{4}$/);
    expect(district?.parent_distance_km).toBeGreaterThanOrEqual(0);
  });
});
