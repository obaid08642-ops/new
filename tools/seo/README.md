# SEO count pull (Phase 0 baseline mechanism)

`count-pull.mjs` produces the production entity-count report the SEO
programme's coverage percentages are measured against. It is the executable
half of the Phase 0 count-pull design: the audit specified *what* must be
measured (per-family public counts, sitemap-identical filters, read-only);
this tool is *how*.

## What it measures

The backend's public sitemap endpoints — the exact endpoints the patient-web
sitemap index consumes (`backend/src/modules/seo-search/seo-search.module.ts`):

| Family | Endpoint |
|---|---|
| Products / medicines | `GET /public/sitemaps/products-count` |
| Doctors | `GET /public/sitemaps/doctors/:locale` |
| Facilities | `GET /public/sitemaps/facilities/:locale` |
| Conditions | `GET /public/sitemaps/conditions/:locale` |
| Doctor grids (specialty × city) | `GET /public/sitemaps/doctor-cities/:locale` |
| Pharmacies | `GET /public/sitemaps/pharmacies/:locale` |
| Articles | `GET /public/sitemaps/articles/:locale` |
| Locations | `GET /public/sitemaps/locations/:locale` |

Because these endpoints apply the sitemap's own governance filters
(`public_eligibility` + review gates), the counts are the numbers search
engines see — not raw database sizes. Handlers return locale-independent
slug sets; the report cross-checks all six locales agree and also emits the
rendered-URL estimate (slug total × 6 locales).

Labs, nursing, radiology, services, categories and static sitemaps are
computed web-side from the seed catalogues; they are named in the report's
`catalogue_computed_families` with their seed counts instead of being
silently skipped.

## Running it (owner / reviewer)

```sh
NABD_API_BASE_URL=https://<api-host> node tools/seo/count-pull.mjs --out count-report.json
```

- Read-only: GET requests only, no credentials.
- Exit code `0` = every family answered; `2` = at least one family errored
  (the failing family appears in `errors[]`, never as a zero count).
- Run it against production on the programme's reporting rhythm and file the
  JSON next to the SEO tracker; coverage % = sitemap-visible counts from
  this report, never hand-entered numbers.

## Contract test

```sh
node --test tools/seo/count-pull.test.mjs
```

Asserts (1) every endpoint above is still a declared route in
`seo-search.module.ts`, (2) aggregation math against fixture payloads shaped
like the real handlers, (3) a failing family surfaces as an error, not a 0.

# Bot-fetch audit (Phase 8.7 fetched-evidence loop)

`bot-fetch-audit.mjs` is the executable control behind
`docs/seo-foundation.md` §5: robots.txt is a policy, not proof. The tool
samples real URLs from the live sitemap index (nothing is invented — every
fetched page came out of a child sitemap) and fetches each sampled page as
every named AI/search crawler (GPTBot, OAI-SearchBot, ChatGPT-User,
ClaudeBot, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User,
Google-Extended, Googlebot, Bingbot). A check passes only on HTTP 200 with
an HTML body and no `x-robots-tag: noindex`.

## Running it (owner / ops)

```sh
node tools/seo/bot-fetch-audit.mjs --base https://nabd.plus --per-family 3 --out bot-fetch-report.json
```

- Read-only: GET requests only, no credentials. No default host is baked
  in: the operator states which environment is being measured.
- Exit code `0` = every sampled bot fetch passed; `2` = at least one
  failure or error (failures and errors are listed, never hidden).
- Run it from an environment that can actually reach production; a
  sandbox that cannot is not evidence about production either way.

## Contract test

```sh
node --test tools/seo/bot-fetch-audit.test.mjs
```

Asserts sitemap-driven sampling, per-bot block detection (403 for one bot
fails that bot only), noindex-header detection, and that a failing sitemap
is an error entry — never a pass.

## AI prompt set (Phase 13.3)

`ai-prompt-set.mjs` generates the fixed AI-visibility prompt-testing dataset
(`ai-prompt-set.json`, committed): natural questions derived from the
catalogue entities themselves — the same sources, governance eligibility and
denylist as `derive-keywords.mjs` — in Arabic and English, plus a fixed
platform set. The dataset carries its run protocol (monthly cadence, the six
engines, the eight scoring metrics). Regenerate after any catalogue change:

```sh
node tools/seo/ai-prompt-set.mjs
node --test tools/seo/ai-prompt-set.test.mjs
```

The contract test asserts determinism (regeneration reproduces the committed
file byte for byte), the 50–200 question band, that every entity asked about
also exists in the Phase 2 derived registry, and that no prompt carries a
denylisted claim or a competitor name. Running the set on the engines and
scoring the answers is the owner/agent programme leg (see
`docs/seo-foundation.md` §13).
