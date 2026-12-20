import { resolveMedicinePublicDto } from './med-i18n';

/**
 * Visibility S2 (owner 2026-12-10): the leaflet sections that lived in the schema but were
 * dropped before the public DTO — contraindications, precautions, pregnancy, breastfeeding,
 * more_info, generic_name, covered_by_insurance. Leaflets exist in Arabic and English in Arab
 * markets, so ar/en columns surface truthfully; every other locale gets the section only when
 * a real translations[lang] text exists (strict rule, owner 2026-10-27) — never a fabricated
 * medical translation and never another language's paragraph.
 */
describe('public DTO: leaflet fields surfaced, strict per language', () => {
  const base = {
    id: 'm1', slug: 'm1', name_ar: 'دواء', name_en: 'Drug', price: 10,
    contraindications_ar: ['الحساسية للمادة الفعالة'], contraindications_en: ['Hypersensitivity to the active substance'],
    precautions_ar: ['استشر الطبيب عند وجود قصور كلوي'], precautions_en: ['Consult a doctor in renal impairment'],
    pregnancy_info_ar: 'لا يُستخدم أثناء الحمل إلا للضرورة', pregnancy_info_en: 'Use in pregnancy only if clearly needed',
    breastfeeding_info_ar: 'يُفرز في حليب الأم', breastfeeding_info_en: 'Excreted in breast milk',
    more_info_ar: 'معلومات إضافية عن الدواء', more_info_en: 'Additional product information',
    generic_name: 'Paracetamol',
    covered_by_insurance: ['bupa', 'tawuniya', 'bupa', '', 7],
  };

  it('an English page carries the English leaflet sections', () => {
    const dto = resolveMedicinePublicDto(base, 'en');
    expect(dto.contraindications).toEqual(['Hypersensitivity to the active substance']);
    expect(dto.precautions).toEqual(['Consult a doctor in renal impairment']);
    expect(dto.pregnancy).toBe('Use in pregnancy only if clearly needed');
    expect(dto.breastfeeding).toBe('Excreted in breast milk');
    expect(dto.more_info).toBe('Additional product information');
    expect(dto.generic_name).toBe('Paracetamol');
    expect(dto.covered_by_insurance).toEqual(['bupa', 'tawuniya']);
  });

  it('an Arabic page carries the Arabic leaflet sections, never the English ones', () => {
    const dto = resolveMedicinePublicDto(base, 'ar');
    expect(dto.contraindications).toEqual(['الحساسية للمادة الفعالة']);
    expect(dto.precautions).toEqual(['استشر الطبيب عند وجود قصور كلوي']);
    expect(dto.pregnancy).toBe('لا يُستخدم أثناء الحمل إلا للضرورة');
    expect(dto.breastfeeding).toBe('يُفرز في حليب الأم');
    expect(dto.more_info).toBe('معلومات إضافية عن الدواء');
  });

  it('a locale with no leaflet text gets absent sections, not English or Arabic (negative control)', () => {
    for (const locale of ['ur', 'hi', 'bn', 'fil']) {
      const dto = resolveMedicinePublicDto(base, locale);
      expect(dto.contraindications).toEqual([]);
      expect(dto.precautions).toEqual([]);
      expect(dto.pregnancy).toBeNull();
      expect(dto.breastfeeding).toBeNull();
      expect(dto.more_info).toBeNull();
    }
  });

  it('a real translations[lang] leaflet text surfaces in that locale only', () => {
    const raw = { ...base, translations: { ur: { contraindications: ['فعال جزو سے حساسیت'], pregnancy_info: 'حمل میں صرف ضرورت پر' } } };
    const ur = resolveMedicinePublicDto(raw, 'ur');
    expect(ur.contraindications).toEqual(['فعال جزو سے حساسیت']);
    expect(ur.pregnancy).toBe('حمل میں صرف ضرورت پر');
    expect(ur.precautions).toEqual([]);
    expect(resolveMedicinePublicDto(raw, 'hi').contraindications).toEqual([]);
  });

  it('an English leaflet sitting in the Arabic column is not shown as Arabic', () => {
    const raw = { ...base, contraindications_ar: ['Hypersensitivity to the active substance and its excipients'] };
    expect(resolveMedicinePublicDto(raw, 'ar').contraindications).toEqual([]);
  });

  it('absent data yields absent fields (nothing invented)', () => {
    const dto = resolveMedicinePublicDto({ id: 'm2', slug: 'm2', name_ar: 'دواء', name_en: 'Drug', price: 5 }, 'en');
    expect(dto.contraindications).toEqual([]);
    expect(dto.precautions).toEqual([]);
    expect(dto.pregnancy).toBeNull();
    expect(dto.breastfeeding).toBeNull();
    expect(dto.more_info).toBeNull();
    expect(dto.generic_name).toBeNull();
    expect(dto.covered_by_insurance).toEqual([]);
  });

  it('covered_by_insurance keeps validated id strings only, capped and deduped', () => {
    const many = Array.from({ length: 60 }, (_, i) => `ins${i}`);
    expect(resolveMedicinePublicDto({ ...base, covered_by_insurance: many }, 'en').covered_by_insurance).toHaveLength(50);
    expect(resolveMedicinePublicDto({ ...base, covered_by_insurance: 'bupa' }, 'en').covered_by_insurance).toEqual([]);
  });
});
