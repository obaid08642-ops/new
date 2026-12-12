/**
 * Phase 1 item 17 — deterministic synthetic EG catalogue rows.
 *
 * Clearly-fake rows (SYNTH- names, invented registration numbers, GTINs in a
 * reserved-looking 299 prefix with valid check digits) so the importer,
 * taxonomy and OBF join can be measured at the real target scale (~30,000)
 * before any licensed source exists. Nothing here resembles a real product,
 * price or registration; synthetic plans are stamped as such and are
 * governance-closed by the planner.
 *
 * Deterministic: same seed + count = same rows, so measurements are
 * reproducible and diffs between runs mean code changed, not data.
 */
import type { EgSourceRow } from './eg-medicine-import';

/** mulberry32 — tiny seeded PRNG, stable across Node versions. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gtin13(body12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(body12[i]) * ((12 - i) % 2 === 1 ? 3 : 1);
  return body12 + String((10 - (sum % 10)) % 10);
}

const CATEGORIES = [
  'أدوية', 'مكملات غذائية', 'العناية بالبشرة', 'العناية بالشعر', 'العناية الشخصية',
  'الأم والطفل', 'مستحضرات تجميل', 'نظافة شخصية', 'أجهزة طبية', 'skin care', 'hair care',
] as const;
const FORMS = ['أقراص', 'كبسولات', 'شراب', 'كريم', 'مرهم', 'نقط', 'حقن', 'بخاخ'] as const;
const STRENGTHS = ['5mg', '10mg', '25mg', '50mg', '100mg', '250mg', '500mg', '1g', '5mg/5ml', '2%'] as const;

export interface EgSyntheticOptions {
  seed?: number;
  /**
   * Fraction (0..1) of rows deliberately broken the ways a real export
   * breaks: missing Arabic name, unmapped category, unstated Rx, bad GTIN
   * check digit, duplicate identity. Default 0.05. The importer must
   * quarantine these, never absorb them.
   */
  defectRate?: number;
}

export function generateSyntheticEgRows(count: number, options: EgSyntheticOptions = {}): EgSourceRow[] {
  const rand = rng(options.seed ?? 17);
  const defectRate = options.defectRate ?? 0.05;
  const rows: EgSourceRow[] = [];
  for (let i = 0; i < count; i += 1) {
    const category = CATEGORIES[Math.floor(rand() * CATEGORIES.length)];
    const isMedicine = category === 'أدوية';
    const row: EgSourceRow = {
      sourceRowId: `synth-${i + 1}`,
      nameAr: `منتج اصطناعي ${i + 1}`,
      nameEn: `SYNTH-PRODUCT-${i + 1}`,
      activeIngredient: isMedicine ? `SYNTH-INGREDIENT-${1 + Math.floor(rand() * 400)}` : null,
      manufacturer: `SYNTH-MAKER-${1 + Math.floor(rand() * 120)}`,
      category,
      form: FORMS[Math.floor(rand() * FORMS.length)],
      strength: isMedicine ? STRENGTHS[Math.floor(rand() * STRENGTHS.length)] : null,
      packageSize: `${1 + Math.floor(rand() * 60)} وحدة`,
      barcode: gtin13(`299${String(i).padStart(9, '0')}`),
      registrationNumber: isMedicine ? `SYNTH-REG-${100000 + i}` : null,
      referencePriceEgp: Math.round((5 + rand() * 995) * 100) / 100,
      referencePriceDate: '2026-12-01',
      requiresPrescription: isMedicine ? rand() < 0.55 : false,
      controlled: false,
      coldChain: rand() < 0.03,
      imageUrl: null,
    };
    if (rand() < defectRate) {
      const defect = Math.floor(rand() * 5);
      if (defect === 0) row.nameAr = null;
      else if (defect === 1) row.category = 'فئة غير معروفة';
      else if (defect === 2) row.requiresPrescription = null;
      else if (defect === 3 && row.barcode) row.barcode = row.barcode.slice(0, -1) + String((Number(row.barcode.slice(-1)) + 1) % 10);
      else if (defect === 4 && rows.length > 0) {
        // Duplicate identity of the previous row under a new source id.
        const prev = rows[rows.length - 1];
        row.registrationNumber = prev.registrationNumber;
        row.barcode = prev.barcode;
        row.nameAr = prev.nameAr;
        row.strength = prev.strength;
        row.form = prev.form;
      }
    }
    rows.push(row);
  }
  return rows;
}
