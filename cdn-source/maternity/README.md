# Maternity week images — replacement set (owner order 2026-12-13)

Images only, zoom/fullscreen in the app and on the web. No 3D, no HTML turntable.

## The new set (what replaces the old shapes)

- One master per gestational week, weeks **3–40** (38 files), WebP as generated (1600×1600, 1920×1280 or
  1600×1067), subject centred with margin (the patient slot is a 96×96 centre-crop; the fullscreen viewer
  shows the whole frame with `contain`).
- File/object names are unchanged from the retired set so the new files overwrite the old shapes in place:
  `cdn-source/maternity/fetus/week_<N>.webp` in the repo and
  `https://cdn.nabd.plus/maternity/fetus/week_<N>.webp` on the CDN, for N = 3..40.
- The backend catalogue rows point at exactly those URLs
  (`backend/src/modules/maternity/pregnancy-weeks.seed.ts`); nothing in any client constructs a URL.

## Retired and deleted (85 of the old 123 files)

The old set was weeks 1–40 at three densities plus a generic image. The `@2x`/`@3x` variants and the generic
image have no consumer in any code path, and weeks 1–2 have no entry in the new catalogue, so they are deleted,
not replaced:

- `fetus_week.webp`, `fetus_week@2x.webp`, `fetus_week@3x.webp`
- `week_1.webp`, `week_1@2x.webp`, `week_1@3x.webp`, `week_2.webp`, `week_2@2x.webp`, `week_2@3x.webp`
- `week_<N>@2x.webp` and `week_<N>@3x.webp` for every N = 3..40 (76 files)

Weeks 41–42 never had files and still have none; those weeks answer the honest empty line.

## Publish order (binaries are an owner upload; the agent connector cannot push WebP or deletions)

1. Owner uploads the zip of the 38 new `week_<N>.webp` masters, replacing the files in
   `cdn-source/maternity/fetus/`, and deletes the 85 retired files above (GitHub web upload of the extracted
   folder, or one commit by the reviewer). The same 38 objects are uploaded to the CDN bucket behind
   `cdn.nabd.plus` at keys `maternity/fetus/week_<N>.webp`, overwriting the old objects; the retired keys are
   removed from the bucket too.
2. Verify each `https://cdn.nabd.plus/maternity/fetus/week_<N>.webp` answers 200 (the seed script does this).
3. Clinical review of the Arabic week texts (they are seeded as drafts until then).
4. Run the seed unpublished first, check the admin console, then publish:
   `cd backend && npx ts-node scripts/seed-pregnancy-weeks.ts` (drafts), then
   `npx ts-node scripts/seed-pregnancy-weeks.ts --publish` (publishes only weeks whose image answers 200).

Until step 4 the replacement is NOT live, whatever is merged: patients keep seeing whatever the existing
`pregnancy_weeks` rows hold.
