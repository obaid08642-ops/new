#!/usr/bin/env ts-node
/**
 * EG-11 generator: official parentage join for the EG-6 Egypt villages.
 *
 * Source of truth is the OCHA COD-AB Egypt boundaries (HDX dataset
 * cod-ab-egy, dataset_source "CAPMAS; SALB", licence CC BY-IGO — see
 * src/modules/location/derivation/location-attribution.ts). Download
 * (ops step, dated + checksummed):
 *   curl -L -o egy_admin_boundaries.geojson.zip \
 *     https://data.humdata.org/dataset/b90d81ba-7c7a-4283-9899-827480d80a79/resource/03367e47-700f-4a04-a9e7-9d789c036425/download/egy_admin_boundaries.geojson.zip
 *   unzip egy_admin_boundaries.geojson.zip egy_admin2.geojson egy_admin3.geojson
 *
 * Run:
 *   npx ts-node -T scripts/geo/join-egypt-villages-codab.ts \
 *     --villages=src/modules/location/seeds/egypt-villages.data.ts \
 *     --seed=src/modules/location/seeds/egypt-locations.data.ts \
 *     --adm2=/path/egy_admin2.geojson --adm3=/path/egy_admin3.geojson \
 *     --out=src/modules/location/seeds/egypt-villages.data.ts \
 *     --report=/path/parentage-report.json \
 *     --retrieved=YYYY-MM-DD --zip-sha256=<sha256 of the geojson zip>
 *
 * Method (measured in the report, never claimed): point-in-polygon of each
 * village point against COD-AB adm2 + adm3; exactly-one-hit rows get the
 * official adm1/adm2/adm3 stamp and a grouping city inside the official
 * governorate (see derivation/egypt-parentage-join.ts for the exact rules).
 * Zero/multi-hit rows keep their EG-6 stamp byte-for-byte. Rows that the
 * official join reveals as same-name duplicates under one parent are held
 * (parent_review='duplicate_same_official_parent'), never silently merged.
 */
import * as fs from 'fs';
import {
  CodAbIndex,
  resolveVillageParentage,
  type CodAbFeature,
  type SeedCity,
} from '../../src/modules/location/derivation/egypt-parentage-join';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const i = a.indexOf('=');
    return [a.slice(2, i), a.slice(i + 1)];
  }),
);
for (const k of ['villages', 'seed', 'adm2', 'adm3', 'out', 'report']) {
  if (!args[k]) throw new Error(`--${k}=<path> is required`);
}
const retrieved = args.retrieved || 'unknown';
const zipSha = args['zip-sha256'] || 'unknown';

interface VillageRow {
  code: string; name_ar: string; name_en: string; parent_code: string;
  lat: number; lng: number; geoname_id: number; governorate_code: string;
  parent_distance_km: number; parent_review: string;
}

const unescape = (s: string) => s.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
const esc = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t');

function parseVillages(text: string): VillageRow[] {
  const rows: VillageRow[] = [];
  const re = /\{ code: '(eg-gn-\d+)', name_ar: '((?:[^'\\]|\\.)*)', name_en: '((?:[^'\\]|\\.)*)', type: 'sub_area', parent_code: '([^']+)', aliases: \[\], coordinates: \{ lat: ([\d.-]+), lng: ([\d.-]+) \}, is_active: false, geoname_id: (\d+), governorate_code: '([^']+)'(?:, geonames_governorate_code: '([^']+)')?, parent_method: '[^']+'(?:, parent_grouping: '[^']+')?, parent_distance_km: ([\d.]+|null), parent_review: '([^']+)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    rows.push({
      code: m[1], name_ar: unescape(m[2]), name_en: unescape(m[3]), parent_code: m[4],
      lat: Number(m[5]), lng: Number(m[6]), geoname_id: Number(m[7]),
      // On a re-run the GeoNames governorate is the preserved field, so the
      // correction stamp reproduces byte-identically (idempotent generator).
      governorate_code: m[9] ?? m[8],
      parent_distance_km: m[10] === 'null' ? 0 : Number(m[10]),
      parent_review: m[11],
    });
  }
  return rows;
}

function parseCities(text: string): SeedCity[] {
  const cities: SeedCity[] = [];
  const re = /\{ code: '([^']+)', name_ar: '(?:[^'\\]|\\.)*', name_en: '((?:[^'\\]|\\.)*)', type: 'city', parent_code: '([^']+)', aliases: \[[^\]]*\](?:, coordinates: \{ lat: ([\d.-]+), lng: ([\d.-]+) \})?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    cities.push({
      code: m[1], name_en: unescape(m[2]), parent_code: m[3],
      coordinates: m[4] ? { lat: Number(m[4]), lng: Number(m[5]) } : null,
    });
  }
  return cities;
}

function loadFeatures(path: string): CodAbFeature[] {
  const doc = JSON.parse(fs.readFileSync(path, 'utf8'));
  if (!Array.isArray(doc.features)) throw new Error(`${path}: no features array`);
  return doc.features;
}

function main(): void {
  const villages = parseVillages(fs.readFileSync(args.villages, 'utf8'));
  const cities = parseCities(fs.readFileSync(args.seed, 'utf8'));
  if (villages.length === 0) throw new Error('no villages parsed');
  if (cities.length === 0) throw new Error('no seed cities parsed');
  const adm2Features = loadFeatures(args.adm2);
  const adm3Features = loadFeatures(args.adm3);
  const adm2Index = new CodAbIndex(adm2Features);
  const adm3Index = new CodAbIndex(adm3Features);

  const report: Record<string, unknown> = {
    source: 'OCHA COD-AB Egypt (HDX cod-ab-egy), dataset_source CAPMAS; SALB',
    licence: 'CC BY-IGO (Creative Commons Attribution for Intergovernmental Organisations)',
    retrieved,
    geojson_zip_sha256: zipSha,
    adm2_units: adm2Features.length,
    adm3_units: adm3Features.length,
    villages_in: villages.length,
  };
  const outcomes: Record<string, number> = {};
  const govCorrections: Record<string, number> = {};
  const noHit: string[] = [];
  let parentChanged = 0;
  let heldBefore = 0;
  let heldUnheld = 0;
  let adm3Stamped = 0;
  let zemamOut = 0;

  const resolved = villages.map((v) => {
    if (v.parent_review !== 'ok') heldBefore++;
    const r = resolveVillageParentage(
      {
        code: v.code, parent_code: v.parent_code, governorate_code: v.governorate_code,
        parent_distance_km: v.parent_distance_km, parent_review: v.parent_review,
        coordinates: { lat: v.lat, lng: v.lng },
      },
      adm2Index.lookup(v.lng, v.lat),
      adm3Index.lookup(v.lng, v.lat),
      cities,
    );
    outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
    if (r.outcome === 'no_polygon_hit' || r.outcome === 'multiple_polygon_hits') noHit.push(v.code);
    if (r.parent_code !== v.parent_code) parentChanged++;
    if (v.parent_review !== 'ok' && r.parent_review === 'ok') heldUnheld++;
    if (r.official_adm3_pcode) adm3Stamped++;
    if (r.official_adm2_name === 'Zemam Out') zemamOut++;
    if (r.geonames_governorate_code) {
      const key = `${r.geonames_governorate_code}->${r.governorate_code}`;
      govCorrections[key] = (govCorrections[key] ?? 0) + 1;
    }
    return { v, r };
  });

  // Same-name duplicates revealed by official parentage: hold all but the
  // first (file order = geoname order), never merge or rename.
  const seen = new Map<string, string>();
  const duplicatesHeld: string[] = [];
  for (const { v, r } of resolved) {
    for (const key of [`${r.parent_code}|ar|${v.name_ar.trim()}`, `${r.parent_code}|en|${v.name_en.trim().toLowerCase()}`]) {
      const first = seen.get(key);
      if (first && first !== v.code) {
        if (r.parent_review === 'ok') {
          r.parent_review = 'duplicate_same_official_parent';
          duplicatesHeld.push(v.code);
        }
      } else if (!first) seen.set(key, v.code);
    }
  }

  const lines = resolved.map(({ v, r }) => {
    const official = r.official_adm2_pcode
      ? `, official_adm1_pcode: '${r.official_adm1_pcode}', official_adm2_pcode: '${r.official_adm2_pcode}', official_adm2_name: '${esc(r.official_adm2_name ?? '')}', official_adm2_srcid: '${r.official_adm2_srcid}'` +
        (r.official_adm3_pcode
          ? `, official_adm3_pcode: '${r.official_adm3_pcode}', official_adm3_name_ar: '${esc(r.official_adm3_name_ar ?? '')}', official_adm3_srcid: '${r.official_adm3_srcid}'`
          : '')
      : '';
    const geoGov = r.geonames_governorate_code
      ? `, geonames_governorate_code: '${r.geonames_governorate_code}'`
      : '';
    return `  { code: '${v.code}', name_ar: '${esc(v.name_ar)}', name_en: '${esc(v.name_en)}', type: 'sub_area', parent_code: '${r.parent_code}', aliases: [], coordinates: { lat: ${v.lat}, lng: ${v.lng} }, is_active: false, geoname_id: ${v.geoname_id}, governorate_code: '${r.governorate_code}'${geoGov}, parent_method: '${r.parent_method}', parent_grouping: '${r.parent_grouping}', parent_distance_km: ${r.parent_distance_km === null ? 'null' : r.parent_distance_km}, parent_review: '${r.parent_review}'${official} },`;
  });

  const seedable = resolved.filter(({ r }) => r.parent_review === 'ok').length;
  Object.assign(report, {
    outcomes,
    official_join: (outcomes.official_adm2_city_match ?? 0) + (outcomes.official_nearest_city_grouping ?? 0),
    adm3_stamped: adm3Stamped,
    zemam_out_adm2: zemamOut,
    governorate_corrections_total: Object.values(govCorrections).reduce((a, b) => a + b, 0),
    governorate_corrections: govCorrections,
    parent_code_changed: parentChanged,
    held_before: heldBefore,
    held_unheld_by_official_join: heldUnheld,
    duplicates_held: duplicatesHeld,
    no_official_join_codes: noHit,
    seedable_after: seedable,
    held_after: villages.length - seedable,
  });

  const header = `/**
 * GENERATED by scripts/geo/derive-egypt-locations.mjs (EG-6) and
 * scripts/geo/join-egypt-villages-codab.ts (EG-11) — do not hand-edit.
 * Egypt villages derived from GeoNames PPL rows: ${villages.length} rows.
 * Source: GeoNames Egypt dump retrieved 2026-12-10 (EG.zip sha256 649db62d50fc3f7ff02023c675c73cfa8b9277b0b548079f019da4383d5af2cd),
 * CC BY 4.0 — attribution (GEONAMES_ATTRIBUTION_*) must display wherever
 * these rows/points are shown.
 * Official parentage (EG-11): point-in-polygon against OCHA COD-AB Egypt
 * adm2/adm3 (HDX cod-ab-egy, dataset_source CAPMAS; SALB, retrieved
 * ${retrieved}, geojson zip sha256 ${zipSha}), licence CC BY-IGO —
 * attribution (COD_AB_ATTRIBUTION_*) must display wherever the official
 * assignment is shown. parent_method='cod_ab_adm2_point_in_polygon' rows
 * carry official_adm1/adm2/adm3 p-codes + CAPMAS srcids; parent_code is the
 * seed-city grouping inside the official governorate (parent_grouping says
 * how it was chosen — it is not itself the official unit). Rows with no
 * polygon hit keep their EG-6 nearest-city stamp exactly. Rows are
 * is_active=false and are seeded only behind the Egypt market-activation
 * flags in LocationService; parent_review != 'ok' rows are held.
 */
import { SeedLocation } from './saudi-locations.data';

export const EGYPT_VILLAGES_SOURCE = 'geonames-eg-2026-12-10+cod-ab-egy-${retrieved}';

export interface DerivedVillage extends SeedLocation {
  geoname_id: number;
  /** Official COD-AB adm1 governorate when joined; GeoNames admin1 otherwise. */
  governorate_code: string;
  /** GeoNames admin1 governorate, present only when the official join corrected it. */
  geonames_governorate_code?: string;
  parent_method: 'cod_ab_adm2_point_in_polygon' | 'nearest_city_same_governorate';
  /** How parent_code (the seed-city grouping) was chosen; the official unit is in official_adm*. */
  parent_grouping:
    | 'official_adm2_city_match'
    | 'nearest_city_in_official_governorate'
    | 'nearest_city_same_governorate';
  /** Distance to the grouping city; null when that city has no centre point. */
  parent_distance_km: number | null;
  /**
   * 'ok' = seedable behind the flags. 'far_from_nearest_city' = EG-6 hold
   * (no official join and >50 km from the nearest city).
   * 'duplicate_same_official_parent' = same-name duplicate revealed by the
   * official join; held, never merged or renamed.
   */
  parent_review: 'ok' | 'far_from_nearest_city' | 'duplicate_same_official_parent';
  official_adm1_pcode?: string;
  official_adm2_pcode?: string;
  official_adm2_name?: string;
  /** CAPMAS source id of the adm2 unit (adm2_srcid in COD-AB). */
  official_adm2_srcid?: string;
  official_adm3_pcode?: string;
  official_adm3_name_ar?: string;
  official_adm3_srcid?: string;
}

export const EGYPT_VILLAGES_SEED: DerivedVillage[] = [
`;
  fs.writeFileSync(args.out, header + lines.join('\n') + '\n];\n');
  fs.writeFileSync(args.report, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}

main();
