# Keyword Data Model — Nabd Plus (seo.md Phase 2)

The central keyword intelligence model. One model, dimensioned — never
independent hand-made lists per country (seo.md 2.1). The registry data lives
in `patient-web/lib/seo/keywords/registry.json`; the types, taxonomy and
validity map live in `patient-web/lib/seo/keywords/registry.ts`; the guard is
`patient-web/tests/keyword-registry.test.ts`. Registry changes ride
reviewer-approved PRs, like the design baselines — keywords are a ranking
surface and a medical-claims surface.

## Record: the keyword cluster

One record = one **cluster**: a set of phrase templates that share one target
page family, one entity scope, one market and one language, grouped by intent.

| Field | Meaning |
|---|---|
| `id` | Stable ID: `kw.<family>.<scope>.<market>.<locale>` — never a translated name |
| `family` | A public family id from the discoverability contract (public-indexable) |
| `entityScope` | The catalogue the slots instantiate from (`specialties`, `medicines`, `lab_tests`, `radiology`, `nursing`, `pharmacies`, `conditions`, `family` = the family landing itself) |
| `market` | `SA` today. EG records may be added only with locales ar/en (validity map) and only when the EG market exists in code |
| `locale` | One of ar, en, ur, hi, bn, fil (SA). EG locale shape is ar/en only — the guard rejects phantom-locale records |
| `intents[]` | One or more intents from the controlled taxonomy; each with its own templates and answering elements |
| `intents[].templates[]` | Phrase patterns in the record's language, with `{slots}` instantiated from the entity scope (e.g. `{specialty}`, `{city}`, `{medicine}`, `{test}`, `{scan}`, `{service}`, `{condition}`) |
| `intents[].answeringElements[]` | **Satisfiability:** the page elements that answer these phrases — `title`, `h1`, `metaDescription`, `faq`, `schema`, `llms`, `bodySection`, `searchSuggestion`. A phrase with no answering element is built into the page or dropped — never left as a bare meta keyword |
| `evidenceClass` | One of the eight classes below. Records the *demand* evidence, not the satisfiability proof |
| `status` | `candidate` → `validated` → `published`. **A `machine-candidate` record can never be `published`** (guard-enforced) |
| `translationReview` | `authored-from-app-strings` (ar/en seed) or `pending` — a record is not `validated` for a locale until a human reviewer has passed its templates (owner rule: human translation review) |
| `sourceRef` | Where the pattern came from (app locale strings, catalogue structure, console export id, …) — every record is traceable |

## Evidence classes (seo.md 2.3 — never mixed)

1. `observed-query` — a real query seen in Search Console / logs.
2. `autocomplete` — a search-engine autocomplete suggestion.
3. `related-search` — a related-searches observation.
4. `tool-estimate` — a keyword-tool estimate (volume claims only from a reliable source; suggestion-level data is labelled as such).
5. `console-query` — a Search Console query export.
6. `competitor-topic` — a topic derived from competitor page structure (topics only — never competitor names in rendered content).
7. `human-researched` — a locally researched expression, human-authored.
8. `machine-candidate` — machine-generated candidate awaiting validation. The
   2026-12-09 seed is honestly this class: templates derived from the
   platform's own catalogue structure and app locale strings prove
   *satisfiability*, not demand.

## Intent taxonomy (re-based for a healthcare marketplace)

`find-provider`, `book-visit`, `book-video`, `medicine-price`,
`medicine-availability`, `pharmacy-delivery`, `lab-test-book`,
`radiology-book`, `home-nursing`, `insurance-coverage`, `condition-info`,
`service-info`, `offer`. An intent is registered for a family only when that
family's page can answer it truthfully. One intent + entity scope + market +
locale is owned by exactly one family — two families claiming it is a guard
failure (cannibalization control, seo.md 2.9).

## Quality rules / denylist (guard-enforced, seo.md 2.10)

Blocked in any template, in any language:
- **Endorsement claims** — phrases claiming regulator or ministry endorsement
  ("officially approved", "معتمد رسميًا", "endorsed by", …). Pages never claim
  SFDA/EDA/MOH endorsement.
- **Guarantee / outcome claims** — "guaranteed cure", "علاج مضمون", "100%", …
- **Price superlatives and free claims** — "cheapest", "الأرخص", "free
  medicine", "أدوية مجانية", … A price phrase is allowed only where the page
  actually shows a price (the answering element must include the price-bearing
  element).
- **Competitor brands** — a reviewer-maintained blocklist; competitor names
  never appear in templates, meta or hidden text.
- **Phantom locales** — a record whose (market, locale) pair is outside the
  validity map (e.g. ur/hi/bn/fil for EG).
- **Doorway duplicates** — templates that differ only by slot order or filler
  words are one template, not two records.

## Prioritization (seo.md 2.8)

Score = demand evidence (class weight) × relevance to available data ×
intent value × market/language demand × data availability × confidence.
Volume alone never prioritizes. Seed order (owner rule): top families in
full for SA first — doctors/specialties, medicines, labs, radiology, nursing,
pharmacies, conditions — the long tail expands from Search Console evidence
after launch, not by generating every combination.

## Feeds (later phases — the registry is the source)

Web meta templates, llms keyword Q&A, in-app/web search suggestions and the
ASO keyword fields all read from this registry once records reach
`validated`. Nothing renders a `candidate` record as proven demand.

## Derivation layer — the foundation rule (owner, 2026-12-09)

Opening keywords are **derived from the catalogue entities themselves** —
never hand-authored per entity or per country. The registry therefore has
two layers:

- **Template layer** (`registry.json` clusters): hand-authored phrase
  *patterns* with slots, per family × market × locale. This layer owns
  satisfiability per family (which page elements answer which intents).
- **Derived layer** (`patient-web/lib/seo/keywords/derived.json`):
  per-entity records **generated** by `tools/seo/derive-keywords.mjs` from
  the catalogue sources. One record = one catalogue entity in one locale;
  its phrases are instantiated from that entity's own catalogue fields by
  the generator's rules (each rule cites the template cluster it descends
  from — the city-less form of a registered template, or the entity name
  itself as a search suggestion). A derived record is always
  `machine-candidate` / `candidate`: derivation proves satisfiability, not
  demand.

**Auto-flow:** when a new country's catalogue lands, re-running the
generator over that catalogue emits its per-entity records with zero
hand-authored work (proven 2026-12-09 over the staged EG pack: 0 → 572
records — 16 insurers + 27 governorates + 243 cities from the pack's own
files, as then measured. Correction (2026-12-10): the pack's 29 insurance
rows are 16 insurers + 13 TPAs, with licence numbers 0/29 pending the FRA
register ("health-licensed" rested on secondary sources), and the city count
is 258, not 243 (the measurement regex missed 15 Sinai cities). 572 is the
as-run figure over the then-measured pack; re-running the proof over the
corrected pack is still pending). EG records do not ship in `derived.json`
until EG is a market in code; the proof output is a generator artifact, kept with the
phase evidence.

### Sources, eligibility, identity

| Class | Source (repo) | Eligibility (the catalogue's own governance) | Entity id |
|---|---|---|---|
| specialties (33) | `backend/src/modules/catalogs/seed-data/specialties.json` | `active` | catalogue `id` |
| labs (59 of 65) | `backend/src/modules/catalogs/seed-data/labs.json` | `public_eligibility` + `medical_review_status = approved` | `short_code`, else row `id` |
| radiology (30 of 34) | `backend/src/modules/catalogs/seed-data/radiology.json` | same governance pair | `short_code` |
| nursing (30 of 33) | `backend/src/modules/catalogs/seed-data/nursing.json` | same governance pair | row `id`, else deterministic name slug (`entityIdSource: name-slug`) |
| insurers (25 of 29) | `backend/src/modules/catalogs/content/insurance-official.v1.json` | `health_insurance_licensed` | `seed_code`, else `unified_no` |
| conditions (7) | `backend/src/modules/entity-graph/seeds/conditions.data.ts` | `is_active` | `code` |

An entity the catalogue has not cleared gets **no record** — derivation
never fabricates coverage. A derived record exists only for a locale in
which the entity has a real name field (specialties: ar/en/ur/hi/bn/tl —
`tl` maps to the registry's `fil` locale; the other classes' names are
ar/en by the owner's names decision). The generator never translates a name.

Derived phrase fields per class include: specialties → find-provider /
book-visit / service-info patterns over the name; labs and radiology →
booking + price patterns over the name (price phrases only with the
price-bearing `schema` element, as in the template layer); nursing → the
at-home pattern; conditions → symptom/about patterns over the name **plus
the catalogue's own recorded symptom expressions** (`sourceField:
symptoms`); insurers → the name itself as an in-app search suggestion.

**Insurer surface rule:** no public insurer page exists today (the public
surface is the FP-2 decision), so a derived insurer phrase may claim the
`searchSuggestion` answering element **only** — never a page element. The
guard enforces this; the records power in-app insurer search suggestions
and may not be rendered as page keywords.

### Runtime-only classes (doctors, medicines, facilities, pharmacies)

These are database state, not catalogue files, so no derived record ships
for them yet — the class table in `derived.json` marks them
`export-pending` with zero records, and the guard fails if a record appears
before its export. The generator carries a proven adapter per class
(`derive-keywords.mjs --export <class> <export.json>`, fixture-tested in
`derive-keywords.test.mjs`):

- **doctors** — export shape: `id, name_ar, name_en, specialty_ar,
  specialty_en, city_ar, city_en` (the public doctor entity's fields).
- **medicines** — `id, name_ar, name_en, active_ingredient, strength,
  category_ar, category_en` (the public medicine shape). Derivation uses
  the drug's **name, active ingredient, strength and category** — the
  foundation rule's fields. Free-text description/uses do not templatize
  honestly and are not phrase sources; they become sources only if a
  future export carries them as structured lists.
- **facilities** — `slug, name_ar, name_en, type, city_ar, city_en`.
- **pharmacies** — `id, name_ar, name_en, city_ar, city_en`.

Producing the production exports and running the generator over them is
the owner/reviewer leg (the count-pull pattern, PR-SEO-0): the mechanism
is built and fixture-proven; only the production data run is external.

### Guard (extended)

`patient-web/tests/keyword-registry.test.ts` now also fails when: a
catalogue entity of an in-repo class has **no derived record** (coverage is
re-derived from the sources inside the test); a derived record traces to
no real entity, a locale the entity has no name in, or a phrase that does
not contain the entity's real catalogue name (anti-fabrication); a derived
phrase hits the denylist or promises a price without a price-bearing
element; an insurer phrase claims anything but `searchSuggestion`; or a
runtime class ships a record before its export. The generator's own
contract test (`tools/seo/derive-keywords.test.mjs`) proves regeneration
reproduces `derived.json` byte for byte, so a stale generated file fails
CI too.
