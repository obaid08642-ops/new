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

## 11. Social discovery & distribution

The distribution strategy (programme Phase 11). Accounts and posting are
the owner's (execution spec §C); this section is the rulebook the programme
ships so the owner's channels amplify the public surface without breaking
its truthfulness rules.

- **No profile is claimed before it exists.** No official social profile
  exists on any platform today, so none is named anywhere — not in
  `sameAs`, not on a page. When the owner creates real profiles, their URLs
  are added to the Organization `sameAs` by a follow-up change (the
  Phase 10 rule: machinery exists, values are added only when real).
- **Channel map.** YouTube (service/condition explainers, Shorts), TikTok
  and Instagram (short educational video, visual catalogue highlights),
  X (announcements and data posts), Facebook (community reach), LinkedIn
  (insurer/employer and provider-facing content), Reddit and health
  communities (participation, never drive-by promotion), and regional
  channels the owner chooses (Snapchat is already a login provider on the
  platform and is the Gulf-relevant candidate).
- **Formats, each tied to its source surface.** Daily catalogue and
  availability highlights (governed public catalogue only); medicine
  price-comparison charts (the public compare surface and the merchant
  feed — a chart may plot only values a public page shows); city-to-city
  comparisons inside the live market only (no Egypt comparisons before
  the EG launch, and ar/en only when it comes); short educational videos
  and explainers sourced from the conditions and articles families;
  data visualisations derived from the published lab/radiology/nursing
  catalogues and the insurers register; a weekly digest of catalogue
  changes as published by the governed feeds. No invented statistics,
  deltas or rankings — a number that is not on a public page is not
  posted.
- **Every post links its source page** (the canonical URL it was derived
  from). Links carry the UTM convention the backend already honours
  (`backend/src/common/attribution.ts`): `utm_source=<platform>`,
  `utm_medium=social`, `utm_campaign=<series>`, `utm_content=<post slug>`.
  The server keeps only those five known keys, so no other keys are used.
- **No spam, no automation.** No community spam, no automated or
  repetitive low-value posting, no bought engagement or reviews (the
  spec's prohibition). No posting automation exists in the codebase and
  none is built by this programme. Social copy obeys the same
  truthfulness bar as the pages: the medical-claims denylist classes
  apply, and a claim a page cannot answer truthfully is not posted.
- **Sharing needs no new code.** Every public page already emits
  OpenGraph/Twitter cards (`patient-web/lib/seo.ts`, 1200×630 image), and
  the web and app share actions distribute the canonical page URL.
- **Measurement.** Referral-to-booking attribution exists server-side
  (the UTM fields above are stored on orders/bookings). Referral
  *traffic*, engaged visits and returning users need the owner's
  analytics and channel accounts — no web analytics tag exists in the
  codebase today (gap G-8) — so until the owner runs them, no referral
  numbers are claimed.

## 12. App Store Optimization (ASO)

Both apps keep their store copy in the repo as the source of truth —
`patient-app/store-listing/` and `provider-app/store-listing/` (SA ×6 locales
+ EG ar/en drafts) — each guarded by a `store-listing.test.js` at the app root
(inventory, self-naming, field limits, keyword format, status discipline,
EG discipline, `app.json` ⇄ listing agreement). Console copy is pasted FROM
these files, never the other way round; no listing is "submitted" until the
owner submits it in App Store Connect / Play Console.

Field limits were re-verified against the current store documentation on
2026-12-09 (App Store Connect Help; Play Console Help): title/name 30,
subtitle 30, short description 80, iOS keywords 100, descriptions 4,000 —
unchanged from the values the listings were authored to. Apple's keyword
limit is worded as 100 characters in its search guidance and up to 100 bytes
in the App Store Connect version reference; the listings are authored and
guarded on the character measure, and the byte measure of every non-Latin
field is recorded in the Phase 12 execution record for the owner's
console-side check.

Store keyword fields are authored copy with recorded provenance, NOT
registry output: the keyword registry proves satisfiability, not demand
(§2/Phase 2 model), so its machine-candidate phrases cannot honestly
generate a demand-driven store field. Every keyword token traces to a
registry family or an app-evidenced feature; the patient guard asserts the
authored locales' tokens stay inside that evidenced vocabulary. When
validated demand evidence (console-query / observed-query) lands in the
registry, the fields are re-derived from the validated records.

Deep-link parity: the patient app's Android intent filters and the iOS AASA
patterns derive from the same public-path set (`patient-web/lib/app-links.ts`,
guarded by the discoverability contract); the provider app's Android intent
filters declare its AASA prefixes (`/provider/*` × locales × hosts). The
provider app's iOS `associatedDomains` ships only when the owner confirms the
Apple Team ID the provider app is signed under — the AASA route already
serves both apps' entries from that one ID and fails closed (503) without
it; no placeholder is ever shipped. The same fail-closed rule covers the
Android signing fingerprint behind `assetlinks.json`.

Claims discipline: listing copy is built only from the apps' own shipped
strings and verified features; ratings/reviews are never bought or
incentivised; screenshots and previews show the app as it is.
