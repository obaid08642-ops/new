import { SeedLocation } from './saudi-locations.data';

/**
 * Bahrain geography for the BH internal test market (FIX-PROGRAMME M-09, finding F-15),
 * in the same shape as the launch market's central seed beside this file: a country
 * root, the four governorates as regions, their cities, and a first set of districts
 * for the two largest cities. Seeded insert-only by LocationService, and only where
 * MARKETS_INTERNAL_TEST=yes (the same gate as the BH market itself), so production
 * never carries these rows until a real BH launch is decided.
 *
 * Provenance (checked 2026-12-04): the four-governorate structure and the
 * city-to-governorate assignments follow the published administrative division of
 * Bahrain (the former Central Governorate was dissolved in 2014); coordinates are
 * the GeoNames populated-place points for each city. Two assignments are the ones
 * sloppy sources get wrong, so they are pinned in the seed spec: Jidhafs and Sitra's
 * main settlements sit in the Capital Governorate (Sitra island is split — its
 * southern villages belong to the Southern Governorate; the city row follows its
 * largest settlement, Al Kharijiya, in the north), and Sanabis and A'ali sit in the
 * Northern Governorate. District rows carry no coordinates, exactly like the launch
 * seed's districts. Nothing here is a claim about Bahraini regulators or licensing —
 * real BH regulator data is a separate owner/legal input (programme item E-09).
 */

/** Provenance stamped on every row this pack writes, so the launch seed's legacy cleanup never retires them. */
export const BAHRAIN_LOCATIONS_SOURCE = 'bh-internal-test-seed';

export const BAHRAIN_LOCATIONS_SEED: SeedLocation[] = [
  { code: 'bh', name_ar: 'مملكة البحرين', name_en: 'Kingdom of Bahrain', type: 'country', parent_code: null, aliases: ['البحرين', 'Bahrain'], is_active: true },

  { code: 'bh-capital-governorate', name_ar: 'محافظة العاصمة', name_en: 'Capital Governorate', type: 'region', parent_code: 'bh', aliases: [], is_active: true },
  { code: 'bh-muharraq-governorate', name_ar: 'محافظة المحرق', name_en: 'Muharraq Governorate', type: 'region', parent_code: 'bh', aliases: [], is_active: true },
  { code: 'bh-northern-governorate', name_ar: 'المحافظة الشمالية', name_en: 'Northern Governorate', type: 'region', parent_code: 'bh', aliases: [], is_active: true },
  { code: 'bh-southern-governorate', name_ar: 'المحافظة الجنوبية', name_en: 'Southern Governorate', type: 'region', parent_code: 'bh', aliases: [], is_active: true },

  // Capital Governorate
  { code: 'bh-manama', name_ar: 'المنامة', name_en: 'Manama', type: 'city', parent_code: 'bh-capital-governorate', aliases: [], coordinates: { lat: 26.2285, lng: 50.586 }, is_active: true },
  { code: 'bh-jidhafs', name_ar: 'جدحفص', name_en: 'Jidhafs', type: 'city', parent_code: 'bh-capital-governorate', aliases: [], coordinates: { lat: 26.21861, lng: 50.54778 }, is_active: true },
  { code: 'bh-tubli', name_ar: 'توبلي', name_en: 'Tubli', type: 'city', parent_code: 'bh-capital-governorate', aliases: [], coordinates: { lat: 26.18694, lng: 50.54944 }, is_active: true },
  { code: 'bh-sitra', name_ar: 'سترة', name_en: 'Sitra', type: 'city', parent_code: 'bh-capital-governorate', aliases: ['Sitrah'], coordinates: { lat: 26.16361, lng: 50.60472 }, is_active: true },

  { code: 'bh-manama-001', name_ar: 'الجفير', name_en: 'Al Juffair District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-002', name_ar: 'العدلية', name_en: 'Adliya District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-003', name_ar: 'الحورة', name_en: 'Hoora District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-004', name_ar: 'السيف', name_en: 'Seef District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-005', name_ar: 'القضيبية', name_en: 'Gudaibiya District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-006', name_ar: 'السلمانية', name_en: 'Salmaniya District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-007', name_ar: 'الماحوز', name_en: 'Mahooz District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-008', name_ar: 'رأس رمان', name_en: 'Ras Rumman District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-009', name_ar: 'النعيم', name_en: 'Naim District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },
  { code: 'bh-manama-010', name_ar: 'المنطقة الدبلوماسية', name_en: 'Diplomatic Area District', type: 'district', parent_code: 'bh-manama', aliases: [], is_active: true },

  // Muharraq Governorate
  { code: 'bh-muharraq', name_ar: 'المحرق', name_en: 'Muharraq', type: 'city', parent_code: 'bh-muharraq-governorate', aliases: ['Al Muharraq'], coordinates: { lat: 26.25722, lng: 50.61194 }, is_active: true },
  { code: 'bh-al-hidd', name_ar: 'الحد', name_en: 'Al Hidd', type: 'city', parent_code: 'bh-muharraq-governorate', aliases: [], coordinates: { lat: 26.24556, lng: 50.65472 }, is_active: true },
  { code: 'bh-arad', name_ar: 'عراد', name_en: 'Arad', type: 'city', parent_code: 'bh-muharraq-governorate', aliases: [], coordinates: { lat: 26.25611, lng: 50.63222 }, is_active: true },
  { code: 'bh-busaiteen', name_ar: 'البسيتين', name_en: 'Busaiteen', type: 'city', parent_code: 'bh-muharraq-governorate', aliases: [], coordinates: { lat: 26.27222, lng: 50.59167 }, is_active: true },
  { code: 'bh-galali', name_ar: 'قلالي', name_en: 'Galali', type: 'city', parent_code: 'bh-muharraq-governorate', aliases: [], coordinates: { lat: 26.26472, lng: 50.65833 }, is_active: true },

  { code: 'bh-muharraq-001', name_ar: 'حالة بو ماهر', name_en: 'Halat Bu Maher District', type: 'district', parent_code: 'bh-muharraq', aliases: [], is_active: true },

  // Northern Governorate
  { code: 'bh-hamad-town', name_ar: 'مدينة حمد', name_en: 'Hamad Town', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.11278, lng: 50.51389 }, is_active: true },
  { code: 'bh-aali', name_ar: 'عالي', name_en: "A'ali", type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.15194, lng: 50.52361 }, is_active: true },
  { code: 'bh-budaiya', name_ar: 'البديع', name_en: 'Budaiya', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.21361, lng: 50.44722 }, is_active: true },
  { code: 'bh-saar', name_ar: 'سار', name_en: 'Saar', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.19694, lng: 50.48 }, is_active: true },
  { code: 'bh-diraz', name_ar: 'الدراز', name_en: 'Diraz', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.21861, lng: 50.45889 }, is_active: true },
  { code: 'bh-barbar', name_ar: 'باربار', name_en: 'Barbar', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.22694, lng: 50.48111 }, is_active: true },
  { code: 'bh-sanabis', name_ar: 'السنابس', name_en: 'Sanabis', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.22861, lng: 50.52667 }, is_active: true },
  { code: 'bh-al-jasra', name_ar: 'الجسرة', name_en: 'Al Jasra', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.16389, lng: 50.45 }, is_active: true },
  { code: 'bh-salmabad', name_ar: 'سلماباد', name_en: 'Salmabad', type: 'city', parent_code: 'bh-northern-governorate', aliases: [], coordinates: { lat: 26.18056, lng: 50.52222 }, is_active: true },

  // Southern Governorate
  { code: 'bh-riffa', name_ar: 'الرفاع', name_en: 'Riffa', type: 'city', parent_code: 'bh-southern-governorate', aliases: [], coordinates: { lat: 26.13, lng: 50.555 }, is_active: true },
  { code: 'bh-isa-town', name_ar: 'مدينة عيسى', name_en: 'Isa Town', type: 'city', parent_code: 'bh-southern-governorate', aliases: [], coordinates: { lat: 26.17361, lng: 50.54778 }, is_active: true },
  { code: 'bh-awali', name_ar: 'عوالي', name_en: 'Awali', type: 'city', parent_code: 'bh-southern-governorate', aliases: [], coordinates: { lat: 26.08444, lng: 50.55056 }, is_active: true },
  { code: 'bh-zallaq', name_ar: 'الزلاق', name_en: 'Zallaq', type: 'city', parent_code: 'bh-southern-governorate', aliases: [], coordinates: { lat: 26.04694, lng: 50.48333 }, is_active: true },
  { code: 'bh-askar', name_ar: 'عسكر', name_en: 'Askar', type: 'city', parent_code: 'bh-southern-governorate', aliases: [], coordinates: { lat: 26.05694, lng: 50.61944 }, is_active: true },
  { code: 'bh-sakhir', name_ar: 'الصخير', name_en: 'Sakhir', type: 'city', parent_code: 'bh-southern-governorate', aliases: [], coordinates: { lat: 26.03333, lng: 50.51667 }, is_active: true },
];
