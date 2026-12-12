import {
  EGYPT_OFFICIAL_ADM2_UNITS,
  EGYPT_OFFICIAL_GOVERNORATES,
} from '../seeds/egypt-official.data';
import { validateDerivedLocations } from './location-derivation-guard';

/**
 * Item 16 clean-derivation guard (2026-12-12): the official Egypt core
 * (27 governorates + qism/markaz units) derived from CAPMAS Jan-2023 +
 * OCHA COD-AB (CC BY-IGO) + GeoNames (CC BY 4.0) — never from the
 * QA-fixed seed tree or any other product's file. Counts are pinned to
 * the derivation report (scripts/geo/derive-egypt-official.mjs);
 * changing data means re-deriving and updating this spec with the new
 * report as evidence. Held units (no sourced English name) and
 * COD-AB-only units are counted in the report, not shipped here.
 */
describe('Egypt official governorates (CAPMAS + COD-AB + GeoNames)', () => {
  it('pins the measured census: 27 governorates, Hala\'ib excluded', () => {
    expect(EGYPT_OFFICIAL_GOVERNORATES).toHaveLength(27);
    expect(new Set(EGYPT_OFFICIAL_GOVERNORATES.map((g) => g.region_code)).size).toBe(27);
    expect(new Set(EGYPT_OFFICIAL_GOVERNORATES.map((g) => g.capmas_code)).size).toBe(27);
    expect(EGYPT_OFFICIAL_GOVERNORATES.some((g) => /Hala/.test(g.name_en))).toBe(false);
    for (const g of EGYPT_OFFICIAL_GOVERNORATES) {
      expect(g.code).toBe(`eg-adm1-${g.capmas_code}`);
      expect(g.is_active).toBe(false);
      expect(g.name_ar.trim().length).toBeGreaterThan(0);
      expect(g.name_en).not.toMatch(/[\u0600-\u06FF]/);
      expect(g.coordinates.lat).toBeGreaterThan(21);
      expect(g.coordinates.lat).toBeLessThan(32.5);
      expect(g.coordinates.lng).toBeGreaterThan(24);
      expect(g.coordinates.lng).toBeLessThan(37);
    }
  });

  it('spot checks: Cairo/Giza/Alexandria/Luxor identities and codes', () => {
    const byRegion = new Map(EGYPT_OFFICIAL_GOVERNORATES.map((g) => [g.region_code, g]));
    expect(byRegion.get('eg-cai')).toMatchObject({ capmas_code: '01', name_en: 'Cairo' });
    expect(byRegion.get('eg-giz')).toMatchObject({ capmas_code: '21', name_en: 'Giza' });
    expect(byRegion.get('eg-alx')).toMatchObject({ capmas_code: '02', name_en: 'Alexandria' });
    expect(byRegion.get('eg-lux')).toMatchObject({ capmas_code: '29', name_en: 'Luxor' });
    expect(byRegion.get('eg-sin-n')?.name_en).toBe('North Sinai');
  });
});

describe('Egypt official qism/markaz units (CAPMAS adm2)', () => {
  it('pins the measured census: 367 derived (195 qism + 172 markaz), 13 held in report', () => {
    expect(EGYPT_OFFICIAL_ADM2_UNITS).toHaveLength(367);
    expect(EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.kind === 'qism')).toHaveLength(195);
    expect(EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.kind === 'markaz')).toHaveLength(172);
    expect(
      EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.en_source === 'geonames'),
    ).toHaveLength(129);
    expect(
      EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.en_source === 'cod_ab_srcid_unverified'),
    ).toHaveLength(238);
    expect(EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.coordinates)).toHaveLength(365);
    expect(EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.name_ar_repaired)).toHaveLength(13);
  });

  it('codes unique and CAPMAS-rooted; every unit hangs under a real governorate', () => {
    const regions = new Set(EGYPT_OFFICIAL_GOVERNORATES.map((g) => g.region_code));
    const govByCapmas = new Map(
      EGYPT_OFFICIAL_GOVERNORATES.map((g) => [g.capmas_code, g.region_code]),
    );
    expect(new Set(EGYPT_OFFICIAL_ADM2_UNITS.map((u) => u.code)).size).toBe(
      EGYPT_OFFICIAL_ADM2_UNITS.length,
    );
    for (const u of EGYPT_OFFICIAL_ADM2_UNITS) {
      expect(u.code).toBe(`eg-adm2-${u.capmas_code}`);
      expect(u.capmas_code).toMatch(/^\d{4}$/);
      expect(regions.has(u.governorate_code)).toBe(true);
      expect(govByCapmas.get(u.capmas_code.slice(0, 2))).toBe(u.governorate_code);
      expect(u.is_active).toBe(false);
      expect(u.name_ar.trim().length).toBeGreaterThan(0);
      expect(u.name_en.trim().length).toBeGreaterThan(0);
      expect(u.name_en).not.toMatch(/[\u0600-\u06FF]/);
      if (u.coordinates) {
        expect(u.coordinates.lat).toBeGreaterThan(21);
        expect(u.coordinates.lat).toBeLessThan(32.5);
        expect(u.coordinates.lng).toBeGreaterThan(24);
        expect(u.coordinates.lng).toBeLessThan(37);
      }
    }
  });

  it('structural guard is clean against the governorate layer', () => {
    const violations = validateDerivedLocations(
      EGYPT_OFFICIAL_ADM2_UNITS.map((u) => ({
        code: u.code, name_ar: u.name_ar, name_en: u.name_en,
        type: 'city', parent_code: u.governorate_code,
        coordinates: u.coordinates ?? undefined,
      })),
      EGYPT_OFFICIAL_GOVERNORATES.map((g) => ({
        code: g.region_code, name_ar: g.name_ar, name_en: g.name_en, type: 'region',
      })),
      { city: 'region' },
    );
    // Same-name units under one governorate are real (قسم/مركز pairs such
    // as Faqus qism + Faqus markaz): they are the only tolerated class,
    // and every one must be a qism/markaz pair, never two of a kind.
    const tolerated = violations.filter((v) => v.reason === 'duplicate_name_same_parent');
    expect(violations).toEqual(tolerated);
    const byCode = new Map(EGYPT_OFFICIAL_ADM2_UNITS.map((u) => [u.code, u]));
    for (const v of tolerated) {
      const dup = byCode.get(v.code)!;
      const siblings = EGYPT_OFFICIAL_ADM2_UNITS.filter(
        (u) => u.governorate_code === dup.governorate_code
          && (u.name_ar === dup.name_ar || u.name_en.toLowerCase() === dup.name_en.toLowerCase()),
      );
      expect(new Set(siblings.map((s) => s.kind)).size).toBe(siblings.length);
    }
  });

  it('spot checks where sources historically went wrong', () => {
    const byCapmas = new Map(EGYPT_OFFICIAL_ADM2_UNITS.map((u) => [u.capmas_code, u]));
    // Helwan is a Cairo qism (0102), Dokki/Bulaq ad Dakrur are Giza.
    expect(byCapmas.get('0102')).toMatchObject({ kind: 'qism', governorate_code: 'eg-cai' });
    expect(byCapmas.get('0102')?.name_ar).toContain('حلوان');
    // Dokki is a neighbourhood, not an adm2 unit — it must NOT appear
    // here (district layer is separate); Bulaq ad Dakrur is the Giza qism.
    expect(EGYPT_OFFICIAL_ADM2_UNITS.some((u) => u.name_ar === 'الدقي')).toBe(false);
    expect(byCapmas.get('2105')).toMatchObject({
      kind: 'qism', governorate_code: 'eg-giz', name_en: 'Bulaq ad Dakrur',
    });
    // Srcid-shift misnames are held, never shipped: الشرابية/الساحل
    // (0124/0127) joined to Al Wayli/Shubra by stale COD-AB coding.
    expect(byCapmas.has('0124')).toBe(false);
    expect(byCapmas.has('0127')).toBe(false);
    // Maadi (0105): GeoNames-verified English name wins over the stale
    // COD-AB srcid join (which lands on abolished Tora).
    expect(byCapmas.get('0105')).toMatchObject({ name_en: 'Maadi', en_source: 'geonames' });
    // Ligature repairs are flagged, never silent.
    const salam = EGYPT_OFFICIAL_ADM2_UNITS.filter((u) => u.name_ar.includes('السلام'));
    expect(salam.length).toBeGreaterThan(0);
    expect(salam.every((u) => u.name_ar_repaired)).toBe(true);
    expect(EGYPT_OFFICIAL_ADM2_UNITS.some((u) => u.name_ar.includes('السالم'))).toBe(false);
  });
});
