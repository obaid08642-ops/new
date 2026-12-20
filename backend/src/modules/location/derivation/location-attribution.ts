/**
 * EG-6: provenance + attribution for every derived location layer.
 *
 * Licence duties are part of the data, not documentation garnish:
 * - GeoNames (Egypt villages/district candidates, Gulf skeletons, Egypt
 *   governorate/city centre points) is CC BY 4.0: attribution must be
 *   visible wherever the rows or points are displayed.
 * - OCHA COD-AB Egypt (official village parentage, EG-11; dataset_source
 *   CAPMAS; SALB) is CC BY-IGO: attribution must be visible wherever the
 *   official adm1/adm2/adm3 assignment is displayed.
 * - OpenStreetMap (Saudi districts extract) is ODbL: attribution must be
 *   visible, and a publicly distributed enhanced derived database must be
 *   offered under ODbL — which is why OSM rows stay a separately-sourced
 *   layer (source='osm:…') instead of being merged into the central seed.
 * The strings below are the display strings; LocationController serves
 * them at GET /locations/attribution so web/app pickers render the same
 * text the backend stamps on the rows.
 */

export const GEONAMES_ATTRIBUTION_EN =
  'Place names and coordinates include data from GeoNames (geonames.org), licensed under CC BY 4.0.';
export const GEONAMES_ATTRIBUTION_AR =
  'تتضمن أسماء الأماكن والإحداثيات بيانات من GeoNames (geonames.org) بموجب ترخيص CC BY 4.0.';

export const COD_AB_ATTRIBUTION_EN =
  'Administrative boundaries and official area assignments include data from OCHA COD-AB Egypt (source: CAPMAS; SALB) via the Humanitarian Data Exchange, licensed under CC BY-IGO.';
export const COD_AB_ATTRIBUTION_AR =
  'تتضمن الحدود الإدارية والتوزيع الرسمي للمناطق بيانات من OCHA COD-AB لمصر (المصدر: الجهاز المركزي للتعبئة العامة والإحصاء CAPMAS؛ SALB) عبر منصة البيانات الإنسانية، بموجب ترخيص CC BY-IGO.';

export const CAPMAS_ATTRIBUTION_EN =
  'Official administrative structure (governorates, qism/markaz units and codes) from CAPMAS, Administrative Units Directory, January 2023 edition (Central Agency for Public Mobilization and Statistics, Egypt).';
export const CAPMAS_ATTRIBUTION_AR =
  'الهيكل الإداري الرسمي (المحافظات والأقسام/المراكز والأكواد) من الجهاز المركزي للتعبئة العامة والإحصاء، دليل الوحدات الإدارية، إصدار يناير 2023.';

export const OSM_ATTRIBUTION_EN =
  'District names and points include data from OpenStreetMap contributors, licensed under the ODbL.';
export const OSM_ATTRIBUTION_AR =
  'تتضمن أسماء الأحياء ونقاطها بيانات من مساهمي OpenStreetMap بموجب ترخيص ODbL.';

export interface LocationLayerProvenance {
  layer: string;
  source: string;
  licence: string;
  attribution_en: string;
  attribution_ar: string;
  /** Seeded only behind a market-activation flag; never on by default. */
  activation: string;
}

export const LOCATION_LAYER_PROVENANCE: LocationLayerProvenance[] = [
  {
    layer: 'egypt-villages',
    source: 'GeoNames Egypt dump (EG.zip), PPL rows, retrieved 2026-12-10',
    licence: 'CC BY 4.0',
    attribution_en: GEONAMES_ATTRIBUTION_EN,
    attribution_ar: GEONAMES_ATTRIBUTION_AR,
    activation: 'LOCATIONS_SEED_EGYPT=yes + LOCATIONS_SEED_EGYPT_VILLAGES=yes',
  },
  {
    layer: 'egypt-village-official-parentage',
    source: 'OCHA COD-AB Egypt adm2/adm3 boundaries (HDX cod-ab-egy, dataset_source CAPMAS; SALB, dataset date 2025-04-17), point-in-polygon join retrieved 2026-12-10',
    licence: 'CC BY-IGO',
    attribution_en: COD_AB_ATTRIBUTION_EN,
    attribution_ar: COD_AB_ATTRIBUTION_AR,
    activation: 'LOCATIONS_SEED_EGYPT=yes + LOCATIONS_SEED_EGYPT_VILLAGES=yes (stamped on the village rows)',
  },
  {
    layer: 'egypt-manual-verified',
    source: 'Hand-verified rows with per-row cited sources (seeds/egypt-manual-verified.data.ts): New Administrative Capital — ACUD acud.eg + Britannica parentage + reference coordinates, COD-AB spatial check inside Cairo governorate',
    licence: 'facts cited per row; no bulk licence',
    attribution_en: 'New Administrative Capital verified against ACUD (acud.eg) and Encyclopaedia Britannica.',
    attribution_ar: 'تم التحقق من العاصمة الإدارية الجديدة مقابل شركة العاصمة الإدارية للتنمية العمرانية (acud.eg) والموسوعة البريطانية.',
    activation: 'LOCATIONS_SEED_EGYPT=yes (row already in the Egypt tree as eg-cai-02; verified record, not double-seeded)',
  },
  {
    layer: 'egypt-district-candidates',
    source: 'GeoNames Egypt dump (EG.zip), PPLX rows, retrieved 2026-12-10',
    licence: 'CC BY 4.0',
    attribution_en: GEONAMES_ATTRIBUTION_EN,
    attribution_ar: GEONAMES_ATTRIBUTION_AR,
    activation: 'never seeded directly — review queue for the district layer',
  },
  {
    layer: 'gulf-adm1-skeletons',
    source: 'GeoNames AE/KW/QA/BH/OM dumps, ADM1 rows, retrieved 2026-12-10',
    licence: 'CC BY 4.0',
    attribution_en: GEONAMES_ATTRIBUTION_EN,
    attribution_ar: GEONAMES_ATTRIBUTION_AR,
    activation: 'never seeded — launch-decision gap until official Arabic names are pulled per country',
  },
  {
    layer: 'saudi-osm-districts-extract',
    source: 'OpenStreetMap extract packaged at data/districts-extract.v1.json (159 new cities / 3,010 districts, per-row osm:node/way source)',
    licence: 'ODbL',
    attribution_en: OSM_ATTRIBUTION_EN,
    attribution_ar: OSM_ATTRIBUTION_AR,
    activation: 'ops-run districts import (dry-run default, production confirmation gate); not auto-seeded',
  },
  {
    layer: 'egypt-official-core',
    source: 'CAPMAS Administrative Units Directory Jan-2023 (Arabic names, qism/markaz kinds, official codes; PDF retrieved 2026-12-12) + OCHA COD-AB Egypt adm1/adm2/points (HDX cod-ab-egy, dataset_source CAPMAS; SALB) + GeoNames Egypt dump (governorate Arabic names/points, English-name cross-check), derived by scripts/geo/derive-egypt-official.mjs',
    licence: 'CAPMAS directory: no open licence — administrative facts + codes with the attribution the directory itself requires; bulk verbatim republication pending legal review. COD-AB CC BY-IGO; GeoNames CC BY 4.0',
    attribution_en: CAPMAS_ATTRIBUTION_EN,
    attribution_ar: CAPMAS_ATTRIBUTION_AR,
    activation: 'never seeded directly — clean replacement core for the QA-fixed tree, wired at market-activation cutover after legal attribution review',
  },
  {
    layer: 'egypt-seed-tree',
    source: 'QA-fixed Egypt tree staged in the locations seed-integrity slice; governorate/city centre points matched from GeoNames',
    licence: 'centre points CC BY 4.0 (GeoNames); tree itself pending clean re-derivation per EGYPT-DATA-DERIVATION-AR.md',
    attribution_en: GEONAMES_ATTRIBUTION_EN,
    attribution_ar: GEONAMES_ATTRIBUTION_AR,
    activation: 'LOCATIONS_SEED_EGYPT=yes',
  },
];
