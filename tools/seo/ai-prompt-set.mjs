#!/usr/bin/env node
/**
 * AI-visibility prompt-testing dataset — seo.md Phase 13.3 [FP-5].
 *
 * seo.md 13.3 orders a REPEATABLE prompt-testing dataset: consistent prompts
 * and testing dates across ChatGPT, Gemini, Perplexity, Claude, Copilot and
 * Grok, scoring brand mentions, URL citations, citation frequency,
 * correctness of cited facts (re-based from "correctness of cited prices":
 * a cited fee/fact is checked against the cited Nabd page itself), competitor
 * mentions, share of citations, referral visits and citation stability over
 * time. One successful answer is not proof of stable visibility.
 *
 * This generator builds that fixed dataset. Following the KEYWORD FOUNDATION
 * RULE (Phase 2), every entity question is DERIVED from the catalogue
 * entities themselves — the same sources and the same governance eligibility
 * as tools/seo/derive-keywords.mjs — so the set can only ask about entities
 * the platform actually publishes, and re-running it after a catalogue
 * change refreshes the set with zero hand-authored per-entity work. The only
 * hand-authored questions are the fixed platform set (PLATFORM_QUESTIONS),
 * which is about the platform itself, not about entities.
 *
 * Locales: ar + en only — the two locales in which entity content exists
 * (Phase 1.6: alternates/claims only for genuinely available versions).
 * Insurer questions carry citationExpected=false: there is no public insurer
 * page today (FP-2 decision, spec §H.1), so they measure brand mention and
 * citation share, never a URL citation that cannot exist.
 *
 * Execution of the programme (running the set on the six engines, monthly,
 * and scoring the answers) needs platform sessions — owner/agent leg,
 * prepared in work/seo-phase13/PHASE13-OWNER-CHECKLIST-AR.md. Referral
 * visits are measured in the analytics platform once integrated (G-8);
 * until then the scoring sheet records them as not measurable — never
 * estimated, never fabricated.
 *
 * Modes:
 *   node tools/seo/ai-prompt-set.mjs [--repo-root <dir>] [--out <file>]
 *       → tools/seo/ai-prompt-set.json (committed dataset)
 *
 * Dependency-free, Node ≥ 18. Output is deterministic (source order, fixed
 * caps, fixed key order) so CI can diff a regeneration against the
 * committed file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DENY_PATTERNS } from "./derive-keywords.mjs";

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
const isDenied = (text) => {
  const lower = text.toLowerCase();
  return DENY_PATTERNS.some((p) => lower.includes(p));
};
const sanitizeId = (s) => String(s).replace(/[^a-zA-Z0-9_-]+/g, "-");

// Same conditions parser as derive-keywords.mjs (the .ts seed is data, not code).
function parseConditions(tsText) {
  const out = [];
  const re = /\{\s*code:\s*'([^']+)',\s*name_ar:\s*'([^']+)',\s*name_en:\s*'([^']+)',\s*symptoms:\s*\[([^\]]*)\],[\s\S]*?is_active:\s*(true|false)/g;
  let m;
  while ((m = re.exec(tsText)) !== null) {
    out.push({ code: m[1], name_ar: m[2], name_en: m[3], is_active: m[5] === "true" });
  }
  return out;
}

/** Per-class question templates: a natural question whose correct answer can
 * cite the family's public page. No superlatives, no claims — the denylist
 * is applied to every generated prompt regardless. */
const TEMPLATES = {
  specialties: {
    family: "doctors", citationExpected: true, cap: 12,
    ar: (n) => `كيف أحجز موعدًا عند دكتور ${n} في السعودية؟`,
    en: (n) => `How can I book an appointment with a ${n} doctor in Saudi Arabia?`,
  },
  labs: {
    family: "labs", citationExpected: true, cap: 10,
    ar: (n) => `كم سعر ${n} وأين يمكن إجراؤه؟`,
    en: (n) => `What does a ${n} test cost, and where can I get it done?`,
  },
  radiology: {
    family: "radiology", citationExpected: true, cap: 8,
    ar: (n) => `أين يمكنني إجراء ${n} وكم تكلفته؟`,
    en: (n) => `Where can I get a ${n} done, and what does it cost?`,
  },
  nursing: {
    family: "nursing", citationExpected: true, cap: 8,
    ar: (n) => `هل تتوفر خدمة ${n} في المنزل وكيف أطلبها؟`,
    en: (n) => `Is ${n} available as a home service, and how do I request it?`,
  },
  insurers: {
    family: "insurers", citationExpected: false, cap: 10,
    ar: (n) => `هل ${n} مرخصة للتأمين الصحي في السعودية؟`,
    en: (n) => `Is ${n} licensed for health insurance in Saudi Arabia?`,
  },
  conditions: {
    family: "conditions", citationExpected: true, cap: Infinity,
    ar: (n) => `ما أعراض ${n} ومتى يجب مراجعة الطبيب؟`,
    en: (n) => `What are the symptoms of ${n}, and when should I see a doctor?`,
  },
};

/** The fixed platform set — about the platform itself, not entities. */
const PLATFORM_QUESTIONS = [
  { locale: "ar", prompt: "ما هو نبض بلس وما الخدمات التي يقدمها؟" },
  { locale: "ar", prompt: "كيف أطلب دواء من صيدلية عبر الإنترنت في السعودية؟" },
  { locale: "ar", prompt: "كيف أجد مختبر تحاليل قريبًا مني وأحجز فحصًا؟" },
  { locale: "ar", prompt: "هل يمكن حجز زيارة تمريض منزلي عبر الإنترنت؟" },
  { locale: "ar", prompt: "كيف أقارن بين أسعار الأدوية في الصيدليات؟" },
  { locale: "en", prompt: "What is Nabd Plus and what services does it offer?" },
  { locale: "en", prompt: "How do I order medicine from an online pharmacy in Saudi Arabia?" },
  { locale: "en", prompt: "How can I find a medical lab near me and book a test?" },
  { locale: "en", prompt: "Can I book a home nursing visit online?" },
  { locale: "en", prompt: "How can I compare medicine prices between pharmacies?" },
];

export const PROTOCOL = {
  cadence: "monthly",
  engines: ["ChatGPT", "Gemini", "Perplexity", "Claude", "Copilot", "Grok"],
  metrics: [
    "brandMentions", "urlCitations", "citationFrequency", "citedFactCorrectness",
    "competitorMentions", "citationShare", "referralVisits", "citationStability",
  ],
  metricNotes: {
    citedFactCorrectness: "Re-based from seo.md's 'correctness of cited prices': every cited fee or fact is checked against the cited Nabd page itself; a wrong citation is scored wrong even when it favours the platform.",
    referralVisits: "Measured in the analytics platform once integrated (G-8). Until then each run records 'not measurable' — never an estimate.",
    citationStability: "A question counts as stable only when cited in at least two consecutive monthly runs on the same engine.",
  },
  rules: [
    "Use the prompts verbatim, in the stated locale, and record the run date per engine.",
    "One successful answer is not proof of stable visibility (seo.md 13.3).",
    "Use official AI visibility reports where available, alongside this set.",
    "Score every run on the scoring sheet (docs/seo-foundation.md §13) and keep the raw answers.",
  ],
};

function loadEntities(root) {
  const specs = readJson(root, SRC.specialties).filter((e) => e.active === true);
  const labs = readJson(root, SRC.labs).filter(governed);
  const radiology = readJson(root, SRC.radiology).filter(governed);
  const nursing = readJson(root, SRC.nursing).filter(governed);
  const insurers = readJson(root, SRC.insurers).companies.filter((c) => c.health_insurance_licensed === true);
  const conditions = parseConditions(readFileSync(path.join(root, SRC.conditions), "utf8")).filter((c) => c.is_active);
  return [
    { entityClass: "specialties", source: SRC.specialties, eligible: specs.length, rows: specs.slice(0, TEMPLATES.specialties.cap).map((e) => ({ entityId: sanitizeId(e.id), names: { ar: e.name_ar, en: e.name_en } })) },
    { entityClass: "labs", source: SRC.labs, eligible: labs.length, rows: labs.slice(0, TEMPLATES.labs.cap).map((e) => ({ entityId: sanitizeId(e.short_code || e.id), names: { ar: e.name_ar, en: e.name_en } })) },
    { entityClass: "radiology", source: SRC.radiology, eligible: radiology.length, rows: radiology.slice(0, TEMPLATES.radiology.cap).map((e) => ({ entityId: sanitizeId(e.short_code || e.id), names: { ar: e.name_ar, en: e.name_en } })) },
    { entityClass: "nursing", source: SRC.nursing, eligible: nursing.length, rows: nursing.slice(0, TEMPLATES.nursing.cap).map((e) => ({ entityId: sanitizeId(e.id || e.name_en), names: { ar: e.name_ar, en: e.name_en } })) },
    { entityClass: "insurers", source: SRC.insurers, eligible: insurers.length, rows: insurers.slice(0, TEMPLATES.insurers.cap).map((e) => ({ entityId: sanitizeId(e.seed_code ?? e.unified_no ?? e.licence_no), names: { ar: e.name_ar, en: e.name_en } })) },
    { entityClass: "conditions", source: SRC.conditions, eligible: conditions.length, rows: conditions.map((e) => ({ entityId: sanitizeId(e.code), names: { ar: e.name_ar, en: e.name_en } })) },
  ];
}

export function buildPromptSet(root) {
  const questions = [];
  const classes = [];
  let dropped = 0;
  const push = (q) => {
    if (isDenied(q.prompt)) { dropped++; return; }
    questions.push(q);
  };
  for (const cls of loadEntities(root)) {
    const tpl = TEMPLATES[cls.entityClass];
    let made = 0;
    for (const row of cls.rows) {
      for (const locale of ["ar", "en"]) {
        const name = row.names[locale];
        if (!name) continue;
        push({
          id: `aip.${tpl.family}.${row.entityId}.${locale}`,
          family: tpl.family,
          entityClass: cls.entityClass,
          entityId: row.entityId,
          locale,
          prompt: tpl[locale](name),
          citationExpected: tpl.citationExpected,
          expectedFamily: tpl.family,
        });
        made++;
      }
    }
    classes.push({ entityClass: cls.entityClass, source: cls.source, entitiesEligible: cls.eligible, entitiesUsed: cls.rows.length, questions: made });
  }
  PLATFORM_QUESTIONS.forEach((q, i) => {
    push({
      id: `aip.platform.${i + 1}.${q.locale}`,
      family: "platform",
      entityClass: "platform",
      entityId: "platform",
      locale: q.locale,
      prompt: q.prompt,
      citationExpected: true,
      expectedFamily: "platform",
    });
  });
  return {
    version: 1,
    generatedBy: "tools/seo/ai-prompt-set.mjs",
    purpose: "seo.md 13.3 AI-visibility prompt-testing dataset: a fixed set, run monthly with the prompts verbatim and the run dates recorded, scored on the eight protocol metrics.",
    protocol: PROTOCOL,
    classes,
    questions,
    droppedPrompts: dropped,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : dflt;
  };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(opt("--repo-root", path.join(here, "..", "..")));
  const out = path.resolve(opt("--out", path.join(here, "ai-prompt-set.json")));
  const set = buildPromptSet(root);
  writeFileSync(out, JSON.stringify(set, null, 2) + "\n");
  console.log(`ai-prompt-set: ${set.questions.length} questions (${set.droppedPrompts} dropped by the denylist) → ${out}`);
}
