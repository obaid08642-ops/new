# Store listing copy — the version-controlled ASO source of truth

Until this folder landed, no store-listing copy existed anywhere in the repo
(audit I-DISCOVERABILITY §8): titles, subtitles and keyword fields lived only
in App Store Connect / Play Console, unverifiable and unreviewable. This folder
is now the source of truth. **Change copy here first**, in a PR, then paste the
changed fields into the consoles — never the other way round.

## Layout

- `sa/<locale>.json` — Saudi market listings for the app's six shipped locales
  (`ar`, `en`, `ur`, `hi`, `bn`, `fil`; `LangCode` in `src/context/AppContext.tsx`
  — the Filipino strings live in `src/i18n/locales/tl.json`).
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

## Where the copy came from — and its certification status

Every file is built from the app's own shipped strings, named in each file's
`sourceStrings` field: `common.appName`, `common.tagline` and `set.about.body`
from `src/i18n/locales/<locale>.json`, plus feature words from
`src/i18n/index.ts`. The copy describes only what the app does today —
doctor consultations and booking, pharmacy ordering with prices shown first,
lab tests, radiology, home nursing / home care, health records, prescriptions
and medication reminders. No claim was invented for the listing.

- `ar` / `en` (SA): authored source copy.
- `ur` / `hi` / `bn` / `fil` (SA) and both `eg` files: **DRAFT — pending
  native-speaker certification.** The programme's standing rule is that native
  certification is a human step; a certified speaker must review each DRAFT
  file and flip its `status` field before the copy is pasted into a console.
