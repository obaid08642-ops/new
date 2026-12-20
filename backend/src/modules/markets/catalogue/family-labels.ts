import { currentMarketContext } from '../market-context';

/**
 * Catalogue FAMILY labels per market (Egypt launch, EG-7).
 *
 * A "family" is the grouping a catalogue row belongs to: a specialty, a lab
 * category, a radiology modality, a nursing category, a pharmacy category.
 * Rows already carry their own `name_ar`/`name_en`; the family itself was a
 * bare code (`hormones`, `ultrasound`, …) or, for medicines, a bare Arabic
 * category string, with no server label pack — every client labelled it (or
 * not) on its own, in Saudi wording, for every market.
 *
 * Shape: ONE base pack (the global concept labels, ar/en — specialty labels
 * are the seed catalogue's own `name_ar`/`name_en` verbatim) plus per-market
 * OVERRIDES. An override applies only inside its own market: Egypt's
 * «نساء وتوليد» never leaks into Saudi, and Saudi wording is never presented
 * as an Egyptian label — where Egypt has no override the label is the shared
 * standard term and `source: 'base'` says so honestly.
 *
 * Egyptian overrides are ONLY terms in genuinely standard Egyptian clinical
 * use (clinic signage / centre naming), each flagged `market_variant: true`
 * for reviewer read. No medical term is invented: a family/key with no pack
 * entry resolves to `source: 'missing'` with null labels — the caller keeps
 * the row's own raw category value and the gap is named in
 * `FAMILY_LABEL_GAPS`, never papered over with a guessed translation.
 * Egypt serves ar/en only (EG config locales); no ur/hi/bn/fil label is
 * claimed here.
 */

export type CatalogueFamily = 'specialty' | 'lab_category' | 'radiology_modality' | 'nursing_category' | 'pharma_category';

export interface FamilyLabel {
  family: CatalogueFamily;
  key: string;
  market_id: string | null;
  ar: string | null;
  en: string | null;
  /** 'market' = this market's own override; 'base' = shared standard term; 'missing' = no label pack entry (gap, see FAMILY_LABEL_GAPS). */
  source: 'market' | 'base' | 'missing';
  /** true only for a flagged market-dialect variant (Egyptian standard usage), for reviewer read. */
  market_variant: boolean;
}

type LabelPair = { ar: string; en: string };

/** Base pack. Specialty ar/en = seed-data/specialties.json verbatim (33). Lab/radiology/nursing keys = the seed catalogues' category/modality values. Pharma keys = the Arabic category strings the medicines catalogue already carries (med-i18n vocabulary). */
const BASE: Record<CatalogueFamily, Record<string, LabelPair>> = {
  specialty: {
    cardiology: { ar: 'قلب وأوعية دموية', en: 'Cardiology' },
    dermatology: { ar: 'جلدية', en: 'Dermatology' },
    pediatrics: { ar: 'طب أطفال', en: 'Pediatrics' },
    obgyn: { ar: 'نساء وولادة', en: 'Obstetrics & Gynecology' },
    orthopedics: { ar: 'عظام', en: 'Orthopedics' },
    neurology: { ar: 'أعصاب', en: 'Neurology' },
    psychiatry: { ar: 'طب نفسي', en: 'Psychiatry' },
    dentistry: { ar: 'أسنان', en: 'Dentistry' },
    ophthalmology: { ar: 'عيون', en: 'Ophthalmology' },
    ent: { ar: 'أنف وأذن وحنجرة', en: 'Ear, Nose & Throat' },
    internal: { ar: 'باطنية', en: 'Internal Medicine' },
    family: { ar: 'طب أسرة', en: 'Family Medicine' },
    urology: { ar: 'مسالك بولية', en: 'Urology' },
    gastro: { ar: 'جهاز هضمي', en: 'Gastroenterology' },
    endocrine: { ar: 'غدد صماء وسكري', en: 'Endocrinology & Diabetes' },
    pulmonology: { ar: 'صدرية', en: 'Pulmonology' },
    nephrology: { ar: 'كلى', en: 'Nephrology' },
    oncology: { ar: 'أورام', en: 'Oncology' },
    rheumatology: { ar: 'روماتيزم', en: 'Rheumatology' },
    surgery: { ar: 'جراحة عامة', en: 'General Surgery' },
    physiotherapy: { ar: 'علاج طبيعي', en: 'Physiotherapy' },
    nutrition: { ar: 'تغذية', en: 'Clinical Nutrition' },
    emergency: { ar: 'طوارئ', en: 'Emergency Medicine' },
    hematology: { ar: 'أمراض الدم', en: 'Hematology' },
    infectious_disease: { ar: 'الأمراض المعدية', en: 'Infectious Diseases' },
    vascular_surgery: { ar: 'جراحة الأوعية الدموية', en: 'Vascular Surgery' },
    plastic_surgery: { ar: 'جراحة التجميل والترميم', en: 'Plastic & Reconstructive Surgery' },
    neurosurgery: { ar: 'جراحة المخ والأعصاب', en: 'Neurosurgery' },
    allergy_immunology: { ar: 'الحساسية والمناعة', en: 'Allergy & Immunology' },
    neonatology: { ar: 'حديثو الولادة', en: 'Neonatology' },
    geriatrics: { ar: 'طب الشيخوخة', en: 'Geriatrics' },
    reproductive_medicine: { ar: 'طب الإنجاب وأطفال الأنابيب', en: 'Reproductive Medicine & IVF' },
    clinical_psychology: { ar: 'علم النفس الإكلينيكي', en: 'Clinical Psychology' },
  },
  lab_category: {
    blood: { ar: 'تحاليل الدم', en: 'Blood Tests' },
    hormones: { ar: 'تحاليل الهرمونات', en: 'Hormone Tests' },
    infection: { ar: 'تحاليل العدوى', en: 'Infection Tests' },
    vitamins: { ar: 'تحاليل الفيتامينات', en: 'Vitamin Tests' },
    cardiac: { ar: 'تحاليل القلب', en: 'Cardiac Tests' },
    diabetes: { ar: 'تحاليل السكري', en: 'Diabetes Tests' },
    kidney: { ar: 'تحاليل الكلى', en: 'Kidney Tests' },
    liver: { ar: 'تحاليل الكبد', en: 'Liver Tests' },
    women: { ar: 'تحاليل صحة المرأة', en: "Women's Health Tests" },
    fertility: { ar: 'تحاليل الخصوبة', en: 'Fertility Tests' },
    package: { ar: 'باقات الفحوصات', en: 'Test Packages' },
  },
  radiology_modality: {
    ultrasound: { ar: 'الموجات فوق الصوتية', en: 'Ultrasound' },
    xray: { ar: 'الأشعة السينية', en: 'X-Ray' },
    ct: { ar: 'الأشعة المقطعية', en: 'CT Scan' },
    mri: { ar: 'الرنين المغناطيسي', en: 'MRI' },
    mammography: { ar: 'تصوير الثدي الشعاعي', en: 'Mammography' },
    dexa: { ar: 'قياس كثافة العظام', en: 'Bone Densitometry (DEXA)' },
    pet: { ar: 'التصوير المقطعي بالإصدار البوزيتروني', en: 'PET Scan' },
  },
  nursing_category: {
    vitals: { ar: 'قياس العلامات الحيوية', en: 'Vital Signs' },
    basic_nursing: { ar: 'تمريض أساسي', en: 'Basic Nursing' },
    advanced_nursing: { ar: 'تمريض متقدم', en: 'Advanced Nursing' },
    specialized_care: { ar: 'رعاية تخصصية', en: 'Specialized Care' },
    wound: { ar: 'العناية بالجروح', en: 'Wound Care' },
    catheter: { ar: 'القسطرة', en: 'Catheter Care' },
    injection: { ar: 'الحقن', en: 'Injections' },
    iv: { ar: 'العلاج الوريدي', en: 'IV Therapy' },
    elderly: { ar: 'رعاية كبار السن', en: 'Elderly Care' },
    baby: { ar: 'رعاية الرضّع', en: 'Baby Care' },
    physio: { ar: 'العلاج الطبيعي', en: 'Physiotherapy' },
    palliative: { ar: 'الرعاية التلطيفية', en: 'Palliative Care' },
  },
  // Keys are the Arabic category strings stored on medicine rows; en is the
  // existing med-i18n vocabulary rendering. A stored category outside this
  // list resolves 'missing' (the row keeps its raw Arabic category).
  pharma_category: {
    'الأدوية والعلاج': { ar: 'الأدوية والعلاج', en: 'Medicine & Treatment' },
    'أدوية ومكملات غذائية': { ar: 'أدوية ومكملات غذائية', en: 'Medicines & Supplements' },
    'المكملات الغذائية': { ar: 'المكملات الغذائية', en: 'Supplements' },
    'الفيتامينات': { ar: 'الفيتامينات', en: 'Vitamins' },
    'مسكنات الألم': { ar: 'مسكنات الألم', en: 'Pain Relief' },
    'البرد والإنفلونزا': { ar: 'البرد والإنفلونزا', en: 'Cold & Flu' },
    'المضادات الحيوية': { ar: 'المضادات الحيوية', en: 'Antibiotics' },
    'الحساسية': { ar: 'الحساسية', en: 'Allergy' },
    'الجهاز الهضمي': { ar: 'الجهاز الهضمي', en: 'Digestive Health' },
    'القلب وضغط الدم': { ar: 'القلب وضغط الدم', en: 'Heart & Blood Pressure' },
    'السكري': { ar: 'السكري', en: 'Diabetes Care' },
    'الأم والطفل': { ar: 'الأم والطفل', en: 'Mother & Baby' },
    'مستلزمات الأطفال': { ar: 'مستلزمات الأطفال', en: 'Baby Essentials' },
    'حليب الأطفال': { ar: 'حليب الأطفال', en: 'Baby Formula' },
    'الحفاضات': { ar: 'الحفاضات', en: 'Diapers' },
    'العناية بالبشرة': { ar: 'العناية بالبشرة', en: 'Skin Care' },
    'العناية بالشعر': { ar: 'العناية بالشعر', en: 'Hair Care' },
    'العناية الشخصية': { ar: 'العناية الشخصية', en: 'Personal Care' },
    'العناية بالفم والأسنان': { ar: 'العناية بالفم والأسنان', en: 'Oral Care' },
    'المستلزمات الطبية': { ar: 'المستلزمات الطبية', en: 'Medical Supplies' },
    'الأجهزة الطبية': { ar: 'الأجهزة الطبية', en: 'Medical Devices' },
    'التغذية': { ar: 'التغذية', en: 'Nutrition' },
    'التجميل': { ar: 'التجميل', en: 'Beauty' },
    'العطور': { ar: 'العطور', en: 'Fragrances' },
    'العدسات اللاصقة': { ar: 'العدسات اللاصقة', en: 'Contact Lenses' },
    'الإسعافات الأولية': { ar: 'الإسعافات الأولية', en: 'First Aid' },
  },
};

/**
 * Egypt overrides — genuinely standard Egyptian clinical usage only, each
 * one a reviewer-flagged dialect variant. Everything not listed here uses
 * the shared standard term (`source: 'base'`), which is the truthful state:
 * most family names are identical in Egyptian and Saudi clinical Arabic.
 */
const MARKET_OVERRIDES: Record<string, Partial<Record<CatalogueFamily, Record<string, LabelPair>>>> = {
  EG: {
    specialty: {
      obgyn: { ar: 'نساء وتوليد', en: 'Obstetrics & Gynecology' },
      internal: { ar: 'باطنة', en: 'Internal Medicine' },
      neurology: { ar: 'مخ وأعصاب', en: 'Neurology' },
      psychiatry: { ar: 'نفسية وعصبية', en: 'Psychiatry' },
      nutrition: { ar: 'تغذية علاجية', en: 'Clinical Nutrition' },
      geriatrics: { ar: 'طب المسنين', en: 'Geriatrics' },
      neonatology: { ar: 'حديثي الولادة', en: 'Neonatology' },
      reproductive_medicine: { ar: 'أطفال الأنابيب والحقن المجهري', en: 'Reproductive Medicine & IVF' },
    },
    lab_category: {
      package: { ar: 'باقات التحاليل', en: 'Test Packages' },
    },
    radiology_modality: {
      ultrasound: { ar: 'سونار', en: 'Ultrasound' },
      mammography: { ar: 'ماموجرام', en: 'Mammography' },
      dexa: { ar: 'ديكسا (قياس كثافة العظام)', en: 'Bone Densitometry (DEXA)' },
      pet: { ar: 'مسح بوزيتروني (PET-CT)', en: 'PET Scan' },
    },
    nursing_category: {
      wound: { ar: 'غيار الجروح', en: 'Wound Care' },
      iv: { ar: 'محاليل وريدية', en: 'IV Therapy' },
      elderly: { ar: 'رعاية المسنين', en: 'Elderly Care' },
    },
    // pharma_category: no Egyptian override claimed yet — see FAMILY_LABEL_GAPS.
  },
};

/** Named gaps: labels deliberately NOT invented. A missing entry is a data task, not a translation guess. */
export const FAMILY_LABEL_GAPS: readonly string[] = [
  'pharma_category: pack covers the top-level Arabic category strings in the existing med-i18n vocabulary only; stored sub_category/sub_sub_category values and any Egypt retail taxonomy are unlabelled (resolve missing) until the EG pharmacy catalogue source is decided',
  'pharma_category EG: no Egyptian variant claimed — category wording is shared standard Arabic until an EG source pack exists',
  'specialty dermatology EG: Egyptian clinics often sign «جلدية وتناسلية»; not adopted because it widens the specialty scope beyond the seed concept — reviewer/owner call',
  'radiology_modality pet: base ar is the formal term; EG override is centre usage — reviewer to confirm preferred patient wording',
  'lab_category/radiology body_part: body_part values (abdomen, spine, …) have no family label pack yet; rows keep their own name_ar/name_en',
];

/**
 * Resolve one family label for a market (default: the request's resolved
 * market; no context = base pack, the legacy Saudi behaviour). An override
 * is returned ONLY for its own market; an unknown market gets the base pack,
 * never another market's variant.
 */
export function familyLabel(family: CatalogueFamily, key: unknown, marketId?: string | null): FamilyLabel {
  const k = typeof key === 'string' ? key.trim() : '';
  const market = (marketId ?? currentMarketContext()?.market_id ?? null) || null;
  const override = market ? MARKET_OVERRIDES[market]?.[family]?.[k] : undefined;
  if (override) return { family, key: k, market_id: market, ar: override.ar, en: override.en, source: 'market', market_variant: true };
  const base = BASE[family]?.[k];
  if (base) return { family, key: k, market_id: market, ar: base.ar, en: base.en, source: 'base', market_variant: false };
  return { family, key: k, market_id: market, ar: null, en: null, source: 'missing', market_variant: false };
}

/** The full label pack a market is served (base with its own overrides applied) — for pack inspection/tests. */
export function familyLabelPack(marketId: string): Record<CatalogueFamily, Record<string, FamilyLabel>> {
  const out = {} as Record<CatalogueFamily, Record<string, FamilyLabel>>;
  for (const family of Object.keys(BASE) as CatalogueFamily[]) {
    out[family] = {};
    for (const key of Object.keys(BASE[family])) out[family][key] = familyLabel(family, key, marketId);
  }
  return out;
}
