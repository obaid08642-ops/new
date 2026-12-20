/**
 * Phase 1 item 17 — Egyptian catalogue taxonomy (pre-licence readiness).
 *
 * The EG medicine/cosmetics catalogue is not loaded yet: the source licence
 * (inventory item 36) is still outstanding, so nothing here imports real rows.
 * This module only fixes the destination shape so the real load is a data
 * exercise, not a design exercise, on the day the licence lands.
 *
 * Canonical destinations are the catalogue's EXISTING stored Arabic main
 * categories (data/catalogue-review/category-labels.csv, disposition=keep),
 * so an EG row lands in the same tree the Saudi catalogue already renders —
 * no parallel Egypt-only tree, no new stored strings invented here.
 * Sub-categories are likewise existing stored Arabic labels where one exists.
 *
 * Resolution is explicit-alias only. A source label that is not listed
 * resolves to null and the importer quarantines the row for human mapping;
 * it never guesses a therapeutic class from a product name. Dosage form and
 * strength are product fields, not categories, and are not modelled here.
 */

export interface EgTaxonomyNode {
  /** Stable machine key for reports/tests; never stored on a medicine. */
  key: string;
  /** Stored `category` value (existing Arabic main category). */
  category: string;
  /** Stored `sub_category` value, or null when the source gives no finer label. */
  subCategory: string | null;
  labelEn: string;
  /** Explicit source labels (Arabic, English, Open Beauty Facts tags) that map here. */
  aliases: readonly string[];
}

const MEDICINE = 'الأدوية والعلاج';
const SUPPLEMENTS = 'الفيتامينات والتغذية الصحية';
const SKIN = 'العناية بالبشرة';
const HAIR = 'العناية بالشعر';
const PERSONAL = 'العناية الشخصية';
const MOTHER_BABY = 'الأم والطفل';
const MAKEUP = 'المكياج والإكسسوارات';
const HYGIENE = 'النظافة الشخصية والحماية';
const BATH_BODY = 'العناية بالجسم والاستحمام';
const DEVICES = 'الرعاية الصحية المنزلية والأجهزة الطبية';
const COSMETICS = 'تجميل وعناية';

export const EG_TAXONOMY: readonly EgTaxonomyNode[] = [
  {
    key: 'medicine',
    category: MEDICINE,
    subCategory: null,
    labelEn: 'Medicine & Treatment',
    aliases: ['الأدوية والعلاج', 'أدوية', 'دواء', 'medicine', 'medicines', 'medication', 'pharmaceuticals', 'en:medicines'],
  },
  {
    key: 'supplements',
    category: SUPPLEMENTS,
    subCategory: null,
    labelEn: 'Vitamins & Healthy Nutrition',
    aliases: [
      'الفيتامينات والتغذية الصحية', 'مكملات غذائية', 'مكملات', 'فيتامينات',
      'supplements', 'dietary supplements', 'vitamins', 'en:dietary-supplements', 'en:vitamins',
    ],
  },
  {
    key: 'skin-care',
    category: SKIN,
    subCategory: null,
    labelEn: 'Skin Care',
    aliases: ['العناية بالبشرة', 'بشرة', 'skin care', 'skincare', 'en:skin-care', 'en:face-care', 'en:moisturizers'],
  },
  {
    key: 'hair-care',
    category: HAIR,
    subCategory: null,
    labelEn: 'Hair Care',
    aliases: ['العناية بالشعر', 'شعر', 'hair care', 'haircare', 'en:hair-care', 'en:shampoos', 'en:conditioners'],
  },
  {
    key: 'personal-care',
    category: PERSONAL,
    subCategory: null,
    labelEn: 'Personal Care',
    aliases: ['العناية الشخصية', 'personal care', 'en:personal-care', 'en:body-care'],
  },
  {
    key: 'mother-baby',
    category: MOTHER_BABY,
    subCategory: null,
    labelEn: 'Mother & Baby',
    aliases: ['الأم والطفل', 'أم وطفل', 'مستلزمات الأطفال', 'mother and baby', 'baby care', 'en:baby-care', 'en:baby-products'],
  },
  {
    key: 'makeup',
    category: MAKEUP,
    subCategory: null,
    labelEn: 'Makeup & Accessories',
    aliases: ['المكياج والإكسسوارات', 'مكياج', 'makeup', 'make-up', 'en:makeup', 'en:cosmetics-makeup'],
  },
  {
    key: 'hygiene',
    category: HYGIENE,
    subCategory: null,
    labelEn: 'Personal Hygiene & Protection',
    aliases: ['النظافة الشخصية والحماية', 'نظافة شخصية', 'personal hygiene', 'hygiene', 'en:hygiene', 'en:oral-care'],
  },
  {
    key: 'bath-body',
    category: BATH_BODY,
    subCategory: null,
    labelEn: 'Bath & Body Care',
    aliases: ['العناية بالجسم والاستحمام', 'استحمام', 'bath and body', 'en:shower-gels', 'en:soaps', 'en:bath-and-shower'],
  },
  {
    key: 'devices',
    category: DEVICES,
    subCategory: null,
    labelEn: 'Home Health Care & Medical Devices',
    aliases: ['الرعاية الصحية المنزلية والأجهزة الطبية', 'أجهزة طبية', 'مستلزمات طبية', 'medical devices', 'medical supplies'],
  },
  {
    key: 'cosmetics',
    category: COSMETICS,
    subCategory: null,
    labelEn: 'Cosmetics & Care',
    aliases: ['تجميل وعناية', 'مستحضرات تجميل', 'تجميل', 'cosmetics', 'en:cosmetics'],
  },
];

/**
 * Normalise a source label for alias lookup: Arabic diacritics/tatweel are
 * dropped, alef/ya variants folded, ة/ه folded (Egyptian source labels mix
 * them freely), Latin case folded, separators collapsed. This folds spelling
 * variants of the SAME label; it does not translate or infer meaning.
 */
export function normalizeCategoryLabel(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALIAS_INDEX: ReadonlyMap<string, EgTaxonomyNode> = (() => {
  const index = new Map<string, EgTaxonomyNode>();
  for (const node of EG_TAXONOMY) {
    for (const alias of [node.category, node.labelEn, ...node.aliases]) {
      const key = normalizeCategoryLabel(alias);
      const existing = index.get(key);
      // A label claimed by two nodes would make resolution order-dependent;
      // fail at module load rather than silently pick one.
      if (existing && existing.key !== node.key) {
        throw new Error(`eg-taxonomy: alias "${alias}" claimed by both ${existing.key} and ${node.key}`);
      }
      index.set(key, node);
    }
  }
  return index;
})();

/** Resolve one explicit source label, or null when unmapped (quarantine, never guess). */
export function resolveEgCategory(raw: string | null | undefined): EgTaxonomyNode | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return ALIAS_INDEX.get(normalizeCategoryLabel(raw)) ?? null;
}

/**
 * Resolve a source category PATH (most specific last, OBF-style tag list or
 * "main > sub" string): the most specific label that is explicitly mapped
 * wins; unmapped tail labels do not poison a mapped parent, but a path with
 * no mapped label at all is null.
 */
export function resolveEgCategoryPath(
  raw: string | readonly string[] | null | undefined,
): { node: EgTaxonomyNode; matchedLabel: string; unmappedLabels: string[] } | null {
  const labels = (Array.isArray(raw) ? [...raw] : typeof raw === 'string' ? raw.split(/[>/|]/) : [])
    .map((l) => String(l).trim())
    .filter(Boolean);
  const unmappedLabels: string[] = [];
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const node = resolveEgCategory(labels[i]);
    if (node) return { node, matchedLabel: labels[i], unmappedLabels };
    unmappedLabels.unshift(labels[i]);
  }
  return null;
}
