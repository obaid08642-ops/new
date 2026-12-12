/**
 * Phase 1 item 17 gates: EG taxonomy, synthetic importer plan, OBF measure.
 * Pins the safety shape — governance-closed plans, explicit Rx, EG price on
 * the registration (never the concept), licence gate for real rows,
 * quarantine instead of guessing, idempotent re-plan.
 */
import { EG_TAXONOMY, normalizeCategoryLabel, resolveEgCategory, resolveEgCategoryPath } from './eg-taxonomy';
import {
  conceptIdForIdentity,
  diffEgImportPlan,
  normalizeBarcode,
  parseReferencePrice,
  planEgMedicineImport,
  type EgSourceRow,
} from './eg-medicine-import';
import { generateSyntheticEgRows } from './eg-synthetic';
import { measureObfJoin } from './obf-measure';

const NOW = new Date('2026-12-12T00:00:00.000Z');
const goodRow = (over: Partial<EgSourceRow> = {}): EgSourceRow => ({
  sourceRowId: 'r1',
  nameAr: 'منتج اصطناعي 1',
  nameEn: 'SYNTH-PRODUCT-1',
  category: 'أدوية',
  form: 'أقراص',
  strength: '500mg',
  barcode: '2990000000019',
  registrationNumber: 'SYNTH-REG-1',
  referencePriceEgp: 42.5,
  referencePriceDate: '2026-12-01',
  requiresPrescription: true,
  ...over,
});

describe('eg taxonomy', () => {
  it('destinations are existing stored Arabic mains, keys unique', () => {
    const keys = EG_TAXONOMY.map((n) => n.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const node of EG_TAXONOMY) expect(node.category).toMatch(/[؀-ۿ]/);
  });

  it('resolves Arabic, English and OBF-tag aliases, folding ة/ه and diacritics', () => {
    expect(resolveEgCategory('أدوية')?.key).toBe('medicine');
    expect(resolveEgCategory('العنايه بالبشره')?.key).toBe('skin-care');
    expect(resolveEgCategory('Skin Care')?.key).toBe('skin-care');
    expect(resolveEgCategory('en:hair-care')?.key).toBe('hair-care');
    expect(normalizeCategoryLabel('الأَدْوِيَة')).toBe(normalizeCategoryLabel('الادويه'));
  });

  it('unknown labels resolve to null, never a guess', () => {
    expect(resolveEgCategory('مسكنات')).toBeNull();
    expect(resolveEgCategory('')).toBeNull();
    expect(resolveEgCategory(null)).toBeNull();
  });

  it('path resolution uses the most specific mapped label and reports the unmapped tail', () => {
    const hit = resolveEgCategoryPath(['en:cosmetics', 'en:skin-care', 'en:face-masks']);
    expect(hit?.node.key).toBe('skin-care');
    expect(hit?.unmappedLabels).toEqual(['en:face-masks']);
    expect(resolveEgCategoryPath('أدوية > مسكنات')?.node.key).toBe('medicine');
    expect(resolveEgCategoryPath(['en:unknown'])).toBeNull();
  });
});

describe('barcode + price primitives', () => {
  it('validates GTIN check digits and widens UPC-A to EAN-13', () => {
    expect(normalizeBarcode('2990000000019')).toBe('2990000000019');
    expect(normalizeBarcode('2990000000010')).toBeNull(); // bad check digit
    expect(normalizeBarcode('036000291452')).toBe('0036000291452'); // UPC-A -> EAN-13
    expect(normalizeBarcode('12345')).toBeNull();
    expect(normalizeBarcode('abcdefghijklm')).toBeNull();
    expect(normalizeBarcode(null)).toBeNull();
  });

  it('price: absent stays null, junk/zero/3dp refused', () => {
    expect(parseReferencePrice(null)).toEqual({ ok: true, value: null });
    expect(parseReferencePrice('')).toEqual({ ok: true, value: null });
    expect(parseReferencePrice('1,250.50')).toEqual({ ok: true, value: 1250.5 });
    expect(parseReferencePrice(0)).toEqual({ ok: false });
    expect(parseReferencePrice(-5)).toEqual({ ok: false });
    expect(parseReferencePrice(10.999)).toEqual({ ok: false });
    expect(parseReferencePrice('free')).toEqual({ ok: false });
  });
});

describe('planEgMedicineImport', () => {
  it('plans a governance-closed concept + EG registration; price only on the registration', () => {
    const plan = planEgMedicineImport([goodRow()], { synthetic: true, now: NOW });
    expect(plan.report).toMatchObject({ rowsIn: 1, planned: 1, quarantined: 0 });
    const [concept] = plan.concepts;
    expect(concept).toMatchObject({
      name_ar: 'منتج اصطناعي 1',
      category: 'الأدوية والعلاج',
      requires_prescription: true,
      verified: false,
      public_eligibility: false,
      indexing_eligibility: false,
      medical_review_status: 'pending',
      provenance: 'eg_import_synthetic_pending_review',
    });
    expect(concept).not.toHaveProperty('price');
    expect(plan.registrations[0]).toMatchObject({
      kind: 'medicine',
      market_id: 'EG',
      concept_id: concept.id,
      registration_number: 'SYNTH-REG-1',
      reference_price: 42.5,
      reference_price_currency: 'EGP',
      reference_price_source: 'synthetic',
      status: 'active',
    });
  });

  it('refuses real rows without a licence attestation; accepts with one', () => {
    expect(() => planEgMedicineImport([goodRow()], { synthetic: false, now: NOW })).toThrow(/licence attestation/);
    expect(() => planEgMedicineImport([goodRow()], { synthetic: false, licence: { sourceName: 'x', licenceRef: ' ' }, now: NOW })).toThrow(/licence/);
    const plan = planEgMedicineImport([goodRow()], {
      synthetic: false,
      licence: { sourceName: 'Licensed Source', licenceRef: 'LIC-1' },
      now: NOW,
    });
    expect(plan.concepts[0].provenance).toBe('eg_import_pending_review:Licensed Source');
    expect(plan.registrations[0].reference_price_source).toBe('Licensed Source');
    // Even licensed rows plan governance-closed; publication is a review act.
    expect(plan.concepts[0].public_eligibility).toBe(false);
  });

  it('quarantines, with reasons, instead of guessing', () => {
    const rows = [
      goodRow({ sourceRowId: 'no-name', nameAr: null, registrationNumber: 'SYNTH-REG-2', barcode: null }),
      goodRow({ sourceRowId: 'bad-cat', category: 'مسكنات', registrationNumber: 'SYNTH-REG-3', barcode: null }),
      goodRow({ sourceRowId: 'rx-unknown', requiresPrescription: null, registrationNumber: 'SYNTH-REG-4', barcode: null }),
      goodRow({ sourceRowId: 'bad-gtin', barcode: '2990000000010', registrationNumber: 'SYNTH-REG-5' }),
      goodRow({ sourceRowId: 'bad-price', referencePriceEgp: 0, registrationNumber: 'SYNTH-REG-6', barcode: null }),
      goodRow({ sourceRowId: 'future-price', referencePriceDate: '2027-01-01', registrationNumber: 'SYNTH-REG-7', barcode: null }),
    ];
    const plan = planEgMedicineImport(rows, { synthetic: true, now: NOW });
    expect(plan.report.planned).toBe(0);
    expect(plan.report.quarantined).toBe(6);
    expect(plan.report.byReason).toEqual({
      missing_name: 1, unmapped_category: 1, rx_unknown: 1,
      invalid_barcode: 1, invalid_price: 1, invalid_price_date: 1,
    });
  });

  it('identity is registration/barcode/name+strength+form — strengths never merge, duplicates quarantine', () => {
    const rows = [
      goodRow(),
      goodRow({ sourceRowId: 'dup' }),
      goodRow({ sourceRowId: 'other-strength', strength: '250mg', registrationNumber: 'SYNTH-REG-9', barcode: null }),
      goodRow({ sourceRowId: 'conflict', registrationNumber: 'SYNTH-REG-10' }), // same barcode, new reg
    ];
    const plan = planEgMedicineImport(rows, { synthetic: true, now: NOW });
    expect(plan.report.planned).toBe(2);
    expect(plan.quarantined.map((q) => [q.sourceRowId, q.reasons[0]])).toEqual([
      ['dup', 'duplicate_in_batch'],
      ['conflict', 'identity_conflict'],
    ]);
    expect(plan.concepts[0].id).toBe(conceptIdForIdentity('reg:SYNTH-REG-1'));
  });

  it('absent price stays null on the registration (never 0, never copied)', () => {
    const plan = planEgMedicineImport([goodRow({ referencePriceEgp: null })], { synthetic: true, now: NOW });
    expect(plan.registrations[0]).toMatchObject({
      reference_price: null, reference_price_currency: null,
      reference_price_source: null, reference_price_updated_at: null,
    });
  });

  it('re-plan is deterministic and diffing it against itself is a no-op', () => {
    const rows = generateSyntheticEgRows(500, { seed: 7 });
    const a = planEgMedicineImport(rows, { synthetic: true, now: NOW });
    const b = planEgMedicineImport(rows, { synthetic: true, now: NOW });
    expect(b).toEqual(a);
    const diff = diffEgImportPlan(a, a.concepts.map((c) => ({ ...c })));
    expect(diff).toEqual({ inserts: [], updates: [], unchanged: a.concepts.length });
  });

  it('diff never overwrites governance or human-reviewed fields', () => {
    const plan = planEgMedicineImport([goodRow()], { synthetic: true, now: NOW });
    const existing = [{
      ...plan.concepts[0],
      name_ar: 'اسم راجعه الإنسان',
      category: 'العناية بالبشرة',
      public_eligibility: true,
      medical_review_status: 'approved',
      reviewedFields: ['name_ar'],
    }];
    const diff = diffEgImportPlan(plan, existing);
    expect(diff.inserts).toEqual([]);
    // category (unreviewed) updates; name_ar (reviewed) and governance do not.
    expect(diff.updates).toEqual([{ id: plan.concepts[0].id, changes: { category: 'الأدوية والعلاج' } }]);
  });
});

describe('synthetic generator + scale shape', () => {
  it('is deterministic, clearly synthetic, and defects quarantine at ~the injected rate', () => {
    const rows = generateSyntheticEgRows(2000, { seed: 17 });
    expect(generateSyntheticEgRows(2000, { seed: 17 })).toEqual(rows);
    expect(rows.every((r) => !r.nameEn || r.nameEn.startsWith('SYNTH-'))).toBe(true);
    const plan = planEgMedicineImport(rows, { synthetic: true, now: NOW });
    expect(plan.report.rowsIn).toBe(2000);
    expect(plan.report.planned + plan.report.quarantined).toBe(2000);
    expect(plan.report.quarantined).toBeGreaterThan(40);
    expect(plan.report.quarantined).toBeLessThan(200);
    expect(plan.concepts.every((c) => !c.public_eligibility && c.medical_review_status === 'pending')).toBe(true);
  });

  it('defect-free synthetic rows all plan', () => {
    const plan = planEgMedicineImport(generateSyntheticEgRows(1000, { seed: 3, defectRate: 0 }), { synthetic: true, now: NOW });
    expect(plan.report).toMatchObject({ planned: 1000, quarantined: 0 });
  });
});

describe('OBF join measurement', () => {
  it('measures match rate + field presence by normalised GTIN, copying nothing', () => {
    const catalogue = ['2990000000019', '036000291452', null, 'bad'];
    const obf = [
      { code: '2990000000019', categories_tags: ['en:cosmetics', 'en:skin-care'], image_url: 'x', ingredients_text: 'aqua', product_name: 'SYNTH', brands: 'SYNTH' },
      { code: '0036000291452', categories_tags: ['en:unknown-thing'] },
      { code: '2990000000019', categories_tags: ['en:skin-care'] }, // duplicate in OBF input
      { code: 'not-a-barcode' },
    ];
    const report = measureObfJoin(catalogue, obf);
    expect(report).toMatchObject({
      catalogueRows: 4,
      catalogueWithValidBarcode: 2,
      obfRecords: 4,
      obfWithValidBarcode: 3,
      matched: 2,
      matchRateOfBarcoded: 1,
      matchRateOfAll: 0.5,
      obfDuplicateBarcodes: 1,
    });
    expect(report.matchedFieldPresence).toEqual({
      category: 2, categoryResolvesToEgTaxonomy: 1, image: 1, ingredients: 1, productName: 1, brands: 1,
    });
    expect(report.licenceNote).toMatch(/ODbL/);
    expect(JSON.stringify(report)).not.toContain('aqua');
  });

  it('empty inputs measure zero, not NaN', () => {
    const report = measureObfJoin([], []);
    expect(report.matchRateOfBarcoded).toBe(0);
    expect(report.matchRateOfAll).toBe(0);
  });
});
