import { EGYPT_LOCATIONS_SEED } from '../seeds/egypt-locations.data';
import { EGYPT_VILLAGES_SEED } from '../seeds/egypt-villages.data';
import { EGYPT_MANUAL_VERIFIED } from '../seeds/egypt-manual-verified.data';
import { validateDerivedLocations } from './location-derivation-guard';
import {
  CodAbIndex,
  geometryContains,
  resolveVillageParentage,
  type CodAbFeature,
  type SeedCity,
} from './egypt-parentage-join';
import { COD_AB_ATTRIBUTION_AR, COD_AB_ATTRIBUTION_EN, LOCATION_LAYER_PROVENANCE } from './location-attribution';

/**
 * EG-11 guard: official COD-AB/CAPMAS parentage for Egypt villages +
 * the manually verified New Administrative Capital row.
 *
 * Two halves, both required:
 * 1. Fixture tests of the join logic itself (point-in-polygon incl. holes
 *    and multipolygons, city/Center matching, governorate correction, and
 *    the negative controls: no hit / multi hit / unmapped adm1 must leave
 *    the EG-6 stamp — and its hold — exactly untouched).
 * 2. The measured census of the real join (parentage-report.json, COD-AB
 *    retrieved 2026-12-10) pinned against the shipped data, so a silent
 *    data change without a new report fails here.
 */

const square = (x0: number, y0: number, x1: number, y1: number) => [
  [x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0],
] as [number, number][];

const adm2Feature = (name: string, adm1 = 'Monufia', pcode = 'EGY.011.001'): CodAbFeature => ({
  properties: {
    adm1_pcode: 'EGY.011', adm1_name: adm1,
    adm2_pcode: pcode, adm2_name: name, adm2_srcid: '1701',
  },
  geometry: { type: 'MultiPolygon', coordinates: [[square(30, 30, 31, 31)]] },
});

const cities: SeedCity[] = [
  { code: 'eg-mnf-01', name_en: 'Shibin El Kom', parent_code: 'eg-mnf', coordinates: { lat: 30.55, lng: 31.01 } },
  { code: 'eg-mnf-02', name_en: 'Shibin El Kom Center', parent_code: 'eg-mnf', coordinates: { lat: 30.55, lng: 31.01 } },
  { code: 'eg-mnf-03', name_en: 'Menouf', parent_code: 'eg-mnf', coordinates: { lat: 30.47, lng: 30.93 } },
];

const village = {
  code: 'eg-gn-1', parent_code: 'eg-ghr-05', governorate_code: 'eg-ghr',
  parent_distance_km: 71.8, parent_review: 'far_from_nearest_city',
  coordinates: { lat: 30.5, lng: 30.5 },
};

describe('COD-AB point-in-polygon (fixtures)', () => {
  it('inside / outside / hole / multipolygon second part', () => {
    const withHole = {
      type: 'Polygon',
      coordinates: [square(0, 0, 10, 10), square(4, 4, 6, 6)],
    };
    expect(geometryContains(withHole, 2, 2)).toBe(true);
    expect(geometryContains(withHole, 5, 5)).toBe(false); // in the hole
    expect(geometryContains(withHole, 20, 2)).toBe(false);
    const multi = {
      type: 'MultiPolygon',
      coordinates: [[square(0, 0, 1, 1)], [square(5, 5, 6, 6)]],
    };
    expect(geometryContains(multi, 5.5, 5.5)).toBe(true);
    expect(geometryContains(multi, 3, 3)).toBe(false);
  });

  it('index lookup returns every containing unit, so overlaps are visible', () => {
    const idx = new CodAbIndex([adm2Feature('Shibin El Kom'), adm2Feature('Overlap', 'Monufia', 'EGY.011.099')]);
    expect(idx.lookup(30.5, 30.5)).toHaveLength(2);
    expect(idx.lookup(35, 35)).toHaveLength(0);
  });
});

describe('resolveVillageParentage (fixtures)', () => {
  const hit = (name: string, adm1 = 'Monufia') => [adm2Feature(name, adm1).properties];

  it('plain adm2 name matches the Center row, corrects governorate, unholds the far row', () => {
    const r = resolveVillageParentage(village, hit('Shibin El Kom'), [], cities);
    expect(r.outcome).toBe('official_adm2_city_match');
    expect(r.parent_code).toBe('eg-mnf-02'); // مركز row, not the city row
    expect(r.governorate_code).toBe('eg-mnf');
    expect(r.geonames_governorate_code).toBe('eg-ghr'); // correction preserved
    expect(r.parent_method).toBe('cod_ab_adm2_point_in_polygon');
    expect(r.parent_review).toBe('ok');
    expect(r.official_adm2_pcode).toBe('EGY.011.001');
    expect(r.official_adm2_srcid).toBe('1701');
  });

  it('Kesm-prefixed adm2 matches the plain city row, not the Center', () => {
    const r = resolveVillageParentage(village, hit('Kesm Shibin El Kom'), [], cities);
    expect(r.parent_code).toBe('eg-mnf-01');
    expect(r.parent_grouping).toBe('official_adm2_city_match');
  });

  it('unmatched adm2 name groups under nearest city in the OFFICIAL governorate', () => {
    const r = resolveVillageParentage(village, hit('Zemam Out'), [], cities);
    expect(r.outcome).toBe('official_nearest_city_grouping');
    expect(r.parent_grouping).toBe('nearest_city_in_official_governorate');
    expect(cities.some((c) => c.code === r.parent_code)).toBe(true);
    expect(r.official_adm2_name).toBe('Zemam Out'); // official stamp still exact
  });

  it('adm3 stamp is carried only on an exactly-one adm3 hit', () => {
    const adm3 = [{
      adm1_pcode: 'EGY.011', adm1_name: 'Monufia',
      adm3_pcode: 'EGY.011.001.001', adm3_name: 'قريه', adm3_srcid: '170101',
    }];
    expect(resolveVillageParentage(village, hit('Menouf'), adm3, cities).official_adm3_srcid).toBe('170101');
    expect(resolveVillageParentage(village, hit('Menouf'), [...adm3, ...adm3], cities).official_adm3_pcode).toBeUndefined();
  });

  it('negative controls: no hit, multi hit and unmapped adm1 leave EG-6 stamp and hold untouched', () => {
    for (const [hits, outcome] of [
      [[], 'no_polygon_hit'],
      [[...hit('Menouf'), ...hit('Menouf')], 'multiple_polygon_hits'],
      [hit('Somewhere', "Hala'ib Triangle"), 'unmapped_adm1'],
    ] as const) {
      const r = resolveVillageParentage(village, [...hits], [], cities);
      expect(r.outcome).toBe(outcome);
      expect(r.parent_code).toBe(village.parent_code);
      expect(r.governorate_code).toBe(village.governorate_code);
      expect(r.parent_method).toBe('nearest_city_same_governorate');
      expect(r.parent_review).toBe('far_from_nearest_city'); // hold preserved, never guessed away
      expect(r.official_adm2_pcode).toBeUndefined();
    }
  });
});

describe('EG-11 real join census (parentage-report.json, retrieved 2026-12-10)', () => {
  const official = EGYPT_VILLAGES_SEED.filter((v) => v.parent_method === 'cod_ab_adm2_point_in_polygon');
  const noJoin = EGYPT_VILLAGES_SEED.filter((v) => v.parent_method === 'nearest_city_same_governorate');

  it('3,955 of 3,970 villages carry official adm2+adm3 parentage; 15 keep the EG-6 stamp', () => {
    expect(official).toHaveLength(3955);
    expect(noJoin).toHaveLength(15);
    for (const v of official) {
      expect(v.official_adm1_pcode).toMatch(/^EGY\.\d{3}$/);
      expect(v.official_adm2_pcode).toMatch(/^EGY\.\d{3}\.\d{3}$/);
      expect(v.official_adm2_srcid).toBeTruthy();
      expect(v.official_adm3_pcode).toMatch(/^EGY\.\d{3}\.\d{3}\.\d{3}$/);
      expect(v.official_adm3_name_ar).toBeTruthy();
      // adm3 must sit inside the stamped adm2 (join consistency)
      expect(v.official_adm3_pcode!.startsWith(v.official_adm2_pcode!)).toBe(true);
    }
    for (const v of noJoin) {
      expect(v.official_adm2_pcode).toBeUndefined();
      expect(v.parent_grouping).toBe('nearest_city_same_governorate');
      // All 15 were parent_review='ok' under EG-6 (coastal/border points
      // outside every COD-AB polygon); none is silently re-parented.
      expect(v.parent_review).toBe('ok');
    }
    expect(noJoin.map((v) => v.code).sort()).toEqual([
      'eg-gn-346073', 'eg-gn-346110', 'eg-gn-347702', 'eg-gn-353704', 'eg-gn-353705',
      'eg-gn-359600', 'eg-gn-359625', 'eg-gn-360744', 'eg-gn-410805', 'eg-gn-410806',
      'eg-gn-410808', 'eg-gn-415576', 'eg-gn-419310', 'eg-gn-419316', 'eg-gn-8623013',
    ]);
  });

  it('grouping split, governorate corrections and holds match the measured report', () => {
    expect(official.filter((v) => v.parent_grouping === 'official_adm2_city_match')).toHaveLength(1197);
    expect(official.filter((v) => v.parent_grouping === 'nearest_city_in_official_governorate')).toHaveLength(2758);
    expect(official.filter((v) => v.official_adm2_name === 'Zemam Out')).toHaveLength(3);
    const corrected = EGYPT_VILLAGES_SEED.filter((v) => v.geonames_governorate_code);
    expect(corrected).toHaveLength(229);
    // Largest class: Luxor villages GeoNames still codes as Qena (pre-2009 split).
    expect(corrected.filter((v) => v.geonames_governorate_code === 'eg-qen' && v.governorate_code === 'eg-lux')).toHaveLength(61);
    // All 167 EG-6 far holds received an official parent; the only remaining
    // hold is the same-name duplicate the join revealed (~50 m apart in
    // GeoNames, one village, two governorate assignments).
    const held = EGYPT_VILLAGES_SEED.filter((v) => v.parent_review !== 'ok');
    expect(held.map((v) => v.code)).toEqual(['eg-gn-8199977']);
    expect(held[0].parent_review).toBe('duplicate_same_official_parent');
    expect(held[0].name_ar).toBe('منشاة رملو');
  });

  it('grouping parent always sits in the (official) governorate; guard is clean', () => {
    const regionOfCity = new Map(
      EGYPT_LOCATIONS_SEED.filter((l) => l.type === 'city').map((l) => [l.code, l.parent_code]),
    );
    for (const v of EGYPT_VILLAGES_SEED) {
      expect(regionOfCity.get(v.parent_code!)).toBe(v.governorate_code);
    }
    // Guard is clean on the seedable set; the one held duplicate is exactly
    // the violation it exists to catch, which is why it is held, not seeded.
    const seedable = EGYPT_VILLAGES_SEED.filter((v) => v.parent_review === 'ok');
    expect(validateDerivedLocations(seedable, EGYPT_LOCATIONS_SEED, { sub_area: 'city' })).toEqual([]);
    expect(validateDerivedLocations(EGYPT_VILLAGES_SEED, EGYPT_LOCATIONS_SEED, { sub_area: 'city' })).toEqual([
      { code: 'eg-gn-8199977', reason: 'duplicate_name_same_parent' },
    ]);
  });

  it('COD-AB CC BY-IGO attribution is wired', () => {
    expect(COD_AB_ATTRIBUTION_EN).toContain('CC BY-IGO');
    expect(COD_AB_ATTRIBUTION_EN).toContain('CAPMAS');
    expect(COD_AB_ATTRIBUTION_AR).toContain('CAPMAS');
    const layer = LOCATION_LAYER_PROVENANCE.find((l) => l.layer === 'egypt-village-official-parentage');
    expect(layer?.licence).toBe('CC BY-IGO');
  });
});

describe('New Administrative Capital manual verified row', () => {
  it('tree row eg-cai-02 matches the verified record exactly (no double-seed)', () => {
    expect(EGYPT_MANUAL_VERIFIED).toHaveLength(1);
    const verified = EGYPT_MANUAL_VERIFIED[0];
    const treeRows = EGYPT_LOCATIONS_SEED.filter((l) => l.code === verified.code);
    expect(treeRows).toHaveLength(1);
    const tree = treeRows[0];
    expect(tree.name_ar).toBe(verified.name_ar);
    expect(tree.name_en).toBe(verified.name_en);
    expect(tree.type).toBe('city');
    expect(tree.parent_code).toBe('eg-cai'); // Cairo governorate
    expect(tree.coordinates).toEqual({ lat: 30.02194, lng: 31.755 });
    expect(tree.aliases).toEqual(expect.arrayContaining(['العاصمة الجديدة', 'The New Capital']));
    // Cited, not asserted: every leg of the verification names its source.
    expect(verified.verification.name_source).toContain('acud.eg');
    expect(verified.verification.parentage_source).toContain('Britannica');
    expect(verified.verification.cod_ab_check).toContain('EGY.001.047');
    // Still absent from the derived layers — manual row is the only source.
    expect(EGYPT_VILLAGES_SEED.some((v) => /Administrative Capital/.test(v.name_en))).toBe(false);
  });
});
