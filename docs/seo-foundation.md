# SEO Foundation Rules — Nabd Plus

The human-readable rules behind the machine-checked discoverability guards.
Execution spec of record: the owner's seo.md (Phases 0–16) as re-based in the
programme tracker (`SEO-EXECUTION-SPEC.md`). If this doc and the guards ever
disagree, the guards win and this doc is the bug.

## 1. One registry of what is public

`patient-web/lib/seo/public-indexable.ts` is the single registry of indexable
URL families. A URL family is public only if it is in that registry. Account
trees, signed-in screens and internal flows are never in it — the pharmacy
entry carries an explicit negative lookahead for the signed-in pharmacy
sub-screens (cart, chat, payment, …) that share its prefix.

**Governance rule:** an entity that has not cleared its review/eligibility
gate renders `robots: { index: false }` while staying visible to patients.
Not-cleared ⇒ noindex, always. Nothing is indexed "to be fixed later".

## 2. Canonical policy

- Every indexable page carries an absolute, self-referencing canonical for its
  own locale version. Languages are never canonicalized to English, entities
  never to one another, and valuable pages never to a generic category page.
- Sitemap URLs and canonical URLs must agree; the sitemap children are built
  from the same public families as the registry.
- Slug changes go through the backend slug-history + resolve-301 machinery
  (`backend/src/modules/seo-search`): the old URL answers with a redirect,
  never a silent 404 or a duplicate.

## 3. Hreflang rules

- Alternates are per-locale-slug (a localized page's slug is localized),
  reciprocal, and include the page itself; every alternate must be valid and
  indexable.
- `x-default` is **ar** — the real default locale.
- **EG locale shape is ar + en only.** Hreflang must never claim ur/hi/bn/fil
  versions for the Egypt market; those locales exist for SA only. The same
  validity map governs the keyword registry (phantom-locale phrases are
  denylisted).
- No visitor is force-redirected by IP or browser language; language follows
  the device-language rule with a visible selector and a stored explicit
  choice winning.

## 4. Slugs

Slugs are stable, localized per language, and are never used as identifiers
across systems (entities carry stable IDs; translated names are display
data). A slug does not change when a title changes.

## 5. AI-crawler and agent policy

- `robots.txt` (patient-web/lib/seo/robots-policy.ts) grants the public
  surface to every named search and AI crawler, with Content-Signal
  `search=yes, ai-input=yes, ai-train=yes` (owner decision 2026-10-29: search,
  AI-input and training are one explicit grant, reviewed as a business
  decision, not a default).
- Discovery files (`.well-known/*`, `llms.txt`, `llms-full.txt`) must only
  name URLs that resolve — `tests/ai-discovery-contract.test.ts` enforces it.
- Policy in code is not proof of access in production: hosting/WAF settings
  can silently block bots the robots file grants. The fetched-evidence
  verification loop is the control; never claim a bot can read the site from
  the robots file alone. The loop is executable:
  `tools/seo/bot-fetch-audit.mjs` samples real URLs from the live sitemap
  index and fetches each one as every named crawler below, failing (exit 2)
  on any block, noindex header, or non-HTML answer. Live runs are
  owner/ops-side (production cannot be honestly fetched from every
  environment); the tool's contract test runs in CI.

### 5.1 AI answer engines and the index each one reads (Phase 8.1, verified 2026-12-09)

| Engine | Reads | Platform consequence |
|---|---|---|
| ChatGPT Search | Bing index + own crawlers (OAI-SearchBot, GPTBot, ChatGPT-User) | Bing indexing and crawler access are load-bearing |
| Microsoft Copilot | Bing index | Same Bing dependency as ChatGPT Search |
| Google AI Overviews / AI Mode / Gemini | Google index (Googlebot, Google-Extended) | Standard Google SEO governs AI answers |
| Perplexity | Own crawl (PerplexityBot, Perplexity-User) | Direct crawler access required |
| Claude | Own crawl (ClaudeBot, Claude-SearchBot, Claude-User) | Direct crawler access required |
| Grok | xAI publishes no official crawler token or IP list (checked 2026-12-09; tokens circulating in third-party lists are unconfirmed by the operator) | No token is named in robots-policy: the wildcard grant covers any xAI fetcher, and Grok access cannot be bot-verified — never invent a token to "fix" this |

Citation and answer measurement against these engines is the Phase 13
programme; this phase owns access, answer-shaped content, and the files
(`llms.txt` / `llms-full.txt`, §5) the engines read.

## 6. Regulator-scoped data fields

- SA medicine prices and facts are the **SFDA**-scoped fields; EG will use
  **EDA** fields. A market's pages render only its own regulator's fields.
- Insurer data comes only from official sources (the Insurance Authority
  licensed-companies register; file carries source, document date and
  retrieved date). Licence numbers render only when sourced — never
  placeholder, never inferred.
- No page may claim regulator endorsement. Claims a page cannot answer
  truthfully are denylisted in the keyword layer, not softened in copy.

## 7. The discoverability contract (CI gate)

`patient-web/tests/discoverability-contract.test.ts` fails CI when any public
family lacks one of the five legs:

1. an indexable sample URL in the registry,
2. a sitemap source under `app/sitemaps`,
3. an llms.txt / llms-full.txt mention,
4. a deep-link mapping in `lib/app-links.ts`,
5. a structured-data type from the shared builders or the family's pages.

A leg may be replaced only by a named exemption with a real reason recorded
in the test, and the total exemption count is capped (baseline 6, 2026-12-09);
raising the cap is a reviewed change, like a design-token baseline. Adding a
family to the registry without adding it to the contract fails the gate.

## 8. Structured data honesty

JSON-LD must match visible content, use only properties the data supports,
and never fabricate reviews or ratings (AggregateRating only from real
review data). Types are chosen per page purpose — the medical family
(Physician, Pharmacy, MedicalCondition/Test/Procedure, Product+Offer+
DrugStrength, FAQPage, …); finance types are never force-fit onto a
healthcare page.

## 9. Public API, MCP and agent surfaces (Phase 9 evaluation)

seo.md Phase 9 asks for an *evaluation* of a documented read-only public
API and of an MCP server. Both already exist; this section is the
evaluation record (verified from source, 2026-12-09). The agent-commerce
build itself (AC-1…AC-6) is specified in
`docs/review/AGENT_COMMERCE_SPEC_2026-10-12.md`. MCP is a distribution and
integration channel, not a ranking factor.

### Public data API (9.1, re-based: entities, not assets)

- Lookup, current fee/price, market and freshness data are served by the
  versioned REST API (`/api/v1`, URI versioning, default v1): the public
  medicine list and product cards (`/public/medicines`,
  `/public/products/*`), public categories, the doctors listing, the
  published labs / radiology / nursing catalogues, the AI-catalog feeds
  (`/public/ai-catalog/products`, `/public/ai-catalog/services`), the
  merchant feed, and the SEO resolve / meta / sitemap endpoints. Every
  priced payload names its currency (the market's `DEFAULT_CURRENCY`;
  SA = SAR, the only live market).
- The public developer surface is deliberately a *subset*:
  `.well-known/openapi.json` documents the public catalogue operations
  only and says so; the full generated OpenAPI document
  (`backend/openapi.json`, served at `/api/docs` when Swagger is enabled)
  covers the whole API. `.well-known/api-catalog` (RFC 9727 linkset) and
  `.well-known/ai-catalog.json` index the feeds and their status endpoint.
- Historical price: a `medicine_price_history` collection is written on
  every price change, but its only readers are admin endpoints. No public
  history series exists; exposing one is an owner decision (Phase 9
  checklist), not a silent build.
- Currency conversion / unit conversion (price-spec items) re-base away:
  one live market means amounts are unambiguous because the currency is
  named on every payload, and this catalogue's unit data is the medicine's
  strength / form / package size, served as fields (and as DrugStrength in
  the structured data, Phase 6).
- Per-record source bookkeeping (`sfda_price_source`,
  `sfda_price_updated_at`) is internal by design (Issue 1555,
  `backend/src/modules/medicines/public-medicine.ts`): the public price
  *is* the SFDA official price, and source attribution lives at catalogue
  level (`/data-sources`, Phases 4/5). The public freshness signals are
  the record timestamps (`updatedAt`, sitemap lastmod) and `last_reviewed`
  on the product surface.

### API design documentation (9.2)

- Authentication: the OAuth metadata documents (RFC 8414 / RFC 9728,
  under `.well-known/`), `auth.md` (the agent-facing service
  documentation), and the OpenAPI security scheme (`access-token`; roles
  and ownership are documented per operation — authentication never
  implies authorization).
- Rate limits: enforced, and stated here and in `auth.md` — global REST
  default 200 requests/minute per client (tunable per deployment via
  `THROTTLER_LIMIT`); MCP RPC 30/minute; signed-in agent tools 30/minute
  per client+patient, with write tools capped at 10/hour per patient; the
  public agent-commerce checkout-session 10/minute.
- Errors: one central catalogue and envelope
  (`backend/src/common/error-catalog.ts` and the error-envelope contract);
  MCP errors map to the same codes (`RATE_LIMITED`,
  `AUTHENTICATION_REQUIRED`, …) and never leak stack traces or storage
  internals (pinned by `agent-safety.spec.ts`).
- Pagination: `page`/`limit` (plus cursor variants) on the list
  endpoints, documented per operation in the generated OpenAPI document.
- Versioning: URI `/api/v1`; the MCP transport negotiates its own
  protocol versions (2025-06-18 current, 2024-11-05 legacy) and refuses
  unknown ones before any tool runs.
- Availability: `/health/liveness`, linked as the status document from
  the API catalog and the public OpenAPI subset.
- Licensing: catalogue data ships only from official sources [FIX-11];
  reuse terms for API data are an owner decision if the API is ever
  commercialized (Phase 9 checklist) — no licence is claimed today.
- No private credentials or internal infrastructure are exposed: public
  payloads pass the internal-field strippers (`public-medicine.ts`,
  `StripInternalReviewFieldsInterceptor`).

### MCP (9.3)

- Anonymous tools are read-only: `search_entities`, `get_entity_detail`,
  `find_alternatives` (the re-based "compare": therapeutic equivalents
  with prices), `check_availability` (honest by construction — it never
  invents slots or stock), `prepare_transaction` (prepares links only;
  the patient confirms and pays on Nabd Plus),
  `check_prescription_required`, `search_medicines`, `search_doctors`,
  `search_facilities`, plus the public `consultation_slots` (real slots
  only). All read through the governed public-eligibility filter;
  unapproved or deleted records never surface.
- Signed-in tools exist because the owner approved agent commerce (AC-3):
  they act only on the patient's own data under OAuth scopes
  (`agent:read`, `agent:order`, `agent:book`), write tools require
  idempotency keys and the patient's refund-policy consent, and an agent
  can never select an offer, complete a payment, or bypass a
  prescription. The spec's read-only tool list maps to the anonymous
  surface; the write surface is the patient's own consented actions, not
  a public data API.
- The spec's security requirements, one by one: read-only by default
  (above); authentication where appropriate (OAuth 2.1, PKCE S256,
  per-tool scopes, 15-minute access tokens bound to the MCP resource);
  rate limiting (above); input validation (the global ValidationPipe —
  whitelist, no unlisted properties — plus per-tool input schemas);
  audit logs (every call is logged with tool name and outcome:
  `mcp_audit_log` for anonymous calls, `actor_type: 'agent'` entries for
  signed-in calls; raw arguments are never logged); no arbitrary database
  access (a fixed tool switch over named collections and the existing
  domain services — no caller-supplied queries); no admin functions (no
  admin tool exists); no private provider credentials (internal-field
  stripping on every response).
- The ACP/UCP discovery files and the `/public/ai-catalog/*` feeds are
  the same landscape: agent-readable catalogues whose checkout sessions
  end on Nabd Plus pages, with prescription items refused.

## 10. Content authority, clusters and external presence

Topic clusters are the public families themselves (the registry in §1 is the
map): each specialty/service hub carries its doctor grids and catalogue
pages, condition pages link their related doctors from the entity graph,
and articles and feature pages complete the cluster. Coverage gaps are
editorial, listed in `docs/seo/CONTENT_GAPS.md` — counted and assigned,
never filled with invented or machine-translated medical content, and no
article is generated without original value.

Original content is what only the governed catalogue can say: the live
catalogue itself, medicine comparisons (`/medicines/compare`), therapeutic
alternatives, the medicine publication report and the methodology pages.
No predictions and no unsupported medical claims — the registry denylist
applies to every phrase the platform publishes.

Citable data surfaces (for directories, researchers and data citations):
the merchant feed per locale, the AI-catalog feeds, the public API and MCP
(§9), the Dataset markup on the home page, and the CSV extract of the
public product catalogue at `/feeds/catalogue/{locale}.csv` — the same
governed items as the merchant feed in download form; fields the catalogue
does not hold stay empty. An embeddable widget is a brand-bearing surface:
it is built only on an owner decision about what it shows. Outreach itself
is the owner's programme; paid link schemes, link farms and mass guest
posting are prohibited, always.

Brand identity: one name (Nabd Plus / نبض بلس), one domain (nabd.plus),
one logo. The Organization nodes (the home page's MedicalOrganization and
the backend site node) carry the brand name, the web origin and the served
icon as logo. `sameAs` lists only profiles that exist: no social profile
is claimed until the owner creates it, and no Wikidata item is created or
claimed unless its notability and sourcing requirements are genuinely met.

Competitor research: competitor topics are an evidence class in the
keyword registry; competitor brand names are denylisted in registry phrases
and are never placed in hidden metadata or irrelevant keyword lists.
Comparison or alternative pages are created only when they provide a
factual, fair and current comparison — no competitor logos or colours.

## 15. Priority, rollout and new-market expansion (seo.md Phase 15)

Phase 15 publishes nothing new by itself: it fixes the order in which the
programme's work rolls out, records where every priority actually stands, and
defines the gate a new market must pass before it is SEO-live. The rule from
the spec — *do not attempt to publish every possible page immediately* — is
the programme's standing rule: a surface ships only when its phase's gate is
green, and a market is SEO-live only when every FP-6 item below is green.

### 15.1 The rollout ledger (priorities P1–P6, state verified 2026-12-09)

| Priority | Delivered by | State |
|---|---|---|
| P1 Critical foundation — audit, route verification, rendering/indexing/canonical/hreflang/robots/sitemap fixes, data freshness + source transparency, Core Web Vitals, monitoring | Phases 0, 1, 4, 5, 6, 7, 13 | Complete as builds across the closed phases — the foundation itself is merged (audit, discoverability contract, registry); the later fix slices (accidental-noindex, structured-data honesty, sitemap lastmod, monitoring) sit in open PRs at the time of writing. Field CWV and console baselines are the owner's legs (Phase 0 checklist §§1–5) |
| P2 High-value coverage — valuable entities identified, real keywords, priority markets/languages, category + core entity + localized pages, interactive tools, internal links | Phases 2, 3, 10 | Complete: the keyword registry is derived from the catalogue entities themselves (merged); category/entity/localized pages are the registry families; the spec's calculators/converters are re-based (§A) onto the booking, catalogue-search and pharmacy-comparison surfaces that exist as product |
| P3 Keyword intelligence expansion — all real entities × markets, evidence-led, not uniform depth | Phase 2 + the Phase 13 measurement loop | The derivation covers every governance-cleared catalogue entity automatically; expansion beyond the seed families is evidence-led by rule [FIX-8]: top families in full × SA first, the long tail from Search Console evidence after launch — never by generating every combination |
| P4 AI search readiness — crawler accessibility, initial HTML, source attribution, structured data, answer clarity, citation monitoring, public API + MCP evaluation | Phases 6, 8, 9, 13 | Complete as builds: crawler policy (merged), SSR direct answers (merged), attribution surfaces (merged); the bot-fetch audit tool and the structured-data honesty fixes are in open PRs and the 120-question citation dataset is staged, at the time of writing. Live runs are owner/ops-side (Phases 8/13 checklists) |
| P5 Authority & distribution — original research, external references, brand presence, social content, genuine comparisons, repeat-user value | Phases 10, 11 | Repo-side complete: citable surfaces (feeds, CSV extract, public API/MCP, Dataset markup), the governed catalogue + publication report as the original-research asset, the medicine comparison surface, the distribution strategy (§11). Execution — outreach, social accounts/posting, profiles — is the owner's programme (Phases 10/11 checklists) |
| P6 Continuous optimization — measured performance decides what expands, what localizes, what improves, what is blocking discovery, which sources need reliability work | Phase 13 machinery + §15.5 | The decision inputs are built (first-party RUM, citation prompt set, count-pull, catalogue-staleness alert, the Phase 14 release gate). Operating the loop is the standing owner/reviewer programme; no metric is claimed in this repo |

### 15.2 The 90-day shape [FIX-5] — milestones with verified states

Dates are planning shape, not promises; the expectation timings of §D govern
(AI visibility in weeks, classic search in 2–4 months, authority in 12–24).

| Window | Milestone | State (2026-12-09) |
|---|---|---|
| Days 0–30 | Foundation + registry seed + provider ASO | **Done** — Phases 0–2 closed and merged; provider store-listing source of truth merged |
| Days 30–60 | Insurers decision executed | **Open — owner/reviewer decision** (§H-1, recommendation recorded: public entity surface, account flows stay private). Until it is taken, insurers stay non-indexable and no insurer page is claimed anywhere |
| Days 30–60 | Doctor grading | **Built and merged, ships disabled** — activation is a separate reviewed step after the §H-4 threshold sign-off and the production completeness distribution (Phase 0 checklist §4) |
| Days 30–60 | FAQ completion | **Built** — FAQ coverage on the eight entity families (PR open at the time of writing) |
| Days 60–90 | Verification loop | **Built** — the bot-fetch audit; its live run is owner/ops-side (Phase 8 checklist §1) |
| Days 60–90 | Prompt-set first run | **Dataset built** (120 questions, §13); the first run is the owner's (Phase 13 checklist §3) |
| Days 60–90 | EG checklist dry-run | **Done** — §15.4 below |

### 15.3 The FP-6 new-market discoverability checklist

Generated from the Phase 0 rules (foundation plan, Phase 6). A country is
SEO-live only when **every** item is green; until then the market carries no
public surface and nothing about it is claimed.

1. **Market config** — the market exists in code (currency, timezone, units)
   via the market machinery, not as a data-only pack.
2. **Locale set** — the market's locales are declared in the registry's
   market-locale map; a new market launches ar/en only unless full
   translations genuinely exist (never claim a locale the content does not
   carry).
3. **Currency in Offer schema** — offers on the market's pages carry its own
   currency from the market config.
4. **Official-price field for the local regulator** — the market's medicines
   carry the local regulator's official price field (SFDA for SA, EDA for EG),
   scoped per §6, from an official source [FIX-11].
5. **Insurer set** — the market's insurers are staged from the official
   register with licence values present; no licence claim publishes while a
   licence field is empty.
6. **Locations tree** — governorates/cities/districts/areas staged and
   QA-checked, measured counts recorded (never the pack header's claim).
7. **Store-listing locales** — both apps carry the market's listing locales
   as drafts until launch, within the store limits (§12).
8. **Deep-link hosts** — the origin decision for the market is taken and the
   app-link/AASA surfaces serve it (fail-closed until then).
9. **Sitemap/llms registration** — the market's families appear in the
   sitemap index and the llms files only when the market is live; hreflang
   declares exactly the market's locales (+ x-default).
10. **Keyword registry per language** — the derivation generator has been run
    over the market's catalogues and the guard's coverage test passes for
    them (an underived cleared entity fails the build).

### 15.4 EG dry-run against the FP-6 checklist (2026-12-09)

EG is the first candidate market (data pack staged; not a market in code).
The dry-run evaluates the staged pack and the repo — it activates nothing.

| # | Item | Dry-run result |
|---|---|---|
| 1 | Market config | **Not green** — EG exists only as the staged data pack + market seed files; no live market config. Blocked on market-chain activation |
| 2 | Locale set | **Green (definition)** — EG is declared ar/en in the registry's market-locale map; the derivation emitted ar/en only |
| 3 | Currency in Offer schema | **Not green** — no EG surface exists to carry an EGP offer; follows item 1 |
| 4 | Official-price field (EDA) | **Not green** — the EG medicines spine is not imported; blocked on the EG-MED-DECIDE decision |
| 5 | Insurer set | **Not green** — 29 rows staged from the official file, 16 health-insurance-licensed, **zero rows carry a licence number value**; blocked on the FRA register pull (owner-side ops) |
| 6 | Locations tree | **Green (data)** — the tree is staged (27 governorates; 243 city codes measured in the pack file — the header's 258 is a claim, the measured 243 is what is recorded) |
| 7 | Store-listing locales | **Green (draft)** — EG ar/en drafts exist for both apps, labelled draft, no non-ar/en EG files |
| 8 | Deep-link hosts | **Not green** — the origin decision (§H-2, recommendation recorded: same host + market-scoped paths) is not yet taken |
| 9 | Sitemap/llms registration | **Not green** — correctly absent: no EG URL is listed anywhere while EG is not a market |
| 10 | Keyword registry per language | **Green (mechanism proven)** — the derivation ran over the staged EG pack with zero hand edits: 572 records (insurers 32 + locations 540), ar/en only; the records ship when the market activates |

Verdict: EG is **not SEO-live** — 4 of 10 items green, each with its qualifier above (a definition, staged data, drafts, a proven mechanism — none of them a live surface), and 6 blocked on named
gates (market-chain activation, EG-MED-DECIDE, the FRA licence pull, the
origin decision). BH stays an internal test market; a BH launch would have
to pass this same checklist end to end (§H-6).

### 15.5 Continuous optimization — the decision loop (P6)

Measured performance decides, through the Phase 13 machinery:

| Question (seo.md P6) | Signal | Source |
|---|---|---|
| Which entities deserve more pages | Coverage vs demand | Count-pull counts × console impressions (owner pull) |
| Which languages need expansion | Per-locale impressions + RUM | Console slicing on registry dimensions (§13.2) + first-party RUM |
| Which markets deserve localization | The FP-6 checklist state | §15.3/§15.4 — a market advances only through the checklist |
| Which content needs improvement | Citation + answer quality | The 120-question prompt set, run monthly (§13.3) |
| Which technical issues limit discovery | Crawl/index state | Bot-fetch audit runs + console crawl data (owner) |
| Which sources need better reliability | Freshness | The catalogue-staleness alert (§13) + the publication report |

No decision in this loop is taken on an invented number: a signal that
cannot be measured yet (AI referrals under G-8, field CWV before the owner's
CrUX access) is recorded as not measurable, never estimated.
