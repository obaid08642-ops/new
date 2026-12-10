/**
 * Contract tests for the AI-visibility prompt-testing dataset (seo.md
 * Phase 13.3). Run: REPO_ROOT=<repo> node --test tools/seo/ai-prompt-set.test.mjs
 *
 * Proves, from the real repo tree:
 *  1. Determinism — regenerating the dataset reproduces the committed
 *     tools/seo/ai-prompt-set.json byte for byte.
 *  2. Shape — the set sits inside the spec's 50–200 question band, ids are
 *     unique, locales are ar/en only, and every entity is asked in both.
 *  3. Satisfiability — every entity question names an entity that the
 *     Phase 2 derivation also derived from the catalogue (same class + id),
 *     so the set never asks about an entity the platform does not publish.
 *  4. Denylist — no prompt carries a denylisted claim or a competitor name
 *     (competitor mentions are measured in the ANSWERS, never seeded).
 *  5. Protocol — the six engines and the eight scoring metrics of seo.md
 *     13.3 are all named in the dataset's protocol block.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPromptSet } from "./ai-prompt-set.mjs";
import { DENY_PATTERNS } from "./derive-keywords.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.REPO_ROOT ?? path.resolve(HERE, "..", "..");
const COMMITTED = path.join(HERE, "ai-prompt-set.json");

test("determinism: regeneration reproduces the committed dataset byte for byte", () => {
  const a = JSON.stringify(buildPromptSet(REPO), null, 2) + "\n";
  const b = JSON.stringify(buildPromptSet(REPO), null, 2) + "\n";
  assert.equal(a, b);
  assert.equal(a, readFileSync(COMMITTED, "utf8"));
});

test("shape: 50–200 questions, unique ids, ar/en only, entities asked in both locales", () => {
  const set = buildPromptSet(REPO);
  assert.ok(set.questions.length >= 50 && set.questions.length <= 200, `count ${set.questions.length} outside 50–200`);
  const ids = new Set(set.questions.map((q) => q.id));
  assert.equal(ids.size, set.questions.length, "duplicate question ids");
  for (const q of set.questions) assert.ok(q.locale === "ar" || q.locale === "en", `locale ${q.locale}`);
  const byEntity = new Map();
  for (const q of set.questions) {
    if (q.entityClass === "platform") continue;
    const key = `${q.entityClass}:${q.entityId}`;
    byEntity.set(key, [...(byEntity.get(key) ?? []), q.locale]);
  }
  for (const [key, locales] of byEntity) {
    assert.deepEqual([...locales].sort(), ["ar", "en"], `${key} not asked in both locales`);
  }
});

test("satisfiability: every entity question's entity is in the Phase 2 derived registry", () => {
  const set = buildPromptSet(REPO);
  const derived = JSON.parse(readFileSync(path.join(REPO, "patient-web/lib/seo/keywords/derived.json"), "utf8"));
  const derivedKeys = new Set(derived.records.map((r) => `${r.entityClass}:${r.entityId}`));
  for (const q of set.questions) {
    if (q.entityClass === "platform") continue;
    assert.ok(derivedKeys.has(`${q.entityClass}:${q.entityId}`), `${q.id}: entity not in derived registry`);
  }
  // Insurers have no public page (FP-2): they must not expect a URL citation.
  for (const q of set.questions.filter((x) => x.entityClass === "insurers")) {
    assert.equal(q.citationExpected, false, `${q.id}: insurer question expects a citation that cannot exist`);
  }
});

test("denylist: no prompt carries a denylisted claim or competitor name", () => {
  const set = buildPromptSet(REPO);
  assert.equal(set.droppedPrompts, 0, "generator dropped prompts on the real catalogues — investigate, do not ship silently");
  for (const q of set.questions) {
    const lower = q.prompt.toLowerCase();
    for (const p of DENY_PATTERNS) assert.ok(!lower.includes(p), `${q.id} hits denylist pattern ${p}`);
  }
});

test("protocol: six engines and the eight seo.md 13.3 metrics are named", () => {
  const set = buildPromptSet(REPO);
  assert.deepEqual(set.protocol.engines, ["ChatGPT", "Gemini", "Perplexity", "Claude", "Copilot", "Grok"]);
  for (const m of ["brandMentions", "urlCitations", "citationFrequency", "citedFactCorrectness", "competitorMentions", "citationShare", "referralVisits", "citationStability"]) {
    assert.ok(set.protocol.metrics.includes(m), `metric ${m} missing`);
  }
  assert.equal(set.protocol.cadence, "monthly");
});
