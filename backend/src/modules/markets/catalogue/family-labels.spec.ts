import { readFileSync } from 'fs';
import { join } from 'path';
import { FAMILY_LABEL_GAPS, familyLabel, familyLabelPack } from './family-labels';
import { runWithMarketContext, MarketContext } from '../market-context';
import { EG_CONFIG_V1 } from '../eg-market.seed';
import { SA_CONFIG_V1 } from '../sa-market.seed';

const seed = (name: string): any[] => JSON.parse(readFileSync(join(__dirname, '../../catalogs/seed-data', name), 'utf8'));
const ctx = (market_id: string, config: MarketContext['config'], currency: string): MarketContext => ({
  market_id, country: market_id, operator_id: 'op', currency, timezone: config.timezone,
  config_version: 1, source: 'default', config,
});

describe('catalogue family labels per market (EG-7)', () => {
  it('covers every seed family key in both SA and EG (specialties 33, labs 65, radiology 34, nursing 33)', () => {
    const specialties = seed('specialties.json');
    const labs = seed('labs.json');
    const radiology = seed('radiology.json');
    const nursing = seed('nursing.json');
    expect([specialties.length, labs.length, radiology.length, nursing.length]).toEqual([33, 65, 34, 33]);
    for (const market of ['SA', 'EG']) {
      for (const s of specialties) expect(familyLabel('specialty', s.code, market).source).not.toBe('missing');
      for (const c of new Set(labs.map((r: any) => r.category))) expect(familyLabel('lab_category', c, market).source).not.toBe('missing');
      for (const m of new Set(radiology.map((r: any) => r.modality))) expect(familyLabel('radiology_modality', m, market).source).not.toBe('missing');
      for (const c of new Set(nursing.map((r: any) => r.category))) expect(familyLabel('nursing_category', c, market).source).not.toBe('missing');
    }
  });

  it('SA specialty labels are the seed name_ar/name_en verbatim (no relabelling of the launch market)', () => {
    for (const s of seed('specialties.json')) {
      const label = familyLabel('specialty', s.code, 'SA');
      expect([label.ar, label.en, label.source, label.market_variant]).toEqual([s.name_ar, s.name_en, 'base', false]);
    }
  });

  it('Egyptian variants apply in EG only and never leak into SA or an unknown market', () => {
    expect(familyLabel('specialty', 'obgyn', 'EG')).toMatchObject({ ar: 'نساء وتوليد', source: 'market', market_variant: true });
    expect(familyLabel('specialty', 'obgyn', 'SA')).toMatchObject({ ar: 'نساء وولادة', source: 'base', market_variant: false });
    expect(familyLabel('specialty', 'obgyn', 'BH')).toMatchObject({ ar: 'نساء وولادة', source: 'base', market_variant: false });
    expect(familyLabel('radiology_modality', 'ultrasound', 'EG').ar).toBe('سونار');
    expect(familyLabel('radiology_modality', 'ultrasound', 'SA').ar).toBe('الموجات فوق الصوتية');
    // no EG variant anywhere in the SA pack
    for (const family of Object.values(familyLabelPack('SA'))) {
      for (const label of Object.values(family)) expect(label.market_variant).toBe(false);
    }
  });

  it('a family with no Egyptian variant is the shared standard term, labelled base — not dressed as Egyptian', () => {
    expect(familyLabel('specialty', 'cardiology', 'EG')).toMatchObject({ ar: 'قلب وأوعية دموية', en: 'Cardiology', source: 'base' });
    expect(familyLabel('pharma_category', 'الأدوية والعلاج', 'EG')).toMatchObject({ en: 'Medicine & Treatment', source: 'base' });
  });

  it('missing label is honest: null ar/en, source missing, gap named — never an invented term', () => {
    expect(familyLabel('lab_category', 'not_a_category', 'EG')).toMatchObject({ ar: null, en: null, source: 'missing' });
    expect(familyLabel('pharma_category', 'تصنيف غير معروف', 'EG')).toMatchObject({ ar: null, en: null, source: 'missing' });
    expect(familyLabel('specialty', undefined, 'EG').source).toBe('missing');
    expect(FAMILY_LABEL_GAPS.length).toBeGreaterThan(0);
  });

  it('defaults to the request market context; no context = base pack (legacy behaviour)', () => {
    expect(familyLabel('specialty', 'internal')).toMatchObject({ ar: 'باطنية', market_id: null });
    runWithMarketContext(ctx('EG', EG_CONFIG_V1, 'EGP'), () => {
      expect(familyLabel('specialty', 'internal')).toMatchObject({ ar: 'باطنة', market_id: 'EG', source: 'market' });
    });
    runWithMarketContext(ctx('SA', SA_CONFIG_V1, 'SAR'), () => {
      expect(familyLabel('specialty', 'internal')).toMatchObject({ ar: 'باطنية', market_id: 'SA', source: 'base' });
    });
  });
});
