/**
 * Contract tests for the keyword derivation generator (seo.md Phase 2,
 * KEYWORD FOUNDATION RULE). Run: REPO_ROOT=<repo> node --test tools/seo/derive-keywords.test.mjs
 *
 * Proves, from the real repo tree:
 *  1. Determinism — regenerating the SA derivation reproduces the committed
 *     patient-web/lib/seo/keywords/derived.json byte for byte.
 *  2. Coverage denominators — the class table and record counts match an
 *     independent re-count of the catalogue sources made here, and an
 *     entity the catalogue has NOT cleared for the public surface has no
 *     derived record.
 *  3. Auto-flow — a fresh mini catalogue (new entities, zero hand edits to
 *     the registry) produces its records by re-running the generator alone,
 *     in both SA layout and EG pack layout.
 *  4. Denylist — a phrase that would carry a denylisted claim is dropped by
 *     the generator, never emitted.
 *  5. Export adapters — the runtime classes (doctors, medicines, facilities,
 *     pharmacies) derive records from public-shape export rows, medicines
 *     included (name, active ingredient, strength, category).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deriveExport } from "./derive-keywords.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.REPO_ROOT ?? path.resolve(HERE, "..", "..");
const GEN = path.join(HERE, "derive-keywords.mjs");
const COMMITTED = path.join(REPO, "patient-web", "lib", "seo", "keywords", "derived.json");

const runGen = (args, env = {}) =>
  spawnSync(process.execPath, [GEN, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

test("determinism: regeneration reproduces the committed derived.json byte for byte", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "kwd-"));
  const out = path.join(tmp, "derived.json");
  const r = runGen(["--repo-root", REPO, "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(out, "utf8"), readFileSync(COMMITTED, "utf8"));
});

test("coverage denominators match an independent re-count of the catalogues", () => {
  const derived = JSON.parse(readFileSync(COMMITTED, "utf8"));
  const read = (rel) => JSON.parse(readFileSync(path.join(REPO, rel), "utf8"));
  const governed = (e) => e.public_eligibility === true && e.medical_review_status === "approved";
  const expected = {
    specialties: read("backend/src/modules/catalogs/seed-data/specialties.json").filter((e) => e.active === true).length,
    labs: read("backend/src/modules/catalogs/seed-data/labs.json").filter(governed).length,
    radiology: read("backend/src/modules/catalogs/seed-data/radiology.json").filter(governed).length,
    nursing: read("backend/src/modules/catalogs/seed-data/nursing.json").filter(governed).length,
    insurers: read("backend/src/modules/catalogs/content/insurance-official.v1.json").companies.filter((c) => c.health_insurance_licensed === true).length,
    conditions: 7,
  };
  for (const cls of derived.classes) {
    if (cls.status !== "derived") continue;
    assert.equal(cls.entitiesEligible, expected[cls.entityClass], `${cls.entityClass} eligible count`);
    const recs = derived.records.filter((x) => x.entityClass === cls.entityClass);
    assert.equal(recs.length, cls.records, `${cls.entityClass} record count`);
    assert.ok(recs.length >= cls.entitiesEligible, `${cls.entityClass}: at least one record per entity`);
  }
  // An uncleared lab row (public_eligibility not true) has NO derived record.
  // The uncleared rows carry no id at all, so the check is by name: no labs
  // phrase may contain an uncleared row's name.
  const labs = read("backend/src/modules/catalogs/seed-data/labs.json");
  const uncleared = labs.filter((e) => !governed(e));
  assert.ok(uncleared.length > 0, "fixture: uncleared lab rows exist");
  const labPhrases = derived.records
    .filter((x) => x.entityClass === "labs")
    .flatMap((x) => x.phrases.map((p) => p.text));
  for (const row of uncleared) {
    assert.equal(
      labPhrases.some((t) => t.includes(row.name_en)),
      false,
      `uncleared lab "${row.name_en}" must not be derived`,
    );
  }
  // Spot anti-fabrication: the cardiology record's Arabic phrases carry the
  // catalogue's own Arabic name.
  const cardio = derived.records.find((x) => x.id === "kwd.specialties.spec-cardiology.sa.ar");
  assert.ok(cardio.phrases.every((p) => p.text.includes("قلب وأوعية دموية")));
});

function writeMiniCatalogue(root, { specialties, insurers = [], conditionsText = "" }) {
  const files = {
    "backend/src/modules/catalogs/seed-data/specialties.json": specialties,
    "backend/src/modules/catalogs/seed-data/labs.json": [],
    "backend/src/modules/catalogs/seed-data/radiology.json": [],
    "backend/src/modules/catalogs/seed-data/nursing.json": [],
    "backend/src/modules/catalogs/content/insurance-official.v1.json": { companies: insurers },
  };
  for (const [rel, data] of Object.entries(files)) {
    const p = path.join(root, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(data));
  }
  const condPath = path.join(root, "backend/src/modules/entity-graph/seeds/conditions.data.ts");
  mkdirSync(path.dirname(condPath), { recursive: true });
  writeFileSync(condPath, conditionsText);
}

test("auto-flow: a fresh mini catalogue produces its records with zero hand edits", () => {
  const root = mkdtempSync(path.join(tmpdir(), "kwd-mini-"));
  writeMiniCatalogue(root, {
    specialties: [
      { id: "spec-astrophysics", code: "astrophysics", name_ar: "فيزياء فلكية تجريبية", name_en: "Experimental Astrophysics", name_ur: "تجرباتی فلکی طبیعیات", name_hi: "प्रायोगिक खगोल भौतिकी", name_bn: "পরীক্ষামূলক জ্যোতিঃপদার্থবিজ্ঞান", name_tl: "Pisikang Astro", active: true },
      { id: "spec-dormant", code: "dormant", name_ar: "خامل", name_en: "Dormant", active: false },
    ],
  });
  const out = path.join(root, "out.json");
  const r = runGen(["--catalogue-root", root, "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  const derived = JSON.parse(readFileSync(out, "utf8"));
  const ids = derived.records.map((x) => x.id);
  assert.ok(ids.includes("kwd.specialties.spec-astrophysics.sa.ar"));
  assert.ok(ids.includes("kwd.specialties.spec-astrophysics.sa.fil"));
  assert.equal(ids.some((i) => i.includes("spec-dormant")), false, "inactive entity is not derived");
});

test("auto-flow (EG layout): a staged-pack-shaped catalogue derives EG records", () => {
  const root = mkdtempSync(path.join(tmpdir(), "kwd-eg-"));
  const ins = path.join(root, "backend/src/modules/catalogs/content/insurance-official.eg.v1.json");
  mkdirSync(path.dirname(ins), { recursive: true });
  writeFileSync(ins, JSON.stringify({ companies: [{ seed_code: "testins-eg", unified_no: "7000000001", name_ar: "تأمين تجريبي مصر", name_en: "Test Insurance Egypt", health_insurance_licensed: true, source_url: "https://example.invalid/" }] }));
  const loc = path.join(root, "backend/src/modules/markets/eg-locations.ts");
  mkdirSync(path.dirname(loc), { recursive: true });
  writeFileSync(loc, "export const EG_GOVERNORATES: readonly { code: string; name_en: string; name_ar: string }[] = [\n  { code: 'TST', name_en: 'Test Governorate', name_ar: 'محافظة تجريبية' },\n];\n");
  const tree = path.join(root, "backend/src/modules/markets/eg-location-tree.ts");
  writeFileSync(tree, 'export const EG_LOCATION_TREE = [\n { "name_ar": "محافظة تجريبية", "name_en": "Test Governorate", "cities": [ { "code": "TST-01", "name_ar": "مدينة تجريبية", "name_en": "Test City", "districts": [] } ] }\n];\n');
  const out = path.join(root, "out.json");
  const r = runGen(["--market", "EG", "--catalogue-root", root, "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  const derived = JSON.parse(readFileSync(out, "utf8"));
  const ids = derived.records.map((x) => x.id);
  assert.ok(ids.includes("kwd.insurers.testins-eg.eg.en"));
  assert.ok(ids.includes("kwd.locations.TST.eg.ar"));
  assert.ok(ids.includes("kwd.locations.TST-01.eg.en"));
  assert.equal(derived.sourceMarket, "EG");
});

test("denylist: a denylisted claim in a catalogue name drops the phrase, never emits it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "kwd-deny-"));
  writeMiniCatalogue(root, {
    specialties: [
      { id: "spec-claimy", code: "claimy", name_ar: "طب معتمد رسميًا", name_en: "Claimy Medicine", active: true },
    ],
  });
  const out = path.join(root, "out.json");
  const r = runGen(["--catalogue-root", root, "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  const derived = JSON.parse(readFileSync(out, "utf8"));
  assert.ok(derived.droppedPhrases >= 3, `expected drops, got ${derived.droppedPhrases}`);
  for (const rec of derived.records) {
    for (const p of rec.phrases) assert.equal(p.text.includes("معتمد رسميًا"), false);
  }
  assert.equal(derived.records.some((x) => x.entityId === "spec-claimy" && x.locale === "ar"), false);
  assert.equal(derived.records.some((x) => x.entityId === "spec-claimy" && x.locale === "en"), true);
});

test("export adapters derive the runtime classes from public-shape rows", () => {
  const doctors = deriveExport("doctors", [
    { id: "doc-1", name_ar: "د. تجريبي", name_en: "Dr. Test", specialty_ar: "باطنة", specialty_en: "Internal Medicine", city_ar: "الرياض", city_en: "Riyadh" },
  ]);
  assert.ok(doctors.records.some((x) => x.phrases.some((p) => p.text === "حجز موعد د. تجريبي")));

  const meds = deriveExport("medicines", [
    { id: "med-1", name_ar: "دواء تجريبي", name_en: "Testmed", active_ingredient: "paracetamol", strength: "500mg", category_ar: "مسكنات", category_en: "Analgesics" },
  ]);
  const texts = meds.records.flatMap((x) => x.phrases.map((p) => p.text));
  assert.ok(texts.includes("سعر دواء تجريبي"), "price phrase from the name");
  assert.ok(texts.includes("paracetamol"), "active-ingredient phrase (foundation rule)");
  assert.ok(texts.includes("دواء تجريبي 500mg"), "strength phrase");
  assert.ok(meds.records.every((x) => x.status === "candidate" && x.evidenceClass === "machine-candidate"));

  const facilities = deriveExport("facilities", [
    { slug: "test-hospital", name_ar: "مستشفى تجريبي", name_en: "Test Hospital", type: "hospital", city_ar: "جدة", city_en: "Jeddah" },
  ]);
  assert.ok(facilities.records.some((x) => x.phrases.some((p) => p.text === "book an appointment at Test Hospital")));

  const pharmacies = deriveExport("pharmacies", [
    { id: "ph-1", name_ar: "صيدلية تجريبية", name_en: "Test Pharmacy", city_ar: "الدمام", city_en: "Dammam" },
  ]);
  assert.ok(pharmacies.records.some((x) => x.phrases.some((p) => p.text === "delivery from Test Pharmacy")));
});

test("EG-5 market locale guard: EG entities derive ar/en only; unknown market refused", () => {
  // An EG export row derives exactly its ar/en records (leaflet/catalogue
  // names exist ar/en; nothing is translated into ur/hi/bn/fil for Egypt).
  const eg = deriveExport("medicines", [
    { id: "eg-med-1", name_ar: "دواء تجريبي", name_en: "Test Medicine", active_ingredient: "testin", strength: "10mg" },
  ], "EG");
  assert.deepEqual(eg.records.map((r) => r.locale).sort(), ["ar", "en"]);
  assert.ok(eg.records.every((r) => r.market === "EG" && r.id.includes(".eg.")));
  // Saudi control: same row under SA still derives (ar/en names only exist).
  const sa = deriveExport("medicines", [
    { id: "sa-med-1", name_ar: "دواء تجريبي", name_en: "Test Medicine" },
  ], "SA");
  assert.deepEqual(sa.records.map((r) => r.locale).sort(), ["ar", "en"]);
  // A market with no described locale set is refused, never guessed —
  // one market's catalogue must not be relabelled as another's.
  assert.throws(() => deriveExport("doctors", [{ id: "x", name_ar: "أ", name_en: "A" }], "BH"), /unknown market BH/);
});

test("EG-5: CLI refuses to relabel the SA catalogue as an unknown market", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "kwd-"));
  const r = runGen(["--repo-root", REPO, "--market", "BH", "--out", path.join(tmp, "out.json")]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /unknown market BH/);
});
