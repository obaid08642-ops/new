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
