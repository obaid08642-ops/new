import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  ANSWERING_ELEMENTS,
  EVIDENCE_CLASSES,
  KEYWORD_INTENTS,
  MARKET_LOCALES,
  type DerivedRegistry,
  type KeywordRegistry,
} from "@/lib/seo/keywords/registry";

/**
 * Keyword registry guard (seo.md Phase 2, quality controls 2.10 + satisfiability).
 * Fails CI when a registry record:
 *  - is malformed or duplicates an id,
 *  - targets a (market, locale) pair that does not exist (phantom locales),
 *  - uses an intent / evidence class / answering element outside the taxonomy,
 *  - has templates whose slots are undeclared, or declared slots no template uses,
 *  - claims an intent another family already owns for the same scope/market/locale,
 *  - is "published" on machine-candidate evidence, or "validated" without human
 *    translation review,
 *  - carries a denylisted phrase: endorsement claims, guarantee/outcome claims,
 *    price superlatives / free claims, or competitor brand names,
 *  - promises a price in a template whose page elements do not include the
 *    price-bearing element (schema Offer or body section),
 *  - stuffs keywords: repeats a slot or a word inside one template, repeats a
 *    template, or writes a template as a comma-separated keyword list instead
 *    of a single phrase (seo.md 14.2, added in the Phase 14 gate audit).
 * Model: docs/seo/KEYWORD_DATA_MODEL.md.
 */

const APP = path.resolve(import.meta.dirname, "..");
const registry = JSON.parse(
  readFileSync(path.join(APP, "lib", "seo", "keywords", "registry.json"), "utf8"),
) as KeywordRegistry;

const derived = JSON.parse(
  readFileSync(path.join(APP, "lib", "seo", "keywords", "derived.json"), "utf8"),
) as DerivedRegistry;

// The catalogue sources the derivation generator reads (repo root = APP/..).
// This guard re-reads them independently: a catalogue entity of a class with
// an in-repo source that has no derived record fails CI — underived entities
// cannot slip through (KEYWORD FOUNDATION RULE, owner 2026-12-09).
const REPO = path.resolve(APP, "..");
const readRepoJson = (rel: string) =>
  JSON.parse(readFileSync(path.join(REPO, rel), "utf8")) as never;

type SourceEntity = {
  id: string;
  names: Record<string, string | undefined>;
  symptoms?: string[];
};

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const sanitizeId = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, "-");
const governed = (e: { public_eligibility?: unknown; medical_review_status?: unknown }) =>
  e.public_eligibility === true && e.medical_review_status === "approved";

function catalogueEntities(): Record<string, SourceEntity[]> {
  const specialties = (
    readRepoJson("backend/src/modules/catalogs/seed-data/specialties.json") as Array<Record<string, never>>
  )
    .filter((e) => e["active"] === true)
    .map((e) => ({
      id: sanitizeId(e["id"] as string),
      names: {
        ar: e["name_ar"], en: e["name_en"], ur: e["name_ur"],
        hi: e["name_hi"], bn: e["name_bn"], fil: e["name_tl"],
      } as Record<string, string | undefined>,
    }));
  const governedRows = (rel: string) =>
    (readRepoJson(rel) as Array<Record<string, never>>).filter(governed);
  const arEn = (e: Record<string, never>) =>
    ({ ar: e["name_ar"], en: e["name_en"] }) as Record<string, string | undefined>;
  const labs = governedRows("backend/src/modules/catalogs/seed-data/labs.json").map((e) => ({
    id: sanitizeId((e["short_code"] ?? e["id"]) as string),
    names: arEn(e),
  }));
  const radiology = governedRows("backend/src/modules/catalogs/seed-data/radiology.json").map((e) => ({
    id: sanitizeId(e["short_code"] as string),
    names: arEn(e),
  }));
  const nursing = governedRows("backend/src/modules/catalogs/seed-data/nursing.json").map((e) => ({
    id: sanitizeId(
      typeof e["id"] === "string" && (e["id"] as string).length > 0
        ? (e["id"] as string)
        : slugify(e["name_en"] as string),
    ),
    names: arEn(e),
  }));
  const insurers = (
    (readRepoJson("backend/src/modules/catalogs/content/insurance-official.v1.json") as { companies: Array<Record<string, never>> })
      .companies ?? []
  )
    .filter((c) => c["health_insurance_licensed"] === true)
    .map((c) => ({
      id: sanitizeId((c["seed_code"] ?? c["unified_no"]) as string),
      names: arEn(c),
    }));
  const conditionsText = readFileSync(
    path.join(REPO, "backend/src/modules/entity-graph/seeds/conditions.data.ts"),
    "utf8",
  );
  const conditions: SourceEntity[] = [];
  const condRe =
    /\{\s*code:\s*'([^']+)',\s*name_ar:\s*'([^']+)',\s*name_en:\s*'([^']+)',\s*symptoms:\s*\[([^\]]*)\],[\s\S]*?is_active:\s*(true|false)/g;
  let m: RegExpExecArray | null;
  while ((m = condRe.exec(conditionsText)) !== null) {
    if (m[5] !== "true") continue;
    conditions.push({
      id: sanitizeId(m[1]),
      names: { ar: m[2], en: m[3] },
      symptoms: [...m[4].matchAll(/'([^']+)'/g)].map((s) => s[1]),
    });
  }
  return { specialties, labs, radiology, nursing, insurers, conditions };
}

// The public families of the discoverability contract (public-indexable.ts).
const PUBLIC_FAMILIES = new Set([
  "locale_home",
  "products_medicines",
  "medicine_categories",
  "medicine_catalogue",
  "doctors",
  "doctor_grids",
  "facilities",
  "pharmacies",
  "pharmacy_cities",
  "lab_tests",
  "radiology",
  "home_nursing",
  "specialties",
  "conditions",
  "articles",
  "feature_pages",
]);

// Reviewer-maintained denylist (docs/seo/KEYWORD_DATA_MODEL.md §Quality rules).
const DENY_PATTERNS: Array<{ cls: string; pattern: string }> = [
  { cls: "endorsement", pattern: "officially approved" },
  { cls: "endorsement", pattern: "endorsed by" },
  { cls: "endorsement", pattern: "ministry approved" },
  { cls: "endorsement", pattern: "معتمد رسميًا" },
  { cls: "endorsement", pattern: "معتمد رسميا" },
  { cls: "guarantee", pattern: "guaranteed cure" },
  { cls: "guarantee", pattern: "guaranteed results" },
  { cls: "guarantee", pattern: "100%" },
  { cls: "guarantee", pattern: "علاج مضمون" },
  { cls: "guarantee", pattern: "شفاء مضمون" },
  { cls: "guarantee", pattern: "نتائج مضمونة" },
  { cls: "price-superlative", pattern: "cheapest" },
  { cls: "price-superlative", pattern: "lowest price" },
  { cls: "price-superlative", pattern: "free medicine" },
  { cls: "price-superlative", pattern: "الأرخص" },
  { cls: "price-superlative", pattern: "أرخص سعر" },
  { cls: "price-superlative", pattern: "أدوية مجانية" },
  { cls: "competitor", pattern: "vezeeta" },
  { cls: "competitor", pattern: "okadoc" },
  { cls: "competitor", pattern: "altibbi" },
  { cls: "competitor", pattern: "فيزيتا" },
];

const PRICE_TOKENS = ["price", "سعر", "قیمت", "कीमत", "দাম", "presyo"];

function slotsOf(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1]);
}

describe("keyword registry guard", () => {
  it("registry parses and is non-empty", () => {
    expect(registry.version).toBeGreaterThanOrEqual(1);
    expect(registry.clusters.length).toBeGreaterThan(0);
  });

  it("ids are unique and consistent with the record fields", () => {
    const ids = registry.clusters.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of registry.clusters) {
      expect(c.id).toBe(`kw.${c.family}.${c.entityScope}.${c.market.toLowerCase()}.${c.locale}`);
    }
  });

  it("every (market, locale) pair exists — no phantom locales", () => {
    for (const c of registry.clusters) {
      expect(MARKET_LOCALES[c.market], `unknown market ${c.market}`).toBeTruthy();
      expect(MARKET_LOCALES[c.market]).toContain(c.locale);
    }
  });

  it("families are public families; records carry no competitor field", () => {
    for (const c of registry.clusters) {
      expect(PUBLIC_FAMILIES.has(c.family), `unknown family ${c.family}`).toBe(true);
      expect(Object.keys(c)).not.toContain("competitor");
    }
  });

  it("taxonomy discipline: intents, evidence classes, answering elements", () => {
    for (const c of registry.clusters) {
      expect(EVIDENCE_CLASSES).toContain(c.evidenceClass);
      expect(c.intents.length).toBeGreaterThan(0);
      for (const block of c.intents) {
        expect(KEYWORD_INTENTS).toContain(block.intent);
        expect(block.answeringElements.length).toBeGreaterThan(0);
        for (const el of block.answeringElements) expect(ANSWERING_ELEMENTS).toContain(el);
      }
    }
  });

  it("satisfiability: templates use only declared slots, and every slot is used", () => {
    for (const c of registry.clusters) {
      expect(c.slots.length).toBeGreaterThan(0);
      expect(new Set(c.slots).size).toBe(c.slots.length);
      const used = new Set<string>();
      for (const block of c.intents) {
        expect(block.templates.length).toBeGreaterThan(0);
        for (const t of block.templates) {
          for (const s of slotsOf(t)) {
            expect(c.slots, `${c.id}: template uses undeclared slot {${s}}`).toContain(s);
            used.add(s);
          }
          // A template is a phrase, not a bare keyword: it must contain a space.
          expect(t.includes(" "), `${c.id}: bare-keyword template "${t}"`).toBe(true);
        }
      }
      for (const s of c.slots) expect(used.has(s), `${c.id}: slot {${s}} never used`).toBe(true);
    }
  });

  it("one intent + scope + market + locale is owned by exactly one family", () => {
    const owner = new Map<string, string>();
    for (const c of registry.clusters) {
      for (const block of c.intents) {
        const key = `${block.intent}|${c.entityScope}|${c.market}|${c.locale}`;
        const existing = owner.get(key);
        expect(
          existing === undefined || existing === c.family,
          `${key} claimed by both ${existing} and ${c.family}`,
        ).toBe(true);
        owner.set(key, c.family);
      }
    }
  });

  it("publication discipline: machine candidates are never published; validation needs human review", () => {
    for (const c of registry.clusters) {
      if (c.status === "published") expect(c.evidenceClass).not.toBe("machine-candidate");
      if (c.status === "validated") expect(c.translationReview).toBe("reviewed");
      expect(c.sourceRef.length).toBeGreaterThan(20);
    }
  });

  it("denylist: no endorsement, guarantee, price-superlative or competitor phrases", () => {
    for (const c of registry.clusters) {
      for (const block of c.intents) {
        for (const t of block.templates) {
          const lower = t.toLowerCase();
          for (const deny of DENY_PATTERNS) {
            expect(
              lower.includes(deny.pattern),
              `${c.id}: denylisted ${deny.cls} phrase "${deny.pattern}" in "${t}"`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it("price phrases only where the page actually shows a price", () => {
    for (const c of registry.clusters) {
      for (const block of c.intents) {
        const promisesPrice = block.templates.some((t) =>
          PRICE_TOKENS.some((tok) => t.toLowerCase().includes(tok)),
        );
        if (promisesPrice) {
          expect(
            block.answeringElements.includes("schema") ||
              block.answeringElements.includes("bodySection"),
            `${c.id}/${block.intent}: price phrase without a price-bearing answering element`,
          ).toBe(true);
        }
      }
    }
  });
});

describe("derived registry guard (Phase 2 foundation rule)", () => {
  const sources = catalogueEntities();
  const IN_REPO_CLASSES = ["specialties", "labs", "radiology", "nursing", "insurers", "conditions"];
  const RUNTIME_CLASSES = ["doctors", "medicines", "facilities", "pharmacies"];

  it("derived registry parses, is generated, and is non-empty", () => {
    expect(derived.version).toBeGreaterThanOrEqual(1);
    expect(derived.generatedBy).toContain("derive-keywords");
    expect(derived.records.length).toBeGreaterThan(0);
    expect(derived.droppedPhrases).toBeGreaterThanOrEqual(0);
  });

  it("derived ids are unique and consistent with the record fields", () => {
    const ids = derived.records.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const violations: string[] = [];
    for (const r of derived.records) {
      const expected = `kwd.${r.entityClass}.${r.entityId}.${r.market.toLowerCase()}.${r.locale}`;
      if (r.id !== expected) violations.push(`${r.id}: id should be ${expected}`);
      if (!MARKET_LOCALES[r.market]?.includes(r.locale)) {
        violations.push(`${r.id}: locale ${r.locale} not in market ${r.market}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("derived discipline: machine candidates only, never published or validated", () => {
    const violations: string[] = [];
    for (const r of derived.records) {
      if (r.evidenceClass !== "machine-candidate") violations.push(`${r.id}: evidenceClass ${r.evidenceClass}`);
      if (r.status !== "candidate") violations.push(`${r.id}: status ${r.status}`);
      if (!(r.sourceRef.length > 10)) violations.push(`${r.id}: sourceRef too short`);
      if (!(r.phrases.length > 0)) violations.push(`${r.id}: no phrases`);
    }
    expect(violations).toEqual([]);
  });

  it("derived taxonomy: intents, elements, families; insurers are suggestion-only", () => {
    const intents = new Set<string>(KEYWORD_INTENTS);
    const elements = new Set<string>(ANSWERING_ELEMENTS);
    const violations: string[] = [];
    for (const r of derived.records) {
      for (const p of r.phrases) {
        if (!intents.has(p.intent)) violations.push(`${r.id}: intent ${p.intent}`);
        if (!(p.answeringElements.length > 0)) violations.push(`${r.id}: no answering elements`);
        for (const el of p.answeringElements) {
          if (!elements.has(el)) violations.push(`${r.id}: answering element ${el}`);
        }
        if (r.entityClass === "insurers") {
          // No public insurer page exists: a derived insurer phrase may only
          // ever claim the in-app search-suggestion surface.
          if (p.family !== "insurers") violations.push(`${r.id}: family ${p.family}`);
          if (p.answeringElements.length !== 1 || p.answeringElements[0] !== "searchSuggestion") {
            violations.push(`${r.id}: insurer elements ${p.answeringElements.join(",")}`);
          }
        } else if (!PUBLIC_FAMILIES.has(p.family)) {
          violations.push(`${r.id}: family ${p.family}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("derived phrases inherit the template layer: family + intent is owned by a cluster", () => {
    const owned = new Set<string>();
    for (const c of registry.clusters) {
      for (const block of c.intents) owned.add(`${c.family}|${block.intent}|${c.market}|${c.locale}`);
    }
    const violations: string[] = [];
    for (const r of derived.records) {
      if (r.entityClass === "insurers") continue;
      for (const p of r.phrases) {
        if (!owned.has(`${p.family}|${p.intent}|${r.market}|${r.locale}`)) {
          violations.push(`${r.id}: ${p.family}/${p.intent} not owned by any ${r.market}/${r.locale} cluster`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("derived phrases pass the same denylist and price-element rules as templates", () => {
    const violations: string[] = [];
    for (const r of derived.records) {
      for (const p of r.phrases) {
        const lower = p.text.toLowerCase();
        for (const deny of DENY_PATTERNS) {
          if (lower.includes(deny.pattern)) {
            violations.push(`${r.id}: denylisted ${deny.cls} in "${p.text}"`);
          }
        }
        if (
          PRICE_TOKENS.some((tok) => lower.includes(tok)) &&
          !p.answeringElements.includes("schema") &&
          !p.answeringElements.includes("bodySection")
        ) {
          violations.push(`${r.id}: price phrase "${p.text}" without a price-bearing element`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("coverage: every catalogue entity with an in-repo source has a derived record", () => {
    // Map index, not a find() per entity×locale: the linear scan is
    // O(entities × records) and fatal once a runtime class joins.
    const byKey = new Set(derived.records.map((r) => `${r.entityClass}|${r.entityId}|${r.locale}`));
    const violations: string[] = [];
    for (const cls of IN_REPO_CLASSES) {
      const entities = sources[cls];
      expect(entities.length, `${cls}: source entities`).toBeGreaterThan(0);
      for (const e of entities) {
        for (const [locale, name] of Object.entries(e.names)) {
          if (!name) continue;
          if (!byKey.has(`${cls}|${e.id}|${locale}`)) {
            violations.push(`${cls}#${e.id} (${locale}) has no derived record`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("anti-fabrication: derived records trace to real entities, real names, real fields", () => {
    // Map indexes per class, not a find() per record (quadratic at scale).
    const entityByClass = new Map<string, Map<string, SourceEntity>>(
      IN_REPO_CLASSES.map((cls) => [cls, new Map(sources[cls].map((e) => [e.id, e]))]),
    );
    const violations: string[] = [];
    for (const r of derived.records) {
      const entities = entityByClass.get(r.entityClass);
      if (!entities) continue;
      const entity = entities.get(r.entityId);
      if (!entity) {
        violations.push(`${r.id}: entity not in the catalogue source`);
        continue;
      }
      const name = entity.names[r.locale];
      if (!name) {
        violations.push(`${r.id}: entity has no name in locale ${r.locale}`);
        continue;
      }
      const symptoms = entity.symptoms ? new Set(entity.symptoms) : null;
      for (const p of r.phrases) {
        if (p.sourceField === "symptoms") {
          if (!symptoms?.has(p.text)) {
            violations.push(`${r.id}: symptom phrase not in the catalogue`);
          }
        } else if (!p.text.includes(name)) {
          violations.push(`${r.id}: phrase "${p.text}" does not contain the catalogue name "${name}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("class accounting: in-repo classes derived; runtime classes export-pending with zero records", () => {
    const countByClass = new Map<string, number>();
    for (const r of derived.records) countByClass.set(r.entityClass, (countByClass.get(r.entityClass) ?? 0) + 1);
    const classByName = new Map<string, (typeof derived.classes)[number]>(derived.classes.map((c) => [c.entityClass, c]));
    for (const cls of IN_REPO_CLASSES) {
      const cov = classByName.get(cls);
      expect(cov?.status, cls).toBe("derived");
      expect(cov?.source, cls).toBeTruthy();
      expect(
        countByClass.get(cls) ?? 0,
        `${cls}: class table count vs records`,
      ).toBe(cov?.records);
    }
    for (const cls of RUNTIME_CLASSES) {
      const cov = classByName.get(cls);
      expect(cov?.status, cls).toBe("export-pending");
      expect(
        countByClass.get(cls) ?? 0,
        `${cls}: no record may be shipped before a production catalogue export`,
      ).toBe(0);
    }
  });
});

describe("keyword registry guard — stuffing discipline (seo.md 14.2)", () => {
  const allTemplates = registry.clusters.flatMap((c) =>
    c.intents.flatMap((b) => b.templates.map((t) => ({ cluster: c.id, template: t }))),
  );

  it("no template repeats a slot (each element is named once per phrase)", () => {
    expect(allTemplates.length).toBeGreaterThan(0);
    for (const { cluster, template } of allTemplates) {
      const slots = slotsOf(template);
      expect(
        new Set(slots).size,
        `${cluster}: a slot is repeated in "${template}"`,
      ).toBe(slots.length);
    }
  });

  it("no template repeats a word in its static text", () => {
    for (const { cluster, template } of allTemplates) {
      const words = template
        .replace(/\{[^}]+\}/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      expect(
        new Set(words).size,
        `${cluster}: a word is repeated in "${template}"`,
      ).toBe(words.length);
    }
  });

  it("no two templates in the registry are the same phrase", () => {
    const seen = new Map<string, string>();
    for (const { cluster, template } of allTemplates) {
      expect(
        seen.has(template),
        `"${template}" appears in both ${seen.get(template)} and ${cluster}`,
      ).toBe(false);
      seen.set(template, cluster);
    }
  });

  it("templates are single phrases, never comma-separated keyword lists", () => {
    for (const { cluster, template } of allTemplates) {
      expect(template.includes(","), `${cluster}: list separator in "${template}"`).toBe(false);
      expect(template.includes("،"), `${cluster}: list separator in "${template}"`).toBe(false);
    }
  });
});