#!/usr/bin/env node
/**
 * EG-6 locations derivation: Egypt villages + district candidates from GeoNames.
 *
 * Source of truth is the GeoNames dump itself (CC BY 4.0), never another
 * product's generated file. Download (ops step, dated + checksummed):
 *   curl -O https://download.geonames.org/export/dump/EG.zip
 *   curl -O https://download.geonames.org/export/dump/admin1CodesASCII.txt
 *   unzip EG.zip   # -> EG.txt (19-column TSV, see download.geonames.org/export/dump/readme.txt)
 *
 * Run:
 *   node scripts/geo/derive-egypt-locations.mjs \
 *     --eg=/path/EG.txt --admin1=/path/admin1CodesASCII.txt \
 *     --seed=src/modules/location/seeds/egypt-locations.data.ts \
 *     --out-villages=src/modules/location/seeds/egypt-villages.data.ts \
 *     --out-candidates=src/modules/location/seeds/egypt-district-candidates.data.ts \
 *     --report=/path/derivation-report.json --retrieved=YYYY-MM-DD --eg-sha256=<sha256 of EG.zip>
 *
 * Method (measured, not claimed — every rejection is counted by reason):
 * - Villages: feature code PPL with an Arabic alternate name and a valid
 *   admin1 (one of the 27 governorates). عزبة (ezba) hamlets are excluded:
 *   they are sub-village hamlets, and including them (4,778 rows) would
 *   inflate the layer far past the official village count (CAPMAS Jan-2023
 *   directory summary: 4,732 villages). Rows whose Arabic name already
 *   exists as a city/district in the same governorate of the staged Egypt
 *   seed are excluded as already-present (Dokki, Helwan, markaz capitals…).
 * - Parentage: GeoNames Egypt rows carry NO admin2/admin3 code (measured:
 *   0 of 11,568 PPL rows), so the governorate (admin1) is the only
 *   authoritative parent GeoNames gives. The village's parent_code is the
 *   nearest seed city/centre INSIDE that governorate and is stamped
 *   parent_method='nearest_city_same_governorate' with its distance. That
 *   is a proximity assignment for filtering, NOT an official markaz
 *   assignment; the official parent needs the CAPMAS directory / OCHA
 *   COD-AB spatial join (named follow-up in the derivation report).
 * - District candidates: feature code PPLX (section of a populated place)
 *   with an Arabic name — a review queue, never seeded directly. Each is
 *   marked existing_name_match when the seed already carries that district
 *   name in the governorate. PPLX is a neighbourhood layer, not the
 *   official قسم (qism) layer (212 qisms, CAPMAS 2023); the two counts are
 *   reported side by side and never conflated.
 * - Codes are eg-gn-<geonameid>: stable across re-derivations, append-only.
 */
import * as fs from 'fs';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const i = a.indexOf('=');
    return [a.slice(2, i), a.slice(i + 1)];
  }),
);
for (const k of ['eg', 'admin1', 'seed', 'out-villages', 'out-candidates', 'report']) {
  if (!args[k]) throw new Error(`--${k}=<path> is required`);
}
const retrieved = args.retrieved || 'unknown';
const egSha = args['eg-sha256'] || 'unknown';

const AR = /[\u0600-\u06FF]/;
export function normalizeArabicName(raw) {
  return String(raw || '')
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^ال(?=\S)/, '');
}
const arabicNames = (alternates) =>
  String(alternates || '').split(',').map((s) => s.trim()).filter((s) => AR.test(s));

function parseGeoNames(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const p = line.split('\t');
    if (p.length !== 19) continue;
    rows.push({
      geonameId: Number(p[0]), name: p[1], asciiName: p[2], alternates: p[3],
      lat: Number(p[4]), lng: Number(p[5]), featureClass: p[6], featureCode: p[7],
      admin1: p[10], admin2: p[11], population: Number(p[14] || 0), modified: p[18],
    });
  }
  return rows;
}

function parseAdmin1(text, country) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const p = line.split('\t');
    if (p[0]?.startsWith(`${country}.`)) map.set(p[0].slice(3), { nameEn: p[1], geonameId: Number(p[3]) });
  }
  return map;
}

/** Seed cities/regions/districts parsed from the staged Egypt seed file. */
function parseSeed(text) {
  const rows = [];
  const re = /\{ code: '([^']+)', name_ar: '((?:[^'\\]|\\.)*)', name_en: '((?:[^'\\]|\\.)*)', type: '([^']+)', parent_code: (?:'([^']+)'|null), aliases: \[[^\]]*\](?:, coordinates: \{ lat: ([\d.-]+), lng: ([\d.-]+) \})?/g;
  let m;
  while ((m = re.exec(text))) {
    rows.push({
      code: m[1], nameAr: m[2].replace(/\\'/g, "'"), nameEn: m[3].replace(/\\'/g, "'"),
      type: m[4], parentCode: m[5] || null,
      lat: m[6] ? Number(m[6]) : null, lng: m[7] ? Number(m[7]) : null,
    });
  }
  return rows;
}

const haversineKm = (aLat, aLng, bLat, bLng) => {
  const R = 6371;
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dp = ((bLat - aLat) * Math.PI) / 180;
  const dl = ((bLng - aLng) * Math.PI) / 180;
  const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

// GeoNames admin1 name -> staged seed region code (27 governorates, verified
// against the seed's region rows at derivation time; a mismatch aborts).
const ADMIN1_TO_REGION = {
  Dakahlia: 'eg-dqh', 'Red Sea': 'eg-bhr', Beheira: 'eg-beh', Faiyum: 'eg-fym',
  Gharbia: 'eg-ghr', Alexandria: 'eg-alx', Ismailia: 'eg-ism', Giza: 'eg-giz',
  Monufia: 'eg-mnf', Minya: 'eg-min', Cairo: 'eg-cai', Qalyubia: 'eg-qal',
  'New Valley': 'eg-wad', Sharqia: 'eg-shr', Suez: 'eg-suz', Aswan: 'eg-asn',
  Asyut: 'eg-ast', 'Beni Suweif': 'eg-bns', 'Port Said': 'eg-pts', Damietta: 'eg-dmt',
  'Kafr el-Sheikh': 'eg-kfs', Matruh: 'eg-mtr', Qena: 'eg-qen', Sohag: 'eg-soh',
  'South Sinai': 'eg-sin-s', 'North Sinai': 'eg-sin-n', Luxor: 'eg-lux',
};

function main() {
  const geo = parseGeoNames(fs.readFileSync(args.eg, 'utf8'));
  const admin1 = parseAdmin1(fs.readFileSync(args.admin1, 'utf8'), 'EG');
  const seed = parseSeed(fs.readFileSync(args.seed, 'utf8'));
  const regions = new Map(seed.filter((r) => r.type === 'region').map((r) => [r.code, r]));
  if (regions.size !== 27) throw new Error(`seed regions=${regions.size}, expected 27`);
  for (const code of Object.values(ADMIN1_TO_REGION)) {
    if (!regions.has(code)) throw new Error(`admin1 map points at missing seed region ${code}`);
  }
  const citiesByRegion = new Map();
  for (const c of seed.filter((r) => r.type === 'city' && r.lat !== null)) {
    citiesByRegion.set(c.parentCode, [...(citiesByRegion.get(c.parentCode) ?? []), c]);
  }
  // Existing city/district Arabic names per governorate (already-present check).
  const cityRegion = new Map(seed.filter((r) => r.type === 'city').map((r) => [r.code, r.parentCode]));
  const existingNames = new Map(); // regionCode -> Set<normalized ar>
  const addExisting = (region, nameAr) => {
    if (!region) return;
    if (!existingNames.has(region)) existingNames.set(region, new Set());
    existingNames.get(region).add(normalizeArabicName(nameAr));
  };
  for (const r of seed) {
    if (r.type === 'city') addExisting(r.parentCode, r.nameAr);
    if (r.type === 'district') addExisting(cityRegion.get(r.parentCode), r.nameAr);
  }

  const regionOf = (row) => {
    const a1 = admin1.get(row.admin1);
    return a1 ? ADMIN1_TO_REGION[a1.nameEn] : undefined;
  };
  const nearestCity = (row, region) => {
    let best = null;
    for (const c of citiesByRegion.get(region) ?? []) {
      const d = haversineKm(row.lat, row.lng, c.lat, c.lng);
      if (!best || d < best.distanceKm) best = { city: c, distanceKm: d };
    }
    return best;
  };

  const rejected = {};
  const reject = (reason) => { rejected[reason] = (rejected[reason] ?? 0) + 1; };

  // ---- villages (PPL) ----
  const villagePool = [];
  for (const row of geo) {
    if (row.featureCode !== 'PPL') continue;
    const region = regionOf(row);
    if (!region) { reject('village_admin1_not_a_governorate'); continue; }
    const ar = arabicNames(row.alternates);
    if (!ar.length) { reject('village_no_arabic_name'); continue; }
    if (/^(عزبة|العزبة|عزبه)\s/.test(ar[0]) || ar[0] === 'العزبة') { reject('village_ezba_hamlet'); continue; }
    if (!(row.lat >= 21 && row.lat <= 32.5 && row.lng >= 24 && row.lng <= 37)) { reject('village_outside_egypt_bbox'); continue; }
    if (existingNames.get(region)?.has(normalizeArabicName(ar[0]))) { reject('village_already_city_or_district_in_governorate'); continue; }
    const near = nearestCity(row, region);
    if (!near) { reject('village_no_seed_city_in_governorate'); continue; }
    villagePool.push({ row, nameAr: ar[0], region, parent: near.city.code, distanceKm: near.distanceKm });
  }
  // Same-parent duplicate names (ar or en): keep the higher-population row,
  // then the lower geonameid — deterministic across re-derivations.
  villagePool.sort((a, b) => b.row.population - a.row.population || a.row.geonameId - b.row.geonameId);
  const seenAr = new Set();
  const seenEn = new Set();
  const villages = [];
  for (const v of villagePool) {
    const kAr = `${v.parent}|${normalizeArabicName(v.nameAr)}`;
    const kEn = `${v.parent}|${v.row.asciiName.toLowerCase()}`;
    if (seenAr.has(kAr)) { reject('village_duplicate_arabic_name_same_parent'); continue; }
    if (seenEn.has(kEn)) { reject('village_duplicate_english_name_same_parent'); continue; }
    seenAr.add(kAr); seenEn.add(kEn);
    villages.push(v);
  }
  villages.sort((a, b) => a.row.geonameId - b.row.geonameId);

  // ---- district candidates (PPLX) ----
  const candRejected = {};
  const candReject = (reason) => { candRejected[reason] = (candRejected[reason] ?? 0) + 1; };
  const candidates = [];
  for (const row of geo) {
    if (row.featureCode !== 'PPLX') continue;
    const region = regionOf(row);
    if (!region) { candReject('candidate_admin1_not_a_governorate'); continue; }
    const ar = arabicNames(row.alternates);
    if (!ar.length) { candReject('candidate_no_arabic_name'); continue; }
    const near = nearestCity(row, region);
    if (!near) { candReject('candidate_no_seed_city_in_governorate'); continue; }
    candidates.push({
      row, nameAr: ar[0], region, parent: near.city.code, distanceKm: near.distanceKm,
      status: existingNames.get(region)?.has(normalizeArabicName(ar[0]))
        ? 'existing_name_match' : 'new_candidate',
    });
  }
  // Same-parent duplicate names (ar or en) are not reviewable candidates:
  // keep the higher-population row, then the lower geonameid, count the rest.
  candidates.sort((a, b) => b.row.population - a.row.population || a.row.geonameId - b.row.geonameId);
  const candSeenAr = new Set();
  const candSeenEn = new Set();
  const dedupedCandidates = [];
  for (const c of candidates) {
    const kAr = `${c.parent}|${normalizeArabicName(c.nameAr)}`;
    const kEn = `${c.parent}|${c.row.asciiName.toLowerCase()}`;
    if (candSeenAr.has(kAr)) { candReject('candidate_duplicate_arabic_name_same_parent'); continue; }
    if (candSeenEn.has(kEn)) { candReject('candidate_duplicate_english_name_same_parent'); continue; }
    candSeenAr.add(kAr);
    candSeenEn.add(kEn);
    dedupedCandidates.push(c);
  }
  candidates.length = 0;
  candidates.push(...dedupedCandidates);
  candidates.sort((a, b) => a.row.geonameId - b.row.geonameId);

  // ---- adm2/admd (markaz) reference census ----
  const markazRows = geo.filter((r) => r.featureCode === 'ADM2' || r.featureCode === 'ADMD');

  // ---- wrong-parent spot checks (measured against GeoNames admin1) ----
  const spot = (label, pred) => {
    const hits = geo.filter(pred).map((r) => ({
      geoname_id: r.geonameId, name_en: r.asciiName, feature: r.featureCode,
      admin1: r.admin1, governorate: admin1.get(r.admin1)?.nameEn ?? null,
      region_code: regionOf(r) ?? null, arabic_names: arabicNames(r.alternates),
    }));
    return { label, hits };
  };
  const spotChecks = [
    spot('Helwan (expect Cairo)', (r) => r.asciiName === 'Halwan' && r.featureCode === 'PPL'),
    spot('Maadi (expect Cairo)', (r) => r.asciiName === 'Maadi' && r.featureCode === 'PPLX'),
    spot('Dokki (expect Giza, never Cairo)', (r) => r.asciiName === 'Dokki' && r.featureCode === 'PPL'),
    spot('Mohandessin (expect Giza, never Cairo)', (r) => ['Mohandessin', 'Al Muhandasin'].includes(r.asciiName) && r.featureCode === 'PPLX'),
    spot('Qanater El-Khairia (expect Qalyubia; GeoNames gap if empty)', (r) => /Qanater|Qanatir/.test(r.asciiName) && r.featureClass === 'P'),
    spot('New Administrative Capital (GeoNames gap if empty)', (r) => /Administrative Capital/.test(r.asciiName)),
  ];

  const perGovernorate = {};
  for (const v of villages) perGovernorate[v.region] = (perGovernorate[v.region] ?? 0) + 1;
  const distances = villages.map((v) => v.distanceKm).sort((a, b) => a - b);
  const pct = (p) => Math.round(distances[Math.min(distances.length - 1, Math.floor(distances.length * p))] * 10) / 10;

  const report = {
    source: 'GeoNames EG dump (CC BY 4.0)',
    retrieved,
    eg_zip_sha256: egSha,
    geonames_rows_total: geo.length,
    feature_census: Object.fromEntries(
      [...new Set(geo.map((r) => r.featureCode))].sort().map((c) => [c, geo.filter((r) => r.featureCode === c).length]),
    ),
    ppl_rows_with_admin2_code: geo.filter((r) => r.featureCode === 'PPL' && r.admin2).length,
    villages: {
      derived: villages.length,
      rejected,
      per_governorate: perGovernorate,
      nearest_city_distance_km: { median: pct(0.5), p90: pct(0.9), p99: pct(0.99), max: Math.round(distances[distances.length - 1] * 10) / 10 },
      far_from_nearest_city_over_50km: villages.filter((v) => v.distanceKm > 50).length,
      official_reference: 'CAPMAS Jan-2023 directory summary: 4,732 villages (secondary summary; directory PDF itself not yet extracted)',
    },
    district_candidates: {
      derived: candidates.length,
      existing_name_match: candidates.filter((c) => c.status === 'existing_name_match').length,
      new_candidate: candidates.filter((c) => c.status === 'new_candidate').length,
      rejected: candRejected,
      official_reference: 'CAPMAS Jan-2023: 212 qism (قسم) + 175 markaz (مركز) + 231 cities; PPLX is a neighbourhood layer, not the qism layer',
      seed_districts_for_comparison: seed.filter((r) => r.type === 'district').length,
    },
    markaz_reference: {
      geonames_adm2_plus_admd: markazRows.length,
      with_arabic_name: markazRows.filter((r) => arabicNames(r.alternates).length).length,
      official_reference: '175 markaz (CAPMAS Jan-2023 summary); GeoNames ADM2/ADMD is incomplete and partly stale',
    },
    spot_checks: spotChecks,
  };
  fs.writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);

  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const header = (what) => `/**
 * GENERATED by scripts/geo/derive-egypt-locations.mjs — do not hand-edit.
 * ${what}
 * Source: GeoNames Egypt dump retrieved ${retrieved} (EG.zip sha256 ${egSha}),
 * CC BY 4.0 — attribution (GEONAMES_ATTRIBUTION_*) must display wherever
 * these rows/points are shown. Parentage is nearest seed city inside the
 * GeoNames admin1 governorate (parent_method stamped per row), not an
 * official markaz assignment. Rows are is_active=false and are seeded only
 * behind the Egypt market-activation flags in LocationService.
 */
import { SeedLocation } from './saudi-locations.data';
`;

  const villageLines = villages.map((v) =>
    `  { code: 'eg-gn-${v.row.geonameId}', name_ar: '${esc(v.nameAr)}', name_en: '${esc(v.row.asciiName)}', type: 'sub_area', parent_code: '${v.parent}', aliases: [], coordinates: { lat: ${v.row.lat}, lng: ${v.row.lng} }, is_active: false, geoname_id: ${v.row.geonameId}, governorate_code: '${v.region}', parent_method: 'nearest_city_same_governorate', parent_distance_km: ${Math.round(v.distanceKm * 10) / 10}, parent_review: '${v.distanceKm > 50 ? 'far_from_nearest_city' : 'ok'}' },`,
  );
  fs.writeFileSync(args['out-villages'], `${header(`Egypt villages derived from GeoNames PPL rows: ${villages.length} rows.`)}
export const EGYPT_VILLAGES_SOURCE = 'geonames-eg-${retrieved}';

export interface DerivedVillage extends SeedLocation {
  geoname_id: number;
  governorate_code: string;
  parent_method: 'nearest_city_same_governorate';
  parent_distance_km: number;
  /** far_from_nearest_city (>50 km, mostly desert governorates): proximity parentage is weak; seeding skips these until an official parent is assigned. */
  parent_review: 'ok' | 'far_from_nearest_city';
}

export const EGYPT_VILLAGES_SEED: DerivedVillage[] = [
${villageLines.join('\n')}
];
`);

  const candLines = candidates.map((c) =>
    `  { code: 'eg-gn-${c.row.geonameId}', name_ar: '${esc(c.nameAr)}', name_en: '${esc(c.row.asciiName)}', type: 'district', parent_code: '${c.parent}', aliases: [], coordinates: { lat: ${c.row.lat}, lng: ${c.row.lng} }, is_active: false, geoname_id: ${c.row.geonameId}, governorate_code: '${c.region}', parent_method: 'nearest_city_same_governorate', parent_distance_km: ${Math.round(c.distanceKm * 10) / 10}, review_status: '${c.status}' },`,
  );
  fs.writeFileSync(args['out-candidates'], `${header(`Egypt district (neighbourhood) candidates from GeoNames PPLX rows: ${candidates.length} rows, a review queue — never seeded directly.`)}
export const EGYPT_DISTRICT_CANDIDATES_SOURCE = 'geonames-eg-${retrieved}';

export interface DistrictCandidate extends SeedLocation {
  geoname_id: number;
  governorate_code: string;
  parent_method: 'nearest_city_same_governorate';
  parent_distance_km: number;
  /** existing_name_match: the staged seed already carries this district name in the governorate. */
  review_status: 'existing_name_match' | 'new_candidate';
}

export const EGYPT_DISTRICT_CANDIDATES: DistrictCandidate[] = [
${candLines.join('\n')}
];
`);

  console.log(JSON.stringify({
    villages: villages.length, rejected,
    candidates: candidates.length,
    candidates_new: report.district_candidates.new_candidate,
    candidates_existing: report.district_candidates.existing_name_match,
    markaz_reference: report.markaz_reference,
    distance_km: report.villages.nearest_city_distance_km,
  }));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
