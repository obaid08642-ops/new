import { EGYPT_LOCATIONS_SEED } from './seeds/egypt-locations.data';
import { SAUDI_LOCATIONS_SEED } from './seeds/saudi-locations.data';

/**
 * Locations audit 2026-12-10 guard: the Egypt pack is structurally sound (counts
 * pinned to the QA-fixed tree, every parent inside the pack, codes unique and
 * eg-rooted, ar/en names everywhere), geographically pinned where the Alhrajplus
 * source was provably wrong, and the Saudi seed carries no mixed-script English
 * names. Counts are measured, not aspirational: changing the data means changing
 * this spec in the same PR with the recount as evidence.
 */
const byCode = new Map(EGYPT_LOCATIONS_SEED.map((l) => [l.code, l]));
const ofType = (t: string) => EGYPT_LOCATIONS_SEED.filter((l) => l.type === t);
const parentOf = (code: string) => byCode.get(byCode.get(code)?.parent_code ?? '');

describe('EG locations seed pack (locations audit 2026-12-10)', () => {
  it('pins the measured census: 1 country / 27 governorates / 258 cities / 497 districts / 2,613 areas', () => {
    expect(EGYPT_LOCATIONS_SEED).toHaveLength(3396);
    expect(ofType('country')).toEqual([expect.objectContaining({ code: 'eg', parent_code: null })]);
    expect(ofType('region')).toHaveLength(27);
    expect(ofType('city')).toHaveLength(258);
    expect(ofType('district')).toHaveLength(497);
    expect(ofType('sub_area')).toHaveLength(2613);
  });

  it('every parent resolves inside the pack with the right type; zero orphans', () => {
    const wantParent: Record<string, string> = {
      region: 'country', city: 'region', district: 'city', sub_area: 'district',
    };
    for (const l of EGYPT_LOCATIONS_SEED) {
      if (l.type === 'country') continue;
      const parent = l.parent_code ? byCode.get(l.parent_code) : undefined;
      expect(parent).toBeDefined();
      expect(parent?.type).toBe(wantParent[l.type]);
    }
  });

  it('codes are unique, lowercase eg-rooted, and names exist in both languages', () => {
    expect(byCode.size).toBe(EGYPT_LOCATIONS_SEED.length);
    for (const l of EGYPT_LOCATIONS_SEED) {
      expect(l.code).toMatch(/^eg(-[a-z0-9]+)*$/);
      expect(l.name_ar.trim().length).toBeGreaterThan(0);
      expect(l.name_en.trim().length).toBeGreaterThan(0);
    }
  });

  it('no duplicate names within any parent (ar or en)', () => {
    const seen = new Set<string>();
    for (const l of EGYPT_LOCATIONS_SEED) {
      for (const key of [`${l.parent_code}|ar|${l.name_ar}`, `${l.parent_code}|en|${l.name_en}`]) {
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });

  it('pins the QA placement fixes the source got wrong', () => {
    // Dokki + Mohandessin are Giza (west bank), never Cairo.
    const dokki = EGYPT_LOCATIONS_SEED.filter((l) => l.name_en === 'Dokki' && l.type === 'district');
    expect(dokki.length).toBeGreaterThan(0);
    for (const d of dokki) expect(parentOf(d.parent_code!)?.code).toBe('eg-giz');
    // Places the source lacked entirely are present.
    const names = new Set(EGYPT_LOCATIONS_SEED.map((l) => l.name_en));
    for (const n of ['Helwan', 'New Administrative Capital', 'Obour City', 'New Alamein City']) {
      expect(names.has(n)).toBe(true);
    }
    // Qanater El-Khairia is Qalyubia, not Cairo.
    const qanater = EGYPT_LOCATIONS_SEED.filter(
      (l) => l.type === 'city' && /Qanater/.test(l.name_en),
    );
    for (const c of qanater) expect(c.parent_code).not.toBe('eg-cai');
  });

  it('coordinates: all 27 governorates and 251 of 258 cities carry a centre point', () => {
    expect(ofType('region').filter((r) => r.coordinates)).toHaveLength(27);
    expect(ofType('city').filter((c) => c.coordinates)).toHaveLength(251);
    for (const l of EGYPT_LOCATIONS_SEED) {
      if (!l.coordinates) continue;
      expect(l.coordinates.lat).toBeGreaterThan(21);
      expect(l.coordinates.lat).toBeLessThan(32);
      expect(l.coordinates.lng).toBeGreaterThan(24);
      expect(l.coordinates.lng).toBeLessThan(37);
    }
  });
});

describe('Saudi seed name hygiene (locations audit 2026-12-10)', () => {
  it('no English name contains Arabic script', () => {
    const bad = SAUDI_LOCATIONS_SEED.filter((l) => /[\u0600-\u06FF]/.test(l.name_en));
    expect(bad).toEqual([]);
  });
});
