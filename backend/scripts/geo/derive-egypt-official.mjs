#!/usr/bin/env node
/**
 * Item 16 (Phase 1): clean derivation of Egypt's OFFICIAL administrative
 * core — governorates (adm1) and qism/markaz units (adm2) — from original
 * sources only. Nothing here reads the staged QA-fixed Egypt seed tree
 * (itself extracted from another product's composite) or any file from
 * that product; that tree is a comparison reference, never an input.
 *
 * Sources (download ops step, dated + checksummed in the report):
 *   1. CAPMAS, دليل الوحدات الإدارية لمحافظات الجمهورية, Jan-2023 edition
 *      (decisions to 2022-12-31), PDF from capmas.gov.eg. The directory
 *      itself requires source attribution on publication/quotation
 *      («يحظر النشر أو الاقتباس بدون الإشارة إلى المصدر»); it carries no
 *      open licence, so this pack ships administrative facts + codes with
 *      CAPMAS attribution, and bulk verbatim republication stays a legal
 *      review item (see derivation/location-attribution.ts).
 *      Extract text first:  pdftotext -layout capmas-directory.pdf capmas.txt
 *   2. OCHA COD-AB Egypt on HDX (dataset cod-ab-egy, dataset_source
 *      CAPMAS; SALB, CC BY-IGO): egy_admin1/egy_admin2/egy_adminpoints
 *      GeoJSON from egy_admin_boundaries.geojson.zip — English unit names,
 *      p-codes and unit point coordinates.
 *   3. GeoNames EG dump + admin1CodesASCII.txt (CC BY 4.0): governorate
 *      Arabic names + centre points, and an Arabic-name cross-check that
 *      verifies (or refutes) the English name joined by code.
 *
 * Run:
 *   node scripts/geo/derive-egypt-official.mjs \
 *     --capmas-txt=/path/capmas.txt \
 *     --cod-adm1=/path/egy_admin1.geojson --cod-adm2=/path/egy_admin2.geojson \
 *     --cod-points=/path/egy_adminpoints.geojson \
 *     --eg=/path/EG.txt --admin1=/path/admin1CodesASCII.txt \
 *     --out=src/modules/location/seeds/egypt-official.data.ts \
 *     --report=/path/official-derivation-report.json \
 *     --retrieved=YYYY-MM-DD --capmas-sha256=<> --cod-zip-sha256=<> --eg-sha256=<>
 *
 * Method (measured, never claimed — every hold is counted by reason):
 * - Governorates: the 27 CAPMAS governorate codes joined to COD-AB adm1
 *   (English name, p-code, srcid) and to GeoNames ADM1 (Arabic name,
 *   centre point, geoname id). COD-AB's 28th adm1 unit, "Hala'ib
 *   Triangle" (XHT), is not a governorate and is excluded by name.
 * - Qism/markaz units: CAPMAS adm2 headers (قسم/مركز + Arabic name +
 *   4-digit code; the code's first two digits are the governorate).
 *   The PDF text layer reverses the لا ligature in a measured handful of
 *   names (السالم for السلام, بوالق for بولاق, االزبكية for الأزبكية);
 *   those deterministic repairs are applied and flagged per row
 *   (name_ar_repaired), with the raw extraction kept in the report.
 * - English name + point: joined from COD-AB by srcid = CAPMAS code.
 *   COD-AB coding predates some abolitions (e.g. Cairo's Tora/Zamalek
 *   qisms), so a srcid join alone can land on a neighbouring unit.
 *   Every unit is therefore cross-checked against GeoNames: when the
 *   Arabic name matches exactly one GeoNames populated/admin place in
 *   the governorate, that English name wins (en_source='geonames') and
 *   a disagreeing COD-AB name is recorded as a conflict, not shipped.
 *   Units with only the COD-AB join are stamped
 *   en_source='cod_ab_srcid_unverified'. Units with no English name
 *   from either source are HELD in the report, never shipped nameless.
 * - COD-AB-only units (Zemam Out desert hinterlands, port-police and
 *   new-community units with no CAPMAS qism/markaz header) are counted
 *   and listed in the report, not silently merged into the official
 *   qism/markaz layer. New cities (New Administrative Capital etc.)
 *   belong to the manual-verified layer, one cited row at a time.
 * - Codes are eg-adm1-<capmas2> / eg-adm2-<capmas4>: stable, append-only,
 *   and visibly distinct from the QA-fixed tree's positional codes, so a
 *   cutover can never silently alias an old row.
 * - Rows are is_active=false and are never seeded directly; this pack is
 *   the clean official core a market-activation cutover wires in place
 *   of the unlicensed tree, after legal attribution review.
 */
import * as fs from 'fs';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const i = a.indexOf('=');
    return [a.slice(2, i), a.slice(i + 1)];
  }),
);
for (const k of ['capmas-txt', 'cod-adm1', 'cod-adm2', 'cod-points', 'eg', 'admin1', 'out', 'report']) {
  if (!args[k]) throw new Error(`--${k}=<path> is required`);
}
const retrieved = args.retrieved || 'unknown';

// CAPMAS governorate code -> { region code (our stable code, already used
// by the derivation joins), COD-AB adm1 name (verbatim, incl. 'Sinia'
// [sic] so a source rename fails loudly), GeoNames admin1 name }.
const GOVERNORATES = {
  '01': { region: 'eg-cai', cod: 'Cairo', geonames: 'Cairo' },
  '02': { region: 'eg-alx', cod: 'Alexandria', geonames: 'Alexandria' },
  '03': { region: 'eg-pts', cod: 'Port Said', geonames: 'Port Said' },
  '04': { region: 'eg-suz', cod: 'Suez', geonames: 'Suez' },
  '11': { region: 'eg-dmt', cod: 'Damietta', geonames: 'Damietta' },
  '12': { region: 'eg-dqh', cod: 'Dakahlia', geonames: 'Dakahlia' },
  '13': { region: 'eg-shr', cod: 'Sharqia', geonames: 'Sharqia' },
  '14': { region: 'eg-qal', cod: 'Qalyubia', geonames: 'Qalyubia' },
  '15': { region: 'eg-kfs', cod: 'Kafr El Sheikh', geonames: 'Kafr el-Sheikh' },
  '16': { region: 'eg-ghr', cod: 'Gharbia', geonames: 'Gharbia' },
  '17': { region: 'eg-mnf', cod: 'Monufia', geonames: 'Monufia' },
  '18': { region: 'eg-beh', cod: 'Beheira', geonames: 'Beheira' },
  '19': { region: 'eg-ism', cod: 'Ismailia', geonames: 'Ismailia' },
  '21': { region: 'eg-giz', cod: 'Giza', geonames: 'Giza' },
  '22': { region: 'eg-bns', cod: 'Beni Suef', geonames: 'Beni Suweif' },
  '23': { region: 'eg-fym', cod: 'Fayoum', geonames: 'Faiyum' },
  '24': { region: 'eg-min', cod: 'Minya', geonames: 'Minya' },
  '25': { region: 'eg-ast', cod: 'Assiut', geonames: 'Asyut' },
  '26': { region: 'eg-soh', cod: 'Sohag', geonames: 'Sohag' },
  '27': { region: 'eg-qen', cod: 'Qena', geonames: 'Qena' },
  '28': { region: 'eg-asn', cod: 'Aswan', geonames: 'Aswan' },
  '29': { region: 'eg-lux', cod: 'Luxor', geonames: 'Luxor' },
  '31': { region: 'eg-bhr', cod: 'Red Sea', geonames: 'Red Sea' },
  '32': { region: 'eg-wad', cod: 'New Valley', geonames: 'New Valley' },
  '33': { region: 'eg-mtr', cod: 'Matrouh', geonames: 'Matruh' },
  '34': { region: 'eg-sin-n', cod: 'North Sinia', geonames: 'North Sinai' },
  '35': { region: 'eg-sin-s', cod: 'South Sinia', geonames: 'South Sinai' },
};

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

/** Deterministic لا-ligature repairs for the CAPMAS PDF text layer. */
export function repairCapmasArabic(raw) {
  const repaired = raw
    .replace(/السالم/g, 'السلام')
    .replace(/بوالق/g, 'بولاق')
    .replace(/اال/g, 'الأ');
  return { name: repaired, repaired: repaired !== raw };
}

function parseCapmas(text) {
  const clean = text.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
  const units = new Map();
  const re = /(قسم|مركز)\s+([^\d\n]{2,40}?)\s{2,}(\d{4})\b/g;
  let m;
  while ((m = re.exec(clean))) {
    const [, kindAr, rawName, code] = m;
    if (!GOVERNORATES[code.slice(0, 2)]) continue;
    // Footnote prose ("قسم X بموجب قرار وزاري رقم …") is not a header.
    if (/بموجب|قرار/.test(rawName)) continue;
    const raw = rawName.replace(/\s+/g, ' ').trim().replace(/^[#*]\s*|\s*[#*]$/g, '');
    const { name, repaired } = repairCapmasArabic(raw);
    const prev = units.get(code);
    // A repeated header (summary + detail) must agree; keep the first and
    // let the report surface any disagreement instead of overwriting.
    if (prev && prev.name_ar !== name) prev.conflicting_headers.push(name);
    else if (!prev) {
      units.set(code, {
        capmas_code: code,
        kind: kindAr === 'قسم' ? 'qism' : 'markaz',
        name_ar: name,
        name_ar_raw: raw,
        name_ar_repaired: repaired,
        conflicting_headers: [],
      });
    }
  }
  const adm3Codes = new Set();
  for (const mm of clean.matchAll(/\b(\d{6})\b/g)) {
    if (GOVERNORATES[mm[1].slice(0, 2)]) adm3Codes.add(mm[1]);
  }
  return { units, adm3Codes };
}

function parseGeoNames(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const p = line.split('\t');
    if (p.length !== 19) continue;
    rows.push({
      geonameId: Number(p[0]), asciiName: p[2], alternates: p[3],
      lat: Number(p[4]), lng: Number(p[5]), featureCode: p[7], admin1: p[10],
    });
  }
  return rows;
}

function main() {
  const capmas = parseCapmas(fs.readFileSync(args['capmas-txt'], 'utf8'));
  const codAdm1 = JSON.parse(fs.readFileSync(args['cod-adm1'], 'utf8')).features;
  const codAdm2 = JSON.parse(fs.readFileSync(args['cod-adm2'], 'utf8')).features;
  const codPoints = JSON.parse(fs.readFileSync(args['cod-points'], 'utf8')).features;
  const geo = parseGeoNames(fs.readFileSync(args.eg, 'utf8'));
  const admin1 = new Map();
  for (const line of fs.readFileSync(args.admin1, 'utf8').split('\n')) {
    const p = line.split('\t');
    if (p[0]?.startsWith('EG.')) admin1.set(p[1], { code: p[0].slice(3), geonameId: Number(p[3]) });
  }

  // ---- governorates ----
  const codAdm1ByName = new Map(codAdm1.map((f) => [f.properties.adm1_name, f.properties]));
  const geoById = new Map(geo.map((r) => [r.geonameId, r]));
  const governorates = [];
  for (const [capmasCode, g] of Object.entries(GOVERNORATES).sort()) {
    const cod = codAdm1ByName.get(g.cod);
    if (!cod) throw new Error(`COD-AB adm1 missing ${g.cod}`);
    const a1 = admin1.get(g.geonames);
    if (!a1) throw new Error(`GeoNames admin1 missing ${g.geonames}`);
    const gn = geoById.get(a1.geonameId);
    const arNames = (gn?.alternates || '').split(',').map((s) => s.trim()).filter((s) => AR.test(s));
    // GeoNames alternates mix Arabic with Persian/Urdu forms (استان…);
    // the محافظة-prefixed alternate is the Arabic official form.
    const mohafaza = arNames.find((a) => /^محافظة\s+/.test(a));
    const nameAr = mohafaza ? mohafaza.replace(/^محافظة\s+/, '') : arNames[0];
    if (!gn || !nameAr) throw new Error(`GeoNames ADM1 Arabic name missing for ${g.geonames}`);
    governorates.push({
      code: `eg-adm1-${capmasCode}`, region_code: g.region, capmas_code: capmasCode,
      name_ar: nameAr, name_en: g.cod === 'North Sinia' ? 'North Sinai'
        : g.cod === 'South Sinia' ? 'South Sinai' : g.cod,
      cod_adm1_pcode: cod.adm1_pcode, cod_adm1_srcid: cod.adm1_srcid,
      geoname_id: a1.geonameId, coordinates: { lat: gn.lat, lng: gn.lng },
    });
  }
  const codAdm1Excluded = codAdm1
    .filter((f) => !Object.values(GOVERNORATES).some((g) => g.cod === f.properties.adm1_name))
    .map((f) => ({ adm1_name: f.properties.adm1_name, adm1_pcode: f.properties.adm1_pcode }));

  // ---- qism/markaz units ----
  const codBySrcid = new Map();
  for (const f of codAdm2) {
    const srcid = String(f.properties.adm2_srcid).padStart(4, '0');
    codBySrcid.set(srcid, [...(codBySrcid.get(srcid) ?? []), f.properties]);
  }
  const pointByPcode = new Map(
    codPoints.map((f) => [f.properties.pcode, f.geometry.coordinates]),
  );
  // GeoNames Arabic-name index per governorate (admin1), populated/admin only.
  const govAdmin1 = {};
  for (const [capmasCode, g] of Object.entries(GOVERNORATES)) {
    govAdmin1[capmasCode] = admin1.get(g.geonames).code;
  }
  const arIndex = new Map(); // `${admin1}|${normalized ar}` -> Set<asciiName>
  for (const r of geo) {
    if (!/^(PPL|ADM)/.test(r.featureCode)) continue;
    for (const alt of r.alternates.split(',')) {
      const a = alt.trim();
      if (!AR.test(a)) continue;
      const key = `${r.admin1}|${normalizeArabicName(a)}`;
      if (!arIndex.has(key)) arIndex.set(key, new Set());
      arIndex.get(key).add(r.asciiName);
    }
  }
  const enKey = (s) => s.toLowerCase().replace(/[^a-z]/g, '')
    .replace(/^(kesm|markaz)/, '').replace(/el/g, 'al');

  const units = [];
  const held = [];
  const enConflicts = [];
  for (const u of [...capmas.units.values()].sort((a, b) => a.capmas_code.localeCompare(b.capmas_code))) {
    const codRows = (codBySrcid.get(u.capmas_code) ?? [])
      .filter((p) => GOVERNORATES[u.capmas_code.slice(0, 2)].cod === p.adm1_name);
    const cod = codRows.length === 1 ? codRows[0] : undefined;
    const gnEns = arIndex.get(`${govAdmin1[u.capmas_code.slice(0, 2)]}|${normalizeArabicName(u.name_ar)}`);
    const gnEn = gnEns && gnEns.size === 1 ? [...gnEns][0] : undefined;
    let nameEn; let enSource;
    if (gnEn) { nameEn = gnEn; enSource = 'geonames'; }
    else if (cod) { nameEn = cod.adm2_name.trim(); enSource = 'cod_ab_srcid_unverified'; }
    if (gnEn && cod && enKey(gnEn) !== enKey(cod.adm2_name)
      && !enKey(gnEn).includes(enKey(cod.adm2_name)) && !enKey(cod.adm2_name).includes(enKey(gnEn))) {
      enConflicts.push({
        capmas_code: u.capmas_code, name_ar: u.name_ar,
        geonames_en: gnEn, cod_ab_en_by_srcid: cod.adm2_name.trim(),
      });
    }
    if (!nameEn) {
      held.push({ ...u, reason: 'no_english_name_from_geonames_or_cod_ab' });
      continue;
    }
    const point = cod ? pointByPcode.get(cod.adm2_pcode) : undefined;
    units.push({
      code: `eg-adm2-${u.capmas_code}`, capmas_code: u.capmas_code, kind: u.kind,
      governorate_code: GOVERNORATES[u.capmas_code.slice(0, 2)].region,
      name_ar: u.name_ar, name_en: nameEn, en_source: enSource,
      name_ar_repaired: u.name_ar_repaired,
      cod_adm2_pcode: cod?.adm2_pcode ?? null,
      coordinates: point ? { lat: point[1], lng: point[0] } : null,
    });
  }
  // An unverified COD-AB English name that duplicates a GeoNames-verified
  // name in the same governorate is a srcid-shift artifact (e.g. Cairo
  // الشرابية joined to "Al Wayli", الساحل to "Shubra"): provably wrong,
  // so the unit is held for name review instead of shipped misnamed.
  const verifiedEn = new Set(
    units.filter((u) => u.en_source === 'geonames')
      .map((u) => `${u.governorate_code}|${u.name_en.toLowerCase()}`),
  );
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    if (u.en_source !== 'geonames'
      && verifiedEn.has(`${u.governorate_code}|${u.name_en.toLowerCase()}`)) {
      held.push({
        capmas_code: u.capmas_code, kind: u.kind, name_ar: u.name_ar,
        reason: 'cod_ab_english_name_collides_with_verified_name_srcid_shift',
        cod_ab_en_by_srcid: u.name_en,
      });
      units.splice(i, 1);
    }
  }
  held.sort((a, b) => a.capmas_code.localeCompare(b.capmas_code));

  const codOnly = codAdm2
    .filter((f) => !capmas.units.has(String(f.properties.adm2_srcid).padStart(4, '0')))
    .map((f) => ({
      adm2_name: f.properties.adm2_name.trim(), adm1_name: f.properties.adm1_name,
      adm2_pcode: f.properties.adm2_pcode, adm2_srcid: f.properties.adm2_srcid,
    }));

  const report = {
    retrieved,
    sources: {
      capmas_directory_pdf_sha256: args['capmas-sha256'] || 'unknown',
      cod_ab_geojson_zip_sha256: args['cod-zip-sha256'] || 'unknown',
      geonames_eg_zip_sha256: args['eg-sha256'] || 'unknown',
    },
    governorates: { derived: governorates.length, cod_adm1_excluded: codAdm1Excluded },
    adm2_units: {
      capmas_headers_parsed: capmas.units.size,
      capmas_official_total_reference: '212 qism + 175 markaz = 387 (CAPMAS Jan-2023 summary table)',
      derived: units.length,
      qism: units.filter((u) => u.kind === 'qism').length,
      markaz: units.filter((u) => u.kind === 'markaz').length,
      en_source: {
        geonames_verified: units.filter((u) => u.en_source === 'geonames').length,
        cod_ab_srcid_unverified: units.filter((u) => u.en_source === 'cod_ab_srcid_unverified').length,
      },
      with_cod_point: units.filter((u) => u.coordinates).length,
      name_ar_ligature_repaired: units.filter((u) => u.name_ar_repaired).length,
      held_units: held,
      en_name_conflicts_geonames_vs_cod_srcid: enConflicts,
      cod_ab_only_units_not_in_capmas_headers: codOnly,
    },
    adm3_census_only: {
      capmas_adm3_codes_parsed: capmas.adm3Codes.size,
      note: 'adm3 (shyakha/village) rows are NOT shipped in this pack: CAPMAS/COD-AB give Arabic names only, so an English name per row still needs a sourced derivation. Census is reported so the gap is measured, not hidden.',
    },
  };
  fs.writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);

  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const govLines = governorates.map((g) =>
    `  { code: '${g.code}', region_code: '${g.region_code}', capmas_code: '${g.capmas_code}', name_ar: '${esc(g.name_ar)}', name_en: '${esc(g.name_en)}', cod_adm1_pcode: '${g.cod_adm1_pcode}', cod_adm1_srcid: '${g.cod_adm1_srcid}', geoname_id: ${g.geoname_id}, coordinates: { lat: ${g.coordinates.lat}, lng: ${g.coordinates.lng} }, is_active: false },`,
  );
  const unitLines = units.map((u) =>
    `  { code: '${u.code}', capmas_code: '${u.capmas_code}', kind: '${u.kind}', governorate_code: '${u.governorate_code}', name_ar: '${esc(u.name_ar)}', name_en: '${esc(u.name_en)}', en_source: '${u.en_source}', name_ar_repaired: ${u.name_ar_repaired}, cod_adm2_pcode: ${u.cod_adm2_pcode ? `'${u.cod_adm2_pcode}'` : 'null'}, coordinates: ${u.coordinates ? `{ lat: ${u.coordinates.lat}, lng: ${u.coordinates.lng} }` : 'null'}, is_active: false },`,
  );
  fs.writeFileSync(args.out, `/**
 * GENERATED by scripts/geo/derive-egypt-official.mjs — do not hand-edit.
 * Egypt official administrative core derived from original sources only
 * (retrieved ${retrieved}): CAPMAS administrative-units directory
 * Jan-2023 (Arabic names, qism/markaz kinds, official codes; attribution
 * required by the directory itself — CAPMAS_ATTRIBUTION_*), OCHA COD-AB
 * Egypt via HDX (dataset_source CAPMAS; SALB, CC BY-IGO — English names,
 * p-codes, unit points; COD_AB_ATTRIBUTION_*), GeoNames Egypt dump
 * (CC BY 4.0 — governorate Arabic names/centre points and the English-
 * name cross-check; GEONAMES_ATTRIBUTION_*). See the generator header
 * for the exact method, holds and conflicts; counts are pinned in
 * derivation/egypt-official.spec.ts.
 *
 * This pack is the clean replacement core for the QA-fixed Egypt seed
 * tree (unlicensed composite origin). Rows are is_active=false and are
 * never seeded directly: cutover to picker types, adm3 rows and the
 * neighbourhood district layer are separate, named steps.
 */

export const EGYPT_OFFICIAL_SOURCE = 'capmas-directory-2023-01+cod-ab-egy+geonames-eg-${retrieved}';

export interface OfficialGovernorate {
  code: string;
  /** Stable region code already used by the derivation joins (eg-cai…). */
  region_code: string;
  capmas_code: string;
  name_ar: string;
  name_en: string;
  cod_adm1_pcode: string;
  cod_adm1_srcid: string;
  geoname_id: number;
  coordinates: { lat: number; lng: number };
  is_active: false;
}

export const EGYPT_OFFICIAL_GOVERNORATES: OfficialGovernorate[] = [
${govLines.join('\n')}
];

export interface OfficialAdm2Unit {
  code: string;
  capmas_code: string;
  kind: 'qism' | 'markaz';
  governorate_code: string;
  name_ar: string;
  name_en: string;
  /** geonames: Arabic name matched exactly one GeoNames place in the
   *  governorate. cod_ab_srcid_unverified: English name joined from
   *  COD-AB by code only — COD-AB coding predates some abolitions, so
   *  these rows need name review before display. */
  en_source: 'geonames' | 'cod_ab_srcid_unverified';
  /** CAPMAS PDF text layer reversed a لا ligature; repaired deterministically. */
  name_ar_repaired: boolean;
  cod_adm2_pcode: string | null;
  coordinates: { lat: number; lng: number } | null;
  is_active: false;
}

export const EGYPT_OFFICIAL_ADM2_UNITS: OfficialAdm2Unit[] = [
${unitLines.join('\n')}
];
`);
  console.log(JSON.stringify({
    governorates: governorates.length, units: units.length,
    qism: report.adm2_units.qism, markaz: report.adm2_units.markaz,
    en_source: report.adm2_units.en_source, held: held.length,
    en_conflicts: enConflicts.length, cod_only: codOnly.length,
    capmas_adm3_codes: capmas.adm3Codes.size,
  }));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
