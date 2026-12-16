/**
 * Egypt clean seed composition (Phase 1 item 16 cutover step).
 *
 * Composes ONE picker-shaped Egypt seed exclusively from original-source
 * layers already derived in this repo — never from the QA-fixed Egypt tree
 * (egypt-locations.data.ts, extracted from another product's unlicensed
 * composite; that tree is a comparison reference only and must not ship as
 * the launch tree):
 *
 *   1. Official core (egypt-official.data.ts): 27 governorates + 367
 *      qism/markaz units from the CAPMAS administrative-units directory
 *      Jan-2023 (attribution required by the directory itself —
 *      CAPMAS_ATTRIBUTION_*), OCHA COD-AB Egypt via HDX (dataset_source
 *      CAPMAS, CC BY-IGO — COD_AB_ATTRIBUTION_*) and the GeoNames Egypt
 *      dump (CC BY 4.0 — GEONAMES_ATTRIBUTION_*).
 *   2. Villages (egypt-villages.data.ts): GeoNames PPL rows (CC BY 4.0)
 *      with official COD-AB point-in-polygon parentage (CC BY-IGO).
 *      Only parent_review='ok' rows whose official adm2 srcid resolves to
 *      an official-core unit are composed, re-parented onto that unit —
 *      the old seed-city grouping code is dropped, not carried over.
 *   3. District candidates (egypt-district-candidates.data.ts): GeoNames
 *      PPLX neighbourhood rows (CC BY 4.0), parented onto the nearest
 *      official-core unit inside the same governorate (deterministic,
 *      distance stamped). Same-name duplicates under one parent are held
 *      and counted, never merged or renamed.
 *
 * Every row is is_active=false. Egypt stays draft/unserved: this module
 * composes and censuses the seed; wiring it into LocationService seeding
 * remains behind the Egypt market-activation flags plus the legal
 * attribution review (CAPMAS bulk republication) named in item 16.
 * English names joined from COD-AB by code only stay flagged
 * (en_unverified) so display can hold them until name review.
 */
import { SeedLocation } from './saudi-locations.data';
import {
  EGYPT_OFFICIAL_ADM2_UNITS,
  EGYPT_OFFICIAL_GOVERNORATES,
  EGYPT_OFFICIAL_SOURCE,
} from './egypt-official.data';
import { EGYPT_VILLAGES_SEED, EGYPT_VILLAGES_SOURCE } from './egypt-villages.data';
import {
  EGYPT_DISTRICT_CANDIDATES,
  EGYPT_DISTRICT_CANDIDATES_SOURCE,
} from './egypt-district-candidates.data';

export const EGYPT_CLEAN_SEED_SOURCE =
  `egypt-clean-seed[${EGYPT_OFFICIAL_SOURCE};${EGYPT_VILLAGES_SOURCE};` +
  `${EGYPT_DISTRICT_CANDIDATES_SOURCE}]`;

export type EgyptCleanLayer =
  | 'official-core'
  | 'geonames-village-codab-parentage'
  | 'geonames-district-candidate';

export interface EgyptCleanSeedRow extends SeedLocation {
  source_layer: EgyptCleanLayer;
  /** True when name_en came from a COD-AB code join with no GeoNames
   *  cross-check (official core only); hold from display until reviewed. */
  en_unverified: boolean;
  /** District candidates only: distance to the assigned official unit. */
  parent_distance_km?: number;
}

export interface EgyptCleanSeedCensus {
  total: number;
  country: number;
  regions: number;
  cities: number;
  districts: number;
  sub_areas: number;
  en_unverified_cities: number;
  villages_held_parent_review: number;
  villages_held_unresolved_official_unit: number;
  districts_held_duplicate_name_under_parent: number;
  districts_held_no_official_unit_in_governorate: number;
}

function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

function normalizeAr(name: string): string {
  return name
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

export function composeEgyptCleanSeed(): {
  rows: EgyptCleanSeedRow[];
  census: EgyptCleanSeedCensus;
} {
  const rows: EgyptCleanSeedRow[] = [
    {
      code: 'eg',
      name_ar: 'جمهورية مصر العربية',
      name_en: 'Egypt',
      type: 'country',
      parent_code: null,
      aliases: ['مصر', 'Egypt'],
      is_active: false,
      source_layer: 'official-core',
      en_unverified: false,
    },
  ];

  for (const gov of EGYPT_OFFICIAL_GOVERNORATES) {
    rows.push({
      code: gov.region_code,
      name_ar: gov.name_ar,
      name_en: gov.name_en,
      type: 'region',
      parent_code: 'eg',
      aliases: [],
      coordinates: gov.coordinates,
      is_active: false,
      source_layer: 'official-core',
      en_unverified: false,
    });
  }

  const unitByCapmasCode = new Map<string, string>();
  for (const unit of EGYPT_OFFICIAL_ADM2_UNITS) {
    unitByCapmasCode.set(unit.capmas_code, unit.code);
    rows.push({
      code: unit.code,
      name_ar: unit.name_ar,
      name_en: unit.name_en,
      type: 'city',
      parent_code: unit.governorate_code,
      aliases: [],
      ...(unit.coordinates ? { coordinates: unit.coordinates } : {}),
      is_active: false,
      source_layer: 'official-core',
      en_unverified: unit.en_source === 'cod_ab_srcid_unverified',
    });
  }

  let villagesHeldReview = 0;
  let villagesHeldUnresolved = 0;
  for (const village of EGYPT_VILLAGES_SEED) {
    if (village.parent_review !== 'ok') {
      villagesHeldReview += 1;
      continue;
    }
    const srcid = village.official_adm2_srcid?.padStart(4, '0');
    const parent = srcid ? unitByCapmasCode.get(srcid) : undefined;
    if (!parent) {
      villagesHeldUnresolved += 1;
      continue;
    }
    rows.push({
      code: village.code,
      name_ar: village.name_ar,
      name_en: village.name_en,
      type: 'sub_area',
      parent_code: parent,
      aliases: [],
      coordinates: village.coordinates,
      is_active: false,
      source_layer: 'geonames-village-codab-parentage',
      en_unverified: false,
    });
  }

  const unitsByGovernorate = new Map<string, typeof EGYPT_OFFICIAL_ADM2_UNITS>();
  for (const unit of EGYPT_OFFICIAL_ADM2_UNITS) {
    const list = unitsByGovernorate.get(unit.governorate_code) ?? [];
    list.push(unit);
    unitsByGovernorate.set(unit.governorate_code, list);
  }

  let districtsHeldDuplicate = 0;
  let districtsHeldNoUnit = 0;
  const districtNamesUnderParent = new Set<string>();
  for (const candidate of EGYPT_DISTRICT_CANDIDATES) {
    const units = (unitsByGovernorate.get(candidate.governorate_code) ?? [])
      .filter((u) => u.coordinates !== null);
    if (units.length === 0 || !candidate.coordinates) {
      districtsHeldNoUnit += 1;
      continue;
    }
    let nearest = units[0];
    let nearestKm = Number.POSITIVE_INFINITY;
    for (const unit of units) {
      const km = haversineKm(candidate.coordinates, unit.coordinates as { lat: number; lng: number });
      if (km < nearestKm) {
        nearestKm = km;
        nearest = unit;
      }
    }
    const nameKey = `${nearest.code}|${normalizeAr(candidate.name_ar)}`;
    if (districtNamesUnderParent.has(nameKey)) {
      districtsHeldDuplicate += 1;
      continue;
    }
    districtNamesUnderParent.add(nameKey);
    rows.push({
      code: candidate.code,
      name_ar: candidate.name_ar,
      name_en: candidate.name_en,
      type: 'district',
      parent_code: nearest.code,
      aliases: [],
      coordinates: candidate.coordinates,
      is_active: false,
      source_layer: 'geonames-district-candidate',
      en_unverified: false,
      parent_distance_km: Math.round(nearestKm * 10) / 10,
    });
  }

  const count = (type: SeedLocation['type']) =>
    rows.filter((r) => r.type === type).length;
  return {
    rows,
    census: {
      total: rows.length,
      country: count('country'),
      regions: count('region'),
      cities: count('city'),
      districts: count('district'),
      sub_areas: count('sub_area'),
      en_unverified_cities: rows.filter((r) => r.type === 'city' && r.en_unverified).length,
      villages_held_parent_review: villagesHeldReview,
      villages_held_unresolved_official_unit: villagesHeldUnresolved,
      districts_held_duplicate_name_under_parent: districtsHeldDuplicate,
      districts_held_no_official_unit_in_governorate: districtsHeldNoUnit,
    },
  };
}
