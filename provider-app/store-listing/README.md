# Store listing copy — the version-controlled ASO source of truth (provider app)

Mirrors `patient-app/store-listing/` (same layout, same field limits, same
change-here-first rule). Until this folder landed, the provider app had no
store-listing copy anywhere in the repo: titles, subtitles and keyword fields
lived only in App Store Connect / Play Console, unverifiable and unreviewable.
This folder is now the source of truth. **Change copy here first**, in a PR,
then paste the changed fields into the consoles — never the other way round.

## Layout

- `sa/<locale>.json` — Saudi market listings in the same six locales the
  patient listing ships (`ar`, `en`, `ur`, `hi`, `bn`, `fil`). The provider
  app itself ships `ar` + `en` strings only (`src/i18n/locales/`), so the
  `ur` / `hi` / `bn` / `fil` files are listing-only drafts translated from the
  authored `en` copy — see their `status` and `sourceStrings` fields.
- `eg/<locale>.json` — Egypt launch variants, `ar` + `en` only (the EG locale
  shape: no ur/hi/bn/fil versions exist for EG). Status: DRAFT pending the EG
  launch; the copy makes no market-specific claim.

## Fields (per file)

| Field | Used as | Limit |
|---|---|---|
| `title` | Play app title / App Store app name | 30 characters |
| `subtitle` | App Store subtitle; Play listings may reuse it as the tagline line | 30 characters |
| `shortDescription` | Play short description | 80 characters |
| `keywords` | App Store keyword field (comma-separated, no spaces) | 100 characters |
| `fullDescription` | Play full description / App Store description basis | 4,000 characters |

`app.json`'s `expo.description` carries the canonical English
`shortDescription` (SA `en`) so the Expo config and the listing agree.
`provider-app/store-listing.test.js` enforces that agreement, the field
limits, the file inventory and the status discipline in CI — the patient
app's mirror rule, extended to the provider app as an automated check.

## Where the copy came from — and its certification status

Every authored file is built from the app's own shipped strings, named in
each file's `sourceStrings` field: `common.appName` and `common.appSub` from
`src/i18n/locales/<locale>.json`, plus feature words from the app's own
dashboards and registration flows. The copy describes only what the app does
today — receiving and managing patient orders and appointments, voice and
video calls with patients, services with the provider's own prices and
bookable time slots, wallet / balance / earnings, and registration with
professional licences and documents. No claim was invented for the listing.

- `ar` / `en` (SA): authored source copy.
- `ur` / `hi` / `bn` / `fil` (SA) and both `eg` files: **DRAFT — pending
  native-speaker certification** (SA drafts) / **pending the EG launch**
  (EG files). The programme's standing rule is that native certification is
  a human step; a certified speaker must review each DRAFT file and flip its
  `status` field before the copy is pasted into a console.

## Keyword fields

The keyword fields in this first version are authored copy, labelled as
such. When the keyword registry (patient-web `lib/seo/keywords`) lands, the
keyword fields for both apps are regenerated from the registry per
market × locale within the store character limits, in a follow-up PR.
