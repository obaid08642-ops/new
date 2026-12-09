/**
 * Opening-keywords registry — types, taxonomy and validity map.
 * Data: ./registry.json. Model doc: docs/seo/KEYWORD_DATA_MODEL.md.
 * Guard: patient-web/tests/keyword-registry.test.ts.
 *
 * Satisfiability governs: every registered phrase names the page element that
 * answers it. A record whose evidenceClass is "machine-candidate" can never be
 * "published" — machine candidates prove satisfiability, not demand (seo.md 2.3).
 */

export const KEYWORD_INTENTS = [
  "find-provider",
  "book-visit",
  "book-video",
  "medicine-price",
  "medicine-availability",
  "pharmacy-delivery",
  "lab-test-book",
  "radiology-book",
  "home-nursing",
  "insurance-coverage",
  "condition-info",
  "service-info",
  "offer",
] as const;
export type KeywordIntent = (typeof KEYWORD_INTENTS)[number];

export const EVIDENCE_CLASSES = [
  "observed-query",
  "autocomplete",
  "related-search",
  "tool-estimate",
  "console-query",
  "competitor-topic",
  "human-researched",
  "machine-candidate",
] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export const ANSWERING_ELEMENTS = [
  "title",
  "h1",
  "metaDescription",
  "faq",
  "schema",
  "llms",
  "bodySection",
  "searchSuggestion",
] as const;
export type AnsweringElement = (typeof ANSWERING_ELEMENTS)[number];

/** Market → locales that genuinely exist for it. EG is ar/en only — ever. */
export const MARKET_LOCALES: Record<string, readonly string[]> = {
  SA: ["ar", "en", "ur", "hi", "bn", "fil"],
  EG: ["ar", "en"],
};

export type KeywordIntentBlock = {
  intent: KeywordIntent;
  templates: string[];
  answeringElements: AnsweringElement[];
};

export type KeywordCluster = {
  id: string;
  family: string;
  entityScope: string;
  market: string;
  locale: string;
  slots: string[];
  intents: KeywordIntentBlock[];
  evidenceClass: EvidenceClass;
  status: "candidate" | "validated" | "published";
  translationReview: "authored-from-app-strings" | "pending" | "reviewed";
  sourceRef: string;
};

export type KeywordRegistry = {
  version: number;
  clusters: KeywordCluster[];
};

/**
 * Derived layer (KEYWORD FOUNDATION RULE, owner 2026-12-09): per-entity
 * keyword records GENERATED from the catalogue entities themselves by
 * tools/seo/derive-keywords.mjs — never hand-authored. Data: ./derived.json.
 * The template clusters above are the pattern layer; a derived record is one
 * catalogue entity in one locale, its phrases instantiated from that
 * entity's own catalogue fields (name, active ingredient, category, …) by
 * the generator's documented rules. Re-running the generator over a new
 * market's catalogue emits that market's records with zero hand edits.
 *
 * A derived record is always a machine-candidate: derivation proves
 * satisfiability (each phrase names its answering elements), not demand.
 */
export const DERIVED_ENTITY_CLASSES = [
  "specialties",
  "labs",
  "radiology",
  "nursing",
  "insurers",
  "conditions",
  "locations",
  "doctors",
  "medicines",
  "facilities",
  "pharmacies",
] as const;
export type DerivedEntityClass = (typeof DERIVED_ENTITY_CLASSES)[number];

export type DerivedPhrase = {
  text: string;
  /** Public family whose surface answers the phrase ("insurers" = in-app search only). */
  family: string;
  intent: KeywordIntent;
  answeringElements: AnsweringElement[];
  /** The catalogue field the phrase was derived from (name_ar, symptoms, …). */
  sourceField: string;
  /** The generator rule that produced it (tools/seo/derive-keywords.mjs). */
  rule: string;
};

export type DerivedRecord = {
  id: string;
  entityClass: DerivedEntityClass;
  entityId: string;
  /** Present when the catalogue carries no stable id and the id is a deterministic name slug. */
  entityIdSource?: "name-slug";
  market: string;
  locale: string;
  phrases: DerivedPhrase[];
  evidenceClass: EvidenceClass;
  status: "candidate" | "validated" | "published";
  sourceRef: string;
};

export type DerivedClassCoverage = {
  entityClass: DerivedEntityClass;
  /** Repo-relative catalogue source, or null for runtime-only classes. */
  source: string | null;
  status: "derived" | "export-pending";
  entitiesEligible: number | null;
  records: number;
  note?: string;
};

export type DerivedRegistry = {
  version: number;
  generatedBy: string;
  sourceMarket: string;
  marketStatus: "live" | "staged-not-live";
  classes: DerivedClassCoverage[];
  records: DerivedRecord[];
  droppedPhrases: number;
};
