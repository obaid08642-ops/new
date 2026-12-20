import * as fs from 'fs';
import * as path from 'path';
import { EGYPT_LOCATIONS_SEED } from '../seeds/egypt-locations.data';
import { EGYPT_VILLAGES_SEED } from '../seeds/egypt-villages.data';
import { EGYPT_DISTRICT_CANDIDATES } from '../seeds/egypt-district-candidates.data';
import { GULF_ADM1_SKELETONS } from '../seeds/gulf-skeletons.data';
import { SAUDI_LOCATIONS_SEED } from '../seeds/saudi-locations.data';
import { validateDerivedLocations } from './location-derivation-guard';
import {
  GEONAMES_ATTRIBUTION_AR,
  GEONAMES_ATTRIBUTION_EN,
  LOCATION_LAYER_PROVENANCE,
  OSM_ATTRIBUTION_EN,
} from './location-attribution';
import { LocationService } from '../location.service';
import { planImport, type ExistingRow, type Extract } from '../districts-plan';

/**
 * EG-6 derivation pack guard (2026-12-10): every derived layer is measured,
 * structurally clean (orphans/duplicates = 0), spot-checked where sources
 * historically went wrong, and licence-attributed. Counts are pinned to the
 * derivation reports; changing data means re-deriving and updating this spec
 * with the new report as evidence. The negative controls prove the guard
 * actually fails on an injected orphan/duplicate — a guard that cannot fail
 * is decoration.
 */
const regionOfCity = new Map(
  EGYPT_LOCATIONS_SEED.filter((l) => l.type === 'city').map((l) => [l.code, l.parent_code]),
);

describe('Egypt villages derived from GeoNames PPL (CC BY 4.0)', () => {
  it('pins the measured census: 3,970 derived, EG-11 official join leaves 1 held duplicate', () => {
    expect(EGYPT_VILLAGES_SEED).toHaveLength(3970);
    // EG-6 held 167 far rows; the EG-11 COD-AB join gave all 167 an official
    // parent. The one remaining hold is a same-name duplicate the official
    // join revealed (see egypt-parentage.spec.ts for the full census).
    expect(EGYPT_VILLAGES_SEED.filter((v) => v.parent_review === 'far_from_nearest_city')).toHaveLength(0);
    expect(EGYPT_VILLAGES_SEED.filter((v) => v.parent_review === 'duplicate_same_official_parent')).toHaveLength(1);
    expect(EGYPT_VILLAGES_SEED.filter((v) => v.parent_review === 'ok')).toHaveLength(3969);
    expect(new Set(EGYPT_VILLAGES_SEED.map((v) => v.governorate_code)).size).toBe(27);
  });

  it('orphans, wrong-type parents and same-parent duplicates are zero against the Egypt tree', () => {
    // Villages hang under a seed-city grouping inside their governorate;
    // since EG-11 that governorate (and the official adm2/adm3 stamp) comes
    // from the COD-AB point-in-polygon join where a polygon hit exists.
    // Seedable set is guard-clean; the single held duplicate (EG-11) is the
    // one violation, pinned in egypt-parentage.spec.ts.
    const violations = validateDerivedLocations(
      EGYPT_VILLAGES_SEED.filter((v) => v.parent_review === 'ok'),
      EGYPT_LOCATIONS_SEED,
      { sub_area: 'city' },
    );
    expect(violations).toEqual([]);
    for (const v of EGYPT_VILLAGES_SEED) {
      expect(regionOfCity.get(v.parent_code!)).toBe(v.governorate_code);
      expect(v.is_active).toBe(false);
      expect(v.code).toBe(`eg-gn-${v.geoname_id}`);
    }
  });

  it('spot checks: Qanater El-Khairia is Qalyubia; Helwan is not re-derived as a village', () => {
    const qanater = EGYPT_VILLAGES_SEED.filter((v) => v.name_ar === 'القناطر الخيرية');
    expect(qanater).toHaveLength(1);
    expect(qanater[0].governorate_code).toBe('eg-qal');
    // Helwan already exists as a Cairo district in the tree, so the
    // derivation excluded it (already-present), it is not duplicated here.
    expect(EGYPT_VILLAGES_SEED.some((v) => v.name_ar === 'حلوان')).toBe(false);
    expect(
      EGYPT_LOCATIONS_SEED.some(
        (l) => l.name_en === 'Helwan' && l.type === 'district' && l.parent_code === 'eg-cai-01',
      ),
    ).toBe(true);
  });
});

describe('Egypt district candidates from GeoNames PPLX (review queue, never seeded)', () => {
  it('pins the measured census: 370 candidates, 347 new, 23 existing-name matches', () => {
    expect(EGYPT_DISTRICT_CANDIDATES).toHaveLength(370);
    expect(EGYPT_DISTRICT_CANDIDATES.filter((c) => c.review_status === 'new_candidate')).toHaveLength(347);
    expect(EGYPT_DISTRICT_CANDIDATES.filter((c) => c.review_status === 'existing_name_match')).toHaveLength(23);
    expect(EGYPT_DISTRICT_CANDIDATES.every((c) => !c.is_active)).toBe(true);
  });

  it('orphans/duplicates are zero; Maadi is Cairo and Dokki is Giza, never the reverse', () => {
    expect(
      validateDerivedLocations(EGYPT_DISTRICT_CANDIDATES, EGYPT_LOCATIONS_SEED, { district: 'city' }),
    ).toEqual([]);
    const maadi = EGYPT_DISTRICT_CANDIDATES.find((c) => c.name_en === 'Maadi');
    expect(maadi?.governorate_code).toBe('eg-cai');
    const dokki = EGYPT_DISTRICT_CANDIDATES.find((c) => c.name_ar === 'الدقي');
    expect(dokki?.governorate_code).toBe('eg-giz');
    expect(dokki?.review_status).toBe('existing_name_match');
  });

  it('New Administrative Capital is a named GeoNames gap, present only via the QA-fixed tree', () => {
    expect(EGYPT_DISTRICT_CANDIDATES.some((c) => /Administrative Capital/.test(c.name_en))).toBe(false);
    expect(EGYPT_VILLAGES_SEED.some((v) => /Administrative Capital/.test(v.name_en))).toBe(false);
    expect(EGYPT_LOCATIONS_SEED.some((l) => l.name_en === 'New Administrative Capital')).toBe(true);
  });
});

describe('Gulf adm1 skeletons from GeoNames (launch-decision gaps, never seeded)', () => {
  it('adm1 counts match the official reference per country: AE 7, KW 6, QA 8, BH 4, OM 11', () => {
    const byCountry = (cc: string) => GULF_ADM1_SKELETONS.filter((s) => s.country === cc);
    expect(byCountry('ae')).toHaveLength(7);
    expect(byCountry('kw')).toHaveLength(6);
    expect(byCountry('qa')).toHaveLength(8);
    expect(byCountry('bh')).toHaveLength(4);
    expect(byCountry('om')).toHaveLength(11);
    expect(GULF_ADM1_SKELETONS).toHaveLength(36);
  });

  it('Arabic-name status is honest: 19 usable alternates, 16 suspect, 1 missing (Al Shahaniya)', () => {
    const byStatus = (s: string) => GULF_ADM1_SKELETONS.filter((x) => x.name_ar_status === s);
    expect(byStatus('geonames_alternate')).toHaveLength(19);
    expect(byStatus('suspect_non_arabic')).toHaveLength(16);
    expect(byStatus('missing')).toHaveLength(1);
    expect(byStatus('missing')[0].name_en).toBe('Al-Shahaniya');
    expect(new Set(GULF_ADM1_SKELETONS.map((s) => s.geoname_id)).size).toBe(36);
  });
});

describe('derivation guard negative controls', () => {
  const base = EGYPT_VILLAGES_SEED.slice(0, 5);
  it('fails on an injected orphan', () => {
    const rows = [...base, { ...base[0], code: 'eg-gn-999999001', name_ar: 'يتيمة', name_en: 'Orphan', parent_code: 'eg-nope-99' }];
    const violations = validateDerivedLocations(rows, EGYPT_LOCATIONS_SEED, { sub_area: 'city' });
    expect(violations).toContainEqual({ code: 'eg-gn-999999001', reason: 'orphan_parent' });
  });
  it('fails on an injected duplicate code and duplicate same-parent name', () => {
    const dupCode = validateDerivedLocations([...base, { ...base[0] }], EGYPT_LOCATIONS_SEED, { sub_area: 'city' });
    expect(dupCode.some((v) => v.reason === 'duplicate_code')).toBe(true);
    const dupName = validateDerivedLocations(
      [...base, { ...base[0], code: 'eg-gn-999999002' }],
      EGYPT_LOCATIONS_SEED,
      { sub_area: 'city' },
    );
    expect(dupName.some((v) => v.reason === 'duplicate_name_same_parent')).toBe(true);
  });
  it('fails on Arabic script in name_en and on a wrong-type parent', () => {
    const rows = [
      { ...base[0], code: 'eg-gn-999999003', name_en: 'قرية' },
      { ...base[1], code: 'eg-gn-999999004', name_ar: 'أخرى', name_en: 'Other', parent_code: 'eg-cai' },
    ];
    const violations = validateDerivedLocations(rows, EGYPT_LOCATIONS_SEED, { sub_area: 'city' });
    expect(violations).toContainEqual({ code: 'eg-gn-999999003', reason: 'arabic_in_name_en' });
    expect(violations).toContainEqual({ code: 'eg-gn-999999004', reason: 'parent_wrong_type' });
  });
});

describe('attribution is wired for every derived layer', () => {
  it('GeoNames CC BY and OSM ODbL strings exist in both languages where required', () => {
    expect(GEONAMES_ATTRIBUTION_EN).toContain('CC BY 4.0');
    expect(GEONAMES_ATTRIBUTION_AR).toContain('GeoNames');
    expect(OSM_ATTRIBUTION_EN).toContain('ODbL');
    const layers = LOCATION_LAYER_PROVENANCE.map((l) => l.layer);
    expect(layers).toEqual([
      'egypt-villages',
      'egypt-village-official-parentage',
      'egypt-manual-verified',
      'egypt-district-candidates',
      'gulf-adm1-skeletons',
      'saudi-osm-districts-extract',
      'egypt-official-core',
      'egypt-seed-tree',
    ]);
    for (const l of LOCATION_LAYER_PROVENANCE) {
      expect(l.licence).toBeTruthy();
      expect(l.attribution_en).toBeTruthy();
      expect(l.attribution_ar).toBeTruthy();
      expect(l.activation).toBeTruthy();
    }
  });
});

describe('flag-gated seeding: nothing Egypt is seeded by default', () => {
  const runSeed = async (env: Record<string, string | undefined>) => {
    const bulkWrite = jest.fn().mockResolvedValue({});
    const updateMany = jest.fn().mockReturnValue({ catch: () => Promise.resolve(null) });
    const service = new LocationService({ bulkWrite, updateMany } as any);
    const saved = { ...process.env };
    delete process.env.LOCATIONS_SEED_EGYPT;
    delete process.env.LOCATIONS_SEED_EGYPT_VILLAGES;
    delete process.env.MARKETS_INTERNAL_TEST;
    Object.assign(process.env, env);
    try {
      await service.seedInitialLocations();
    } finally {
      process.env = saved;
    }
    const codes: string[] = bulkWrite.mock.calls.flatMap(([ops]: any[]) =>
      ops.map((op: any) => op.updateOne.filter.code),
    );
    const sources = new Set(
      bulkWrite.mock.calls.flatMap(([ops]: any[]) =>
        ops.map((op: any) => op.updateOne.update.$setOnInsert.source).filter(Boolean),
      ),
    );
    return { codes, sources };
  };

  it('default boot seeds Saudi only — zero eg- rows', async () => {
    const { codes } = await runSeed({});
    expect(codes.length).toBe(SAUDI_LOCATIONS_SEED.length);
    expect(codes.some((c) => c.startsWith('eg'))).toBe(false);
  });

  it('LOCATIONS_SEED_EGYPT=yes adds the Egypt tree, source-stamped, villages still off', async () => {
    const { codes, sources } = await runSeed({ LOCATIONS_SEED_EGYPT: 'yes' });
    expect(codes.filter((c) => c.startsWith('eg'))).toHaveLength(EGYPT_LOCATIONS_SEED.length);
    expect(codes.some((c) => c.startsWith('eg-gn-'))).toBe(false);
    expect(sources.has('eg-location-tree-qa-2026-12-04')).toBe(true);
  });

  it('both flags add the 3,969 parentage-ok villages and hold the 1 duplicate', async () => {
    const { codes, sources } = await runSeed({
      LOCATIONS_SEED_EGYPT: 'yes',
      LOCATIONS_SEED_EGYPT_VILLAGES: 'yes',
    });
    expect(codes.filter((c) => c.startsWith('eg-gn-'))).toHaveLength(3969);
    expect(sources.has('geonames-eg-2026-12-10+cod-ab-egy-2026-12-10')).toBe(true);
  });

  it('villages flag alone (without Egypt) seeds nothing Egypt', async () => {
    const { codes } = await runSeed({ LOCATIONS_SEED_EGYPT_VILLAGES: 'yes' });
    expect(codes.some((c) => c.startsWith('eg'))).toBe(false);
  });
});

describe('Saudi OSM extract import path (own extract, dry-run, idempotent)', () => {
  const extract: Extract = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'data', 'districts-extract.v1.json'), 'utf8'),
  );
  const seedRows: ExistingRow[] = SAUDI_LOCATIONS_SEED.map((l) => ({
    code: l.code, name_ar: l.name_ar, name_en: l.name_en, type: l.type,
    parent_code: l.parent_code ?? null, coordinates: l.coordinates ?? null,
  }));

  it('extract census is the measured 159 new cities / 3,010 districts, every row OSM-sourced', () => {
    expect(extract.new_cities).toHaveLength(159);
    expect(extract.districts).toHaveLength(3010);
    expect(extract.districts.every((d) => d.source.startsWith('osm:'))).toBe(true);
    expect((extract.new_cities ?? []).every((c) => c.source.startsWith('osm:'))).toBe(true);
  });

  it('offline dry-run against the seed: 159 new cities, 490 centroid fills, 2,520 new districts, 0 rejected', () => {
    const plan = planImport(seedRows, extract);
    expect(plan.newCities).toHaveLength(159);
    expect(plan.fills).toHaveLength(490);
    expect(plan.inserts).toHaveLength(2520);
    expect(plan.cityFills).toHaveLength(119);
    expect(plan.rejected).toEqual([]);
  });

  it('is idempotent: planning again against the applied result adds nothing', () => {
    const first = planImport(seedRows, extract);
    const after: ExistingRow[] = seedRows
      .map((r) => {
        const fill = first.fills.find((f) => f.code === r.code) ?? first.cityFills.find((f) => f.code === r.code);
        return fill ? { ...r, coordinates: { lat: fill.lat, lng: fill.lng } } : r;
      })
      .concat(
        first.newCities.map((n) => ({
          code: n.code, name_ar: n.name_ar, name_en: n.name_en, type: 'city',
          parent_code: n.region_code, coordinates: { lat: n.lat, lng: n.lng },
        })),
        first.inserts.map((i) => ({
          code: i.code, name_ar: i.name_ar, name_en: i.name_en, type: 'district',
          parent_code: i.city_code, coordinates: { lat: i.lat, lng: i.lng },
        })),
      );
    const second = planImport(after, extract);
    expect(second.newCities).toEqual([]);
    expect(second.fills).toEqual([]);
    expect(second.inserts).toEqual([]);
    expect(second.cityFills).toEqual([]);
    expect(second.rejected).toEqual([]);
  });
});
