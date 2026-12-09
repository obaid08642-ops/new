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
