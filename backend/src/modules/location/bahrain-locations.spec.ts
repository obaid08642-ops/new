import { BAHRAIN_LOCATIONS_SEED } from './seeds/bahrain-locations.data';

/**
 * M-09 seed spec: the BH pack is structurally sound (every parent resolves inside
 * the pack, codes unique and bh-rooted), geographically pinned where sources
 * disagree, and free of launch-market literals (the test-market isolation rule,
 * applied to the seed data itself).
 */
const SAUDI = /SAR|riyadh|\+966|966|\b997\b|scfhs|\bmoh\b|sfda|zatca|nafath|iqama|saudi|ksa|\bsa-|ر\.س|halala|\bSA\b/i;

const byCode = new Map(BAHRAIN_LOCATIONS_SEED.map((l) => [l.code, l]));
const ofType = (t: string) => BAHRAIN_LOCATIONS_SEED.filter((l) => l.type === t);

describe('BH locations seed pack (M-09)', () => {
  it('has one country root, the four governorates as regions, and every parent inside the pack', () => {
    expect(ofType('country')).toEqual([expect.objectContaining({ code: 'bh', parent_code: null })]);
    expect(ofType('region').map((r) => r.code).sort()).toEqual([
      'bh-capital-governorate', 'bh-muharraq-governorate', 'bh-northern-governorate', 'bh-southern-governorate',
    ]);
    for (const l of BAHRAIN_LOCATIONS_SEED) {
      if (l.type === 'country') continue;
      expect(l.parent_code && byCode.has(l.parent_code)).toBe(true);
    }
    for (const r of ofType('region')) expect(r.parent_code).toBe('bh');
    for (const c of ofType('city')) expect(byCode.get(c.parent_code!)?.type).toBe('region');
    for (const d of ofType('district')) expect(byCode.get(d.parent_code!)?.type).toBe('city');
  });

  it('codes are unique, bh-rooted, and names are present in both languages', () => {
    expect(byCode.size).toBe(BAHRAIN_LOCATIONS_SEED.length);
    for (const l of BAHRAIN_LOCATIONS_SEED) {
      expect(l.code === 'bh' || l.code.startsWith('bh-')).toBe(true);
      expect(l.name_ar.trim().length).toBeGreaterThan(0);
      expect(l.name_en.trim().length).toBeGreaterThan(0);
      expect(l.is_active).toBe(true);
    }
  });

  it('every governorate has cities, and the ten largest settlements are all present as cities', () => {
    for (const r of ofType('region')) {
      expect(ofType('city').filter((c) => c.parent_code === r.code).length).toBeGreaterThanOrEqual(3);
    }
    const cityNames = new Set(ofType('city').map((c) => c.name_en));
    for (const name of ['Manama', 'Muharraq', 'Hamad Town', 'Riffa', "A'ali", 'Sitra', 'Jidhafs', 'Isa Town', 'Budaiya', 'Diraz']) {
      expect(cityNames.has(name)).toBe(true);
    }
  });

  it('pins the governorate assignments the sloppy sources get wrong', () => {
    expect(byCode.get('bh-jidhafs')?.parent_code).toBe('bh-capital-governorate');
    expect(byCode.get('bh-sitra')?.parent_code).toBe('bh-capital-governorate'); // island split; city follows its largest settlement (north)
    expect(byCode.get('bh-sanabis')?.parent_code).toBe('bh-northern-governorate');
    expect(byCode.get('bh-aali')?.parent_code).toBe('bh-northern-governorate');
    expect(byCode.get('bh-isa-town')?.parent_code).toBe('bh-southern-governorate');
    expect(byCode.get('bh-hamad-town')?.parent_code).toBe('bh-northern-governorate');
  });

  it('city coordinates, where present, fall inside Bahrain', () => {
    for (const c of ofType('city')) {
      if (!c.coordinates) continue;
      expect(c.coordinates.lat).toBeGreaterThanOrEqual(25.5);
      expect(c.coordinates.lat).toBeLessThanOrEqual(26.6);
      expect(c.coordinates.lng).toBeGreaterThanOrEqual(50.3);
      expect(c.coordinates.lng).toBeLessThanOrEqual(50.9);
    }
  });

  it('LINT: no launch-market literal anywhere in the seed data', () => {
    const hit = JSON.stringify(BAHRAIN_LOCATIONS_SEED).match(SAUDI);
    expect(hit && `launch-market literal in BH seed: ${hit[0]}`).toBeNull();
  });
});
