# Store listing copy — the version-controlled ASO source of truth

Until this folder landed, no store-listing copy existed anywhere in the repo
(audit I-DISCOVERABILITY §8): titles, subtitles and keyword fields lived only
in App Store Connect / Play Console, unverifiable and unreviewable. This folder
is now the source of truth. **Change copy here first**, in a PR, then paste the
changed fields into the consoles — never the other way round.

## Layout

- `sa/<locale>.json` — Saudi market listings for the app's six shipped locales
  (`ar`, `en`, `ur`, `hi`, `bn`, `fil`; `LangCode` in `src/context/AppContext.tsx`
  — the Filipino strings live in `src/i18n/locales/fil.json`).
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

## Limits — verified against current store documentation (2026-12-09)

The limits in the table above were re-checked on 2026-12-09 against the
current App Store Connect Help and Play Console Help pages (SEO programme
Phase 12; full record in `docs/seo-foundation.md` §12): app name/title 30,
subtitle 30, Play short description 80, iOS keywords 100, descriptions 4,000 —
all still current, nothing tightened or loosened since this folder landed.

One measurement nuance: Apple's own pages word the keyword limit two ways —
100 **characters** (search guidance) and up to 100 **bytes** (the App Store
Connect platform-version reference). Every file here is within 100
*characters*; on the byte reading, the non-Latin fields measure over
(ar 163, ur 113, hi 192, bn 201 UTF-8 bytes). App Store Connect validates the
field on entry, so if the console enforces bytes for a locale, trim that
locale's field to ≤100 bytes at paste time and record the trim here — do not
silently change the authored copy in this folder on the contested reading.

## Keyword provenance (the Phase 2 registry)

The keyword fields are **authored copy, not registry output** — deliberately.
The keyword registry (`patient-web/lib/seo/keywords/`) proves *satisfiability*
(each phrase names the web page element that answers it); its records are
`machine-candidate` evidence, which the registry's own model says proves
satisfiability, **not demand** — and store keyword selection is a demand
discipline. Its phrases are also slotted web queries (`{specialty} doctor in
{city}`), not store tokens. Generating a 100-character store field from it
would need demand evidence the registry does not carry.

What binds the two instead: every keyword token in these files traces to a
registry family (`doctors`, `pharmacies`, `lab_tests`, `radiology`,
`home_nursing`, `products_medicines`) or a feature the app itself evidences
(consultation, appointment booking, health records) — verified token by token
in Phase 12 and asserted for the authored locales by
`patient-app/store-listing.test.js`. When validated demand evidence
(console-query / observed-query records) lands in the registry, the keyword
fields are re-derived from the validated records in a follow-up change and
this section is rewritten.

## Screenshots and preview video

No screenshot or preview assets live in this repo; they are produced from the
running app and uploaded in the consoles (owner-side). Current store specs,
checked 2026-12-09: App Store — up to 10 screenshots and up to 3 app previews
of up to 30 seconds per localization/device family; Google Play — phone
screenshots (min 2), a 1024×500 feature graphic, and an optional promo video
(a YouTube URL). Captions and preview content must show the app as it is —
the same claims rule as the copy above.
