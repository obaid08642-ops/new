import { SeedLocation } from './saudi-locations.data';

/**
 * EG-11: manually verified Egypt rows — places that are real, needed, and
 * absent from the derived sources, added one by one with a cited source per
 * row. A row belongs here only with (a) a named source for existence/name,
 * (b) a named source for parentage, and (c) coordinates from a named source.
 * Anything weaker stays a named gap, never a guessed row.
 *
 * The New Administrative Capital is the founding case: GeoNames Egypt has
 * zero hits for it (EG-6 derivation report, spot check), so it cannot be
 * derived. It already exists in the QA-fixed Egypt tree as eg-cai-02; this
 * file is the verified record that tree row must match (the spec pins the
 * equality), not a second copy to seed — seeding it twice would duplicate
 * the code. If the tree row is ever re-derived, this record is the source
 * it is re-derived from.
 */
export interface ManualVerifiedLocation extends SeedLocation {
  verification: {
    /** What each cited source actually establishes — no stronger claim. */
    name_source: string;
    parentage_source: string;
    coordinates_source: string;
    /** COD-AB spatial check of the coordinate point (EG-11 join). */
    cod_ab_check: string;
    verified_on: string;
  };
}

export const EGYPT_MANUAL_VERIFIED: ManualVerifiedLocation[] = [
  {
    code: 'eg-cai-02',
    name_ar: 'العاصمة الإدارية الجديدة',
    name_en: 'New Administrative Capital',
    type: 'city',
    // Cairo governorate (adm1). In COD-AB the point falls in Cairo adm2
    // EGY.001.047 'Zemam Out' (الظهير الصحراوي لمحافظة القاهرة, the
    // governorate desert hinterland) — there is no dedicated adm2 unit for
    // the city yet, so the city hangs directly under the governorate region,
    // exactly like the other Cairo cities in the seed tree.
    parent_code: 'eg-cai',
    // Officially renamed 'The New Capital' / العاصمة الجديدة on 2025-11-08;
    // the long name stays primary (still the common/search name), the new
    // official name is an alias so both resolve.
    aliases: ['العاصمة الجديدة', 'The New Capital'],
    coordinates: { lat: 30.02194, lng: 31.755 },
    is_active: true,
    verification: {
      name_source:
        'ACUD (Administrative Capital for Urban Development, the state developer) official site acud.eg, retrieved 2026-12-10: "developing Egypt\'s New Capital"; rename to The New Capital / العاصمة الجديدة on 2025-11-08 per the city authority announcement as reported in the reference entry below.',
      parentage_source:
        'Cairo Governorate: Encyclopaedia Britannica, "New Administrative Capital (NAC), city, Al-Qahirah muhafazah (governorate), Egypt" (britannica.com/place/New-Administrative-Capital); ACUD site address "New Capital, Cairo, Egypt" (acud.eg, retrieved 2026-12-10).',
      coordinates_source:
        '30.02194, 31.755 (30°01′19″N 31°45′18″E), reference entry "The New Capital" (en.wikipedia.org/wiki/The_New_Capital, retrieved 2026-12-10); identical to the point already carried by the QA-fixed tree row eg-cai-02.',
      cod_ab_check:
        'EG-11 point-in-polygon against OCHA COD-AB Egypt (CAPMAS; SALB): adm1 EGY.001 Cairo, adm2 EGY.001.047 Zemam Out (srcid 199), adm3 EGY.001.047.001 الظهير الصحراوى لمحافظه القاهره (srcid 019999) — spatially inside Cairo governorate, consistent with the cited parentage.',
      verified_on: '2026-12-10',
    },
  },
];
