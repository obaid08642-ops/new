#!/usr/bin/env node
/**
 * Keyword derivation generator — seo.md Phase 2, KEYWORD FOUNDATION RULE
 * (owner, 2026-12-09): opening keywords are DERIVED from the catalogue
 * entities themselves. A medicine contributes its name, active ingredient,
 * category and strength; a specialty its names in every locale the catalogue
 * carries; and so on for every entity class. The derivation is systematic:
 * when a new country's catalogue lands, re-running this generator over that
 * catalogue emits its per-entity records with zero hand-authored work.
 *
 * What it reads (SA mode, repo layout under REPO_ROOT):
 *   backend/src/modules/catalogs/seed-data/specialties.json   (33 specialties)
 *   backend/src/modules/catalogs/seed-data/labs.json          (65 lab tests)
 *   backend/src/modules/catalogs/seed-data/radiology.json     (34 scans)
 *   backend/src/modules/catalogs/seed-data/nursing.json       (33 services)
 *   backend/src/modules/catalogs/content/insurance-official.v1.json (29 insurers)
 *   backend/src/modules/entity-graph/seeds/conditions.data.ts (7 conditions)
 *
 * Eligibility (governance): an entity is derived only when the catalogue
 * itself clears it for the public surface — where the catalogue carries
 * governance fields that means public_eligibility === true AND
 * medical_review_status === 'approved'; specialties use active === true,
 * insurers health_insurance_licensed === true, conditions is_active === true.
 * Entities the catalogue has not cleared get NO record (never fabricated).
 *
 * Locales: a derived record exists only for a locale in which the entity has
 * a REAL name field in the catalogue. No name is ever translated by this
 * generator (labs/radiology/nursing/insurer/condition names are ar/en in the
 * catalogues by the owner's ar/en-names decision; specialties carry
 * ar/en/ur/hi/bn/tl names, tl → the registry's fil locale).
 *
 * Phrases: each phrase instantiates a derivation rule (RULES below). Every
 * rule cites the template cluster it descends from; a phrase names the page
 * elements that answer it (satisfiability, seo.md 2.9/2.10). Phrases that hit
 * the denylist (copied from the registry guard; the guard re-checks them in
 * CI) are dropped and counted, never emitted.
 *
 * Insurers: there is no public insurer page today (the public surface is the
 * FP-2 decision, spec §H.1), so insurer phrases are satisfiable ONLY as
 * in-app search suggestions — their records may carry the searchSuggestion
 * element alone, never a page element. The guard enforces this.
 *
 * Runtime-only classes (doctors, medicines, facilities, pharmacies) are
 * database state, not catalogue files. This generator carries an adapter for
 * each (`--export <class> <export.json>`), proven on fixtures in
 * derive-keywords.test.mjs; their production records await a catalogue
 * export of the documented public shape (owner/reviewer leg — the
 * count-pull pattern). No record for these classes is ever emitted from
 * demo seed data.
 *
 * Modes:
 *   node tools/seo/derive-keywords.mjs [--repo-root <dir>] [--out <file>]
 *       SA derivation → patient-web/lib/seo/keywords/derived.json
 *   node tools/seo/derive-keywords.mjs --market EG --catalogue-root <dir> --out <file>
 *       Derivation over a staged market pack (same relative layout) — the
 *       auto-flow proof: the pack's entities produce records with no edits.
 *   node tools/seo/derive-keywords.mjs --export <class> <export.json> [--out <file>]
 *       Adapter mode for runtime classes (doctors|medicines|facilities|pharmacies).
 *
 * Dependency-free, Node ≥ 18. Output is deterministic (sorted, fixed key
 * order) so CI can diff a regeneration against the committed file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------- denylist
// Copied from patient-web/tests/keyword-registry.test.ts (the guard). The
// guard re-checks every derived phrase in CI, so a drift here fails there.
export const DENY_PATTERNS = [
  "officially approved", "endorsed by", "ministry approved",
  "معتمد رسميًا", "معتمد رسميا",
  "guaranteed cure", "guaranteed results", "100%",
  "علاج مضمون", "شفاء مضمون", "نتائج مضمونة",
  "cheapest", "lowest price", "free medicine",
  "الأرخص", "أرخص سعر", "أدوية مجانية",
  "vezeeta", "okadoc", "altibbi", "فيزيتا",
];

const isDenied = (text) => {
  const lower = text.toLowerCase();
  return DENY_PATTERNS.some((p) => lower.includes(p));
};

// ---------------------------------------------------------------- helpers
const slugify = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const sanitizeId = (s) => s.replace(/[^a-zA-Z0-9_-]+/g, "-");

function phrase(text, family, intent, answeringElements, sourceField, rule) {
  return { text, family, intent, answeringElements, sourceField, rule };
}

function makeRecord({ entityClass, entityId, entityIdSource, market, locale, phrases, sourceRef }) {
  return {
    id: `kwd.${entityClass}.${entityId}.${market.toLowerCase()}.${locale}`,
    entityClass,
    entityId,
    ...(entityIdSource ? { entityIdSource } : {}),
    market,
    locale,
    phrases,
    evidenceClass: "machine-candidate",
    status: "candidate",
    sourceRef,
  };
}

/**
 * Market → locales that genuinely exist for it (EG-5; mirrors
 * MARKET_LOCALES in patient-web/lib/seo/keywords/registry.ts, whose guard
 * re-checks every record). Egypt is ar/en only — ever: an EG catalogue
 * entity carrying ur/hi/bn/fil name fields (e.g. a specialty row copied
 * from the Saudi catalogue) derives ar/en records only, never a
 * six-locale Egypt claim. An unknown market is refused outright instead
 * of labelling one market's catalogue with another market's name.
 */
export const MARKET_LOCALES = {
  SA: ["ar", "en", "ur", "hi", "bn", "fil"],
  EG: ["ar", "en"],
};

/** Apply rules to one entity; returns { records, dropped } — one record per locale. */
function deriveEntity({ entityClass, entityId, entityIdSource, market, names, extraPhrases, rules, sourceRef }) {
  const marketLocales = MARKET_LOCALES[market];
  if (!marketLocales) throw new Error(`derive-keywords: unknown market ${market} (known: ${Object.keys(MARKET_LOCALES).join(", ")})`);
  const records = [];
  let dropped = 0;
  for (const [locale, name] of Object.entries(names)) {
    if (!marketLocales.includes(locale)) continue;
    if (!name) continue;
    const phrases = [];
    for (const rule of rules) {
      if (rule.locale !== locale) continue;
      const text = rule.make(name);
      if (!text) continue;
      if (isDenied(text)) { dropped++; continue; }
      phrases.push(phrase(text, rule.family, rule.intent, rule.elements, rule.sourceField ?? `name_${locale === "fil" ? "tl" : locale}`, rule.id));
    }
    if (extraPhrases) {
      for (const p of extraPhrases(locale, name)) {
        if (isDenied(p.text)) { dropped++; continue; }
        phrases.push(p);
      }
    }
    if (phrases.length) {
      records.push(makeRecord({ entityClass, entityId, entityIdSource, market, locale, phrases, sourceRef }));
    }
  }
  return { records, dropped };
}

// ---------------------------------------------------------------- rules
// Every pattern is the city-less form of a registered template in the cited
// cluster (the same cluster proves the city segment optional: each of these
// clusters also carries city-less templates), or the entity name itself as a
// search suggestion. Elements are copied from the cited cluster's intent
// block — satisfiability is inherited, never re-invented.
const FP = ["title", "h1", "schema", "llms"];       // doctors find-provider
const BV = ["title", "h1", "bodySection"];          // doctors book-visit
const SI = ["title", "faq", "schema"];              // specialties service-info

const SPECIALTY_RULES = [
  { id: "specialties.find-provider.ar", locale: "ar", family: "doctors", intent: "find-provider", elements: FP, make: (n) => `طبيب ${n}` },
  { id: "specialties.find-provider.en", locale: "en", family: "doctors", intent: "find-provider", elements: FP, make: (n) => `${n} doctor` },
  { id: "specialties.find-provider.ur", locale: "ur", family: "doctors", intent: "find-provider", elements: FP, make: (n) => `${n} ڈاکٹر` },
  { id: "specialties.find-provider.hi", locale: "hi", family: "doctors", intent: "find-provider", elements: FP, make: (n) => `${n} डॉक्टर` },
  { id: "specialties.find-provider.bn", locale: "bn", family: "doctors", intent: "find-provider", elements: FP, make: (n) => `${n} ডাক্তার` },
  { id: "specialties.find-provider.fil", locale: "fil", family: "doctors", intent: "find-provider", elements: FP, make: (n) => `doktor ng ${n}` },
  { id: "specialties.book-visit.ar", locale: "ar", family: "doctors", intent: "book-visit", elements: BV, make: (n) => `حجز موعد طبيب ${n}` },
  { id: "specialties.book-visit.en", locale: "en", family: "doctors", intent: "book-visit", elements: BV, make: (n) => `book a ${n} doctor appointment` },
  { id: "specialties.book-visit.ur", locale: "ur", family: "doctors", intent: "book-visit", elements: BV, make: (n) => `${n} ڈاکٹر کی اپائنٹمنٹ بک کریں` },
  { id: "specialties.book-visit.hi", locale: "hi", family: "doctors", intent: "book-visit", elements: BV, make: (n) => `${n} डॉक्टर की अपॉइंटमेंट बुक करें` },
  { id: "specialties.book-visit.bn", locale: "bn", family: "doctors", intent: "book-visit", elements: BV, make: (n) => `${n} ডাক্তারের অ্যাপয়েন্টমেন্ট বুক করুন` },
  { id: "specialties.book-visit.fil", locale: "fil", family: "doctors", intent: "book-visit", elements: BV, make: (n) => `mag-book ng appointment sa ${n} doctor` },
  { id: "specialties.service-info.ar", locale: "ar", family: "specialties", intent: "service-info", elements: SI, make: (n) => `استشارة ${n}` },
  { id: "specialties.service-info-name.ar", locale: "ar", family: "specialties", intent: "service-info", elements: SI, make: (n) => `تخصص ${n}` },
  { id: "specialties.service-info.en", locale: "en", family: "specialties", intent: "service-info", elements: SI, make: (n) => `${n} consultation` },
  { id: "specialties.service-info-name.en", locale: "en", family: "specialties", intent: "service-info", elements: SI, make: (n) => `${n} specialist consultation` },
  { id: "specialties.service-info.ur", locale: "ur", family: "specialties", intent: "service-info", elements: SI, make: (n) => `${n} مشاورت` },
  { id: "specialties.service-info.hi", locale: "hi", family: "specialties", intent: "service-info", elements: SI, make: (n) => `${n} परामर्श` },
  { id: "specialties.service-info.bn", locale: "bn", family: "specialties", intent: "service-info", elements: SI, make: (n) => `${n} পরামর্শ` },
  { id: "specialties.service-info.fil", locale: "fil", family: "specialties", intent: "service-info", elements: SI, make: (n) => `konsultasyon sa ${n}` },
];

const LAB_RULES = [
  // Arabic lab names often already begin with the generic noun تحليل; the
  // book pattern collapses the duplicate instead of emitting an unnatural
  // phrase (seo.md 2.10). The price pattern is the city-less form of the
  // cluster's price template; the block carries schema (price-bearing).
  { id: "labs.book.ar", locale: "ar", family: "lab_tests", intent: "lab-test-book", elements: ["title", "h1", "schema"], make: (n) => (n.startsWith("تحليل") ? `حجز ${n}` : `حجز تحليل ${n}`) },
  { id: "labs.price.ar", locale: "ar", family: "lab_tests", intent: "lab-test-book", elements: ["title", "h1", "schema"], make: (n) => `سعر ${n}` },
  { id: "labs.book.en", locale: "en", family: "lab_tests", intent: "lab-test-book", elements: ["title", "h1", "schema"], make: (n) => `book a ${n} lab test` },
  { id: "labs.price.en", locale: "en", family: "lab_tests", intent: "lab-test-book", elements: ["title", "h1", "schema"], make: (n) => `${n} test price` },
];

const RADIOLOGY_RULES = [
  { id: "radiology.book.ar", locale: "ar", family: "radiology", intent: "radiology-book", elements: ["title", "schema"], make: (n) => `حجز أشعة ${n}` },
  { id: "radiology.price.ar", locale: "ar", family: "radiology", intent: "radiology-book", elements: ["title", "schema"], make: (n) => `سعر أشعة ${n}` },
  { id: "radiology.book.en", locale: "en", family: "radiology", intent: "radiology-book", elements: ["title", "schema"], make: (n) => `book a ${n} scan` },
  { id: "radiology.price.en", locale: "en", family: "radiology", intent: "radiology-book", elements: ["title", "schema"], make: (n) => `${n} price` },
];

const NURSING_RULES = [
  { id: "nursing.home.ar", locale: "ar", family: "home_nursing", intent: "home-nursing", elements: ["title", "h1", "schema"], make: (n) => `خدمة ${n} في المنزل` },
  { id: "nursing.home.en", locale: "en", family: "home_nursing", intent: "home-nursing", elements: ["title", "h1", "schema"], make: (n) => `${n} at home` },
];

const CONDITION_RULES = [
  { id: "conditions.symptoms.ar", locale: "ar", family: "conditions", intent: "condition-info", elements: ["title", "bodySection", "faq", "schema"], make: (n) => `أعراض ${n}` },
  { id: "conditions.about.ar", locale: "ar", family: "conditions", intent: "condition-info", elements: ["title", "bodySection", "faq", "schema"], make: (n) => `معلومات عن ${n}` },
  { id: "conditions.symptoms.en", locale: "en", family: "conditions", intent: "condition-info", elements: ["title", "bodySection", "faq", "schema"], make: (n) => `${n} symptoms` },
  { id: "conditions.about.en", locale: "en", family: "conditions", intent: "condition-info", elements: ["title", "bodySection", "faq", "schema"], make: (n) => `about ${n}` },
];

const INSURER_RULES = [
  // The name itself, as an in-app search suggestion — the only satisfiable
  // surface for insurers today (no public insurer page exists).
  { id: "insurers.suggest.ar", locale: "ar", family: "insurers", intent: "insurance-coverage", elements: ["searchSuggestion"], make: (n) => n },
  { id: "insurers.suggest.en", locale: "en", family: "insurers", intent: "insurance-coverage", elements: ["searchSuggestion"], make: (n) => n },
];

const LOCATION_RULES = [
  { id: "locations.find-provider.ar", locale: "ar", family: "doctor_grids", intent: "find-provider", elements: ["title", "h1"], make: (n) => `أطباء في ${n}` },
  { id: "locations.find-provider.en", locale: "en", family: "doctor_grids", intent: "find-provider", elements: ["title", "h1"], make: (n) => `doctors in ${n}` },
];

// ---------------------------------------------------------------- SA sources
const SRC = {
  specialties: "backend/src/modules/catalogs/seed-data/specialties.json",
  labs: "backend/src/modules/catalogs/seed-data/labs.json",
  radiology: "backend/src/modules/catalogs/seed-data/radiology.json",
  nursing: "backend/src/modules/catalogs/seed-data/nursing.json",
  insurers: "backend/src/modules/catalogs/content/insurance-official.v1.json",
  conditions: "backend/src/modules/entity-graph/seeds/conditions.data.ts",
};

const readJson = (root, rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));

const governed = (e) => e.public_eligibility === true && e.medical_review_status === "approved";

function parseConditions(tsText) {
  const out = [];
  const re = /\{\s*code:\s*'([^']+)',\s*name_ar:\s*'([^']+)',\s*name_en:\s*'([^']+)',\s*symptoms:\s*\[([^\]]*)\],[\s\S]*?is_active:\s*(true|false)/g;
  let m;
  while ((m = re.exec(tsText)) !== null) {
    const symptoms = [...m[4].matchAll(/'([^']+)'/g)].map((s) => s[1]);
    out.push({ code: m[1], name_ar: m[2], name_en: m[3], symptoms, is_active: m[5] === "true" });
  }
  return out;
}

function assertUniqueIds(records, entityClass) {
  const seen = new Set();
  for (const r of records) {
    if (seen.has(r.id)) throw new Error(`derive-keywords: duplicate record id ${r.id} in class ${entityClass}`);
    seen.add(r.id);
  }
}

function deriveSA(root, market = "SA") {
  const records = [];
  const classes = [];
  let droppedTotal = 0;
  const push = (cls, source, eligibleCount, recs, dropped, note) => {
    assertUniqueIds(recs, cls);
    records.push(...recs);
    droppedTotal += dropped;
    classes.push({ entityClass: cls, source, status: "derived", entitiesEligible: eligibleCount, records: recs.length, ...(note ? { note } : {}) });
  };

  // specialties — names in ar/en/ur/hi/bn/tl
  {
    const rows = readJson(root, SRC.specialties).filter((e) => e.active === true);
    const recs = [];
    let dropped = 0;
    for (const e of rows) {
      const r = deriveEntity({
        entityClass: "specialties", entityId: sanitizeId(e.id), market,
        names: { ar: e.name_ar, en: e.name_en, ur: e.name_ur, hi: e.name_hi, bn: e.name_bn, fil: e.name_tl },
        rules: SPECIALTY_RULES, sourceRef: `${SRC.specialties}#${e.id}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    push("specialties", SRC.specialties, rows.length, recs, dropped);
  }

  // labs — governed eligibility; id = short_code, else the row's UUID id
  {
    const rows = readJson(root, SRC.labs).filter(governed);
    const recs = [];
    let dropped = 0;
    for (const e of rows) {
      const r = deriveEntity({
        entityClass: "labs", entityId: sanitizeId(e.short_code ?? e.id), market,
        names: { ar: e.name_ar, en: e.name_en },
        rules: LAB_RULES, sourceRef: `${SRC.labs}#${e.short_code ?? e.id}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    push("labs", SRC.labs, rows.length, recs, dropped, "Eligibility: public_eligibility + medical_review_status=approved (59 of 65 rows; the 6 uncleared rows get no record).");
  }

  // radiology — governed eligibility; id = short_code
  {
    const rows = readJson(root, SRC.radiology).filter(governed);
    const recs = [];
    let dropped = 0;
    for (const e of rows) {
      const r = deriveEntity({
        entityClass: "radiology", entityId: sanitizeId(e.short_code), market,
        names: { ar: e.name_ar, en: e.name_en },
        rules: RADIOLOGY_RULES, sourceRef: `${SRC.radiology}#${e.short_code}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    push("radiology", SRC.radiology, rows.length, recs, dropped, "Eligibility: public_eligibility + medical_review_status=approved (30 of 34 rows).");
  }

  // nursing — governed eligibility; id = row UUID where present, else a
  // deterministic name slug (flagged on the record as entityIdSource).
  {
    const rows = readJson(root, SRC.nursing).filter(governed);
    const recs = [];
    let dropped = 0;
    for (const e of rows) {
      const hasId = typeof e.id === "string" && e.id.length > 0;
      const r = deriveEntity({
        entityClass: "nursing", entityId: hasId ? sanitizeId(e.id) : slugify(e.name_en),
        entityIdSource: hasId ? undefined : "name-slug",
        market, names: { ar: e.name_ar, en: e.name_en },
        rules: NURSING_RULES, sourceRef: `${SRC.nursing}#${e.id ?? e.name_en}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    push("nursing", SRC.nursing, rows.length, recs, dropped, "Eligibility: public_eligibility + medical_review_status=approved (30 of 33 rows). Rows without a catalogue id carry entityIdSource=name-slug.");
  }

  // insurers — health-licensed companies of the official list only
  {
    const data = readJson(root, SRC.insurers);
    const rows = data.companies.filter((c) => c.health_insurance_licensed === true);
    const recs = [];
    let dropped = 0;
    for (const c of rows) {
      const id = c.seed_code ?? c.unified_no;
      const r = deriveEntity({
        entityClass: "insurers", entityId: sanitizeId(id), market,
        names: { ar: c.name_ar, en: c.name_en },
        rules: INSURER_RULES, sourceRef: `${SRC.insurers}#${id} (official source: ${c.source_url})`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    push("insurers", SRC.insurers, rows.length, recs, dropped, "Health-licensed companies only (25 of 29 on the official list). Phrases are in-app search suggestions only — no public insurer page exists today (FP-2 decision).");
  }

  // conditions — names + the catalogue's own recorded symptom expressions
  {
    const rows = parseConditions(readFileSync(path.join(root, SRC.conditions), "utf8")).filter((c) => c.is_active);
    const recs = [];
    let dropped = 0;
    for (const c of rows) {
      const extra = (locale) => {
        const arabic = /[؀-ۿ]/;
        return c.symptoms
          .filter((s) => (locale === "ar" ? arabic.test(s) : !arabic.test(s)))
          .map((s) => phrase(s, "conditions", "condition-info", ["searchSuggestion", "bodySection"], "symptoms", `conditions.symptoms.${locale}`));
      };
      const r = deriveEntity({
        entityClass: "conditions", entityId: sanitizeId(c.code), market,
        names: { ar: c.name_ar, en: c.name_en },
        rules: CONDITION_RULES, extraPhrases: extra, sourceRef: `${SRC.conditions}#${c.code}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    push("conditions", SRC.conditions, rows.length, recs, dropped);
  }

  // runtime-only classes — adapters exist; production records await an export
  for (const [cls, note] of [
    ["doctors", "Runtime DB state. Adapter: --export doctors <public-doctor-export.json> (shape: id, name_ar, name_en, specialty_ar, specialty_en, city_ar, city_en)."],
    ["medicines", "Runtime DB state. Adapter: --export medicines <public-medicine-export.json> (shape: id, name_ar, name_en, active_ingredient, strength, category_ar, category_en)."],
    ["facilities", "Runtime DB state. Adapter: --export facilities <export.json> (shape: slug, name_ar, name_en, type, city_ar, city_en)."],
    ["pharmacies", "Runtime DB state. Adapter: --export pharmacies <export.json> (shape: id, name_ar, name_en, city_ar, city_en)."],
  ]) {
    classes.push({ entityClass: cls, source: null, status: "export-pending", entitiesEligible: null, records: 0, note });
  }

  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    version: 1,
    generatedBy: "tools/seo/derive-keywords.mjs",
    sourceMarket: market,
    marketStatus: market === "SA" ? "live" : "staged-not-live",
    classes,
    records,
    droppedPhrases: droppedTotal,
  };
}

// ---------------------------------------------------------------- EG mode
const EG_SRC = {
  insurers: "backend/src/modules/catalogs/content/insurance-official.eg.v1.json",
  governorates: "backend/src/modules/markets/eg-locations.ts",
  tree: "backend/src/modules/markets/eg-location-tree.ts",
};

function parseEgGovernorates(tsText) {
  const block = tsText.slice(tsText.indexOf("EG_GOVERNORATES"));
  const out = [];
  const re = /\{\s*code:\s*'([^']+)',\s*name_en:\s*'([^']+)',\s*name_ar:\s*'([^']+)'\s*\}/g;
  let m;
  while ((m = re.exec(block)) !== null) out.push({ code: m[1], name_en: m[2], name_ar: m[3] });
  return out;
}

function parseEgCities(tsText) {
  // City objects are the tree nodes whose code has exactly two segments.
  const out = [];
  const re = /"code":\s*"([A-Z]{3}-\d{2})",\s*"name_ar":\s*"([^"]+)",\s*"name_en":\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(tsText)) !== null) out.push({ code: m[1], name_ar: m[2], name_en: m[3] });
  return out;
}

function deriveEG(root) {
  const records = [];
  const classes = [];
  let droppedTotal = 0;

  {
    const data = readJson(root, EG_SRC.insurers);
    const rows = data.companies.filter((c) => c.health_insurance_licensed === true);
    const recs = [];
    let dropped = 0;
    for (const c of rows) {
      const id = c.seed_code ?? c.unified_no ?? slugify(c.name_en);
      const r = deriveEntity({
        entityClass: "insurers", entityId: sanitizeId(id), market: "EG",
        names: { ar: c.name_ar, en: c.name_en },
        rules: INSURER_RULES, sourceRef: `${EG_SRC.insurers}#${id}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    assertUniqueIds(recs, "insurers");
    records.push(...recs); droppedTotal += dropped;
    classes.push({ entityClass: "insurers", source: EG_SRC.insurers, status: "derived", entitiesEligible: rows.length, records: recs.length });
  }

  {
    const govs = parseEgGovernorates(readFileSync(path.join(root, EG_SRC.governorates), "utf8"));
    const cities = parseEgCities(readFileSync(path.join(root, EG_SRC.tree), "utf8"));
    const recs = [];
    let dropped = 0;
    for (const g of govs) {
      const r = deriveEntity({
        entityClass: "locations", entityId: sanitizeId(g.code), market: "EG",
        names: { ar: g.name_ar, en: g.name_en },
        rules: LOCATION_RULES, sourceRef: `${EG_SRC.governorates}#${g.code}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    for (const c of cities) {
      const r = deriveEntity({
        entityClass: "locations", entityId: sanitizeId(c.code), market: "EG",
        names: { ar: c.name_ar, en: c.name_en },
        rules: LOCATION_RULES, sourceRef: `${EG_SRC.tree}#${c.code}`,
      });
      recs.push(...r.records); dropped += r.dropped;
    }
    assertUniqueIds(recs, "locations");
    records.push(...recs); droppedTotal += dropped;
    classes.push({ entityClass: "locations", source: `${EG_SRC.governorates} + ${EG_SRC.tree}`, status: "derived", entitiesEligible: govs.length + cities.length, records: recs.length, note: `${govs.length} governorates + ${cities.length} cities/centers.` });
  }

  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    version: 1,
    generatedBy: "tools/seo/derive-keywords.mjs",
    sourceMarket: "EG",
    marketStatus: "staged-not-live",
    classes,
    records,
    droppedPhrases: droppedTotal,
  };
}

// ---------------------------------------------------------------- export adapters (runtime classes)
const DOCTOR_RULES = [
  { id: "doctors.name.ar", locale: "ar", family: "doctors", intent: "find-provider", elements: ["searchSuggestion", "title"], make: (n) => n },
  { id: "doctors.name.en", locale: "en", family: "doctors", intent: "find-provider", elements: ["searchSuggestion", "title"], make: (n) => n },
  { id: "doctors.book.ar", locale: "ar", family: "doctors", intent: "book-visit", elements: ["title", "bodySection"], make: (n) => `حجز موعد ${n}` },
  { id: "doctors.book.en", locale: "en", family: "doctors", intent: "book-visit", elements: ["title", "bodySection"], make: (n) => `book an appointment with ${n}` },
];

const MEDICINE_RULES = [
  { id: "medicines.price.ar", locale: "ar", family: "products_medicines", intent: "medicine-price", elements: ["title", "schema", "bodySection"], make: (n) => `سعر ${n}` },
  { id: "medicines.price.en", locale: "en", family: "products_medicines", intent: "medicine-price", elements: ["title", "schema", "bodySection"], make: (n) => `${n} price` },
  { id: "medicines.order.ar", locale: "ar", family: "products_medicines", intent: "medicine-availability", elements: ["title", "bodySection", "searchSuggestion"], make: (n) => `اطلب ${n} من صيدلية` },
  { id: "medicines.order.en", locale: "en", family: "products_medicines", intent: "medicine-availability", elements: ["title", "bodySection", "searchSuggestion"], make: (n) => `order ${n} from a pharmacy` },
];

const FACILITY_RULES = [
  { id: "facilities.name.ar", locale: "ar", family: "facilities", intent: "find-provider", elements: ["searchSuggestion", "title"], make: (n) => n },
  { id: "facilities.name.en", locale: "en", family: "facilities", intent: "find-provider", elements: ["searchSuggestion", "title"], make: (n) => n },
  { id: "facilities.book.ar", locale: "ar", family: "facilities", intent: "book-visit", elements: ["title", "bodySection"], make: (n) => `حجز موعد في ${n}` },
  { id: "facilities.book.en", locale: "en", family: "facilities", intent: "book-visit", elements: ["title", "bodySection"], make: (n) => `book an appointment at ${n}` },
];

const PHARMACY_RULES = [
  { id: "pharmacies.name.ar", locale: "ar", family: "pharmacies", intent: "pharmacy-delivery", elements: ["searchSuggestion", "title"], make: (n) => n },
  { id: "pharmacies.name.en", locale: "en", family: "pharmacies", intent: "pharmacy-delivery", elements: ["searchSuggestion", "title"], make: (n) => n },
  { id: "pharmacies.delivery.ar", locale: "ar", family: "pharmacies", intent: "pharmacy-delivery", elements: ["searchSuggestion"], make: (n) => `توصيل من ${n}` },
  { id: "pharmacies.delivery.en", locale: "en", family: "pharmacies", intent: "pharmacy-delivery", elements: ["searchSuggestion"], make: (n) => `delivery from ${n}` },
];

export function deriveExport(entityClass, rows, market = "SA") {
  const records = [];
  let dropped = 0;
  const run = (entityId, names, rules, extraPhrases, sourceRef) => {
    const r = deriveEntity({ entityClass, entityId: sanitizeId(entityId), market, names, rules, extraPhrases, sourceRef });
    records.push(...r.records); dropped += r.dropped;
  };
  for (const row of rows) {
    if (entityClass === "doctors") {
      run(row.id ?? row.slug, { ar: row.name_ar, en: row.name_en }, DOCTOR_RULES, null, `export:doctors#${row.id ?? row.slug}`);
    } else if (entityClass === "medicines") {
      const extra = (locale) => {
        const out = [];
        const ing = row.active_ingredient;
        if (ing) out.push(phrase(ing, "products_medicines", "medicine-availability", ["searchSuggestion", "bodySection"], "active_ingredient", `medicines.ingredient.${locale}`));
        const name = locale === "ar" ? row.name_ar : row.name_en;
        if (ing && row.strength && name) out.push(phrase(`${name} ${row.strength}`, "products_medicines", "medicine-price", ["searchSuggestion", "title"], "strength", `medicines.strength.${locale}`));
        const cat = locale === "ar" ? row.category_ar : row.category_en;
        if (cat) out.push(phrase(cat, "medicine_categories", "medicine-availability", ["searchSuggestion", "title"], "category", `medicines.category.${locale}`));
        return out;
      };
      run(row.id, { ar: row.name_ar, en: row.name_en }, MEDICINE_RULES, extra, `export:medicines#${row.id}`);
    } else if (entityClass === "facilities") {
      run(row.slug ?? row.id, { ar: row.name_ar, en: row.name_en }, FACILITY_RULES, null, `export:facilities#${row.slug ?? row.id}`);
    } else if (entityClass === "pharmacies") {
      run(row.id ?? row.slug, { ar: row.name_ar, en: row.name_en }, PHARMACY_RULES, null, `export:pharmacies#${row.id ?? row.slug}`);
    } else {
      throw new Error(`derive-keywords: unknown export class ${entityClass}`);
    }
  }
  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  assertUniqueIds(records, entityClass);
  return { entityClass, market, records, droppedPhrases: dropped };
}

// ---------------------------------------------------------------- CLI
function main(argv) {
  const args = [...argv];
  const get = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = get("--repo-root") ?? process.env.REPO_ROOT ?? path.resolve(here, "..", "..");
  const out = get("--out");

  if (args.includes("--export")) {
    const cls = get("--export");
    const file = args[args.indexOf("--export") + 2];
    const rows = JSON.parse(readFileSync(file, "utf8"));
    const result = deriveExport(cls, rows, get("--market") ?? "SA");
    const text = JSON.stringify(result, null, 2) + "\n";
    if (out) writeFileSync(out, text); else process.stdout.write(text);
    return;
  }

  if (get("--market") === "EG") {
    const root = get("--catalogue-root");
    if (!root || !out) throw new Error("derive-keywords: EG mode needs --catalogue-root <dir> and --out <file>");
    const result = deriveEG(root);
    writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
    console.log(`derive-keywords: EG → ${result.records.length} records (${result.classes.map((c) => `${c.entityClass}:${c.records}`).join(", ")}) → ${out}`);
    return;
  }

  const root = get("--catalogue-root") ?? repoRoot;
  const result = deriveSA(root, get("--market") ?? "SA");
  const target = out ?? path.join(repoRoot, "patient-web", "lib", "seo", "keywords", "derived.json");
  writeFileSync(target, JSON.stringify(result, null, 2) + "\n");
  console.log(`derive-keywords: SA → ${result.records.length} records (${result.classes.filter((c) => c.status === "derived").map((c) => `${c.entityClass}:${c.records}`).join(", ")}), dropped ${result.droppedPhrases} → ${target}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
