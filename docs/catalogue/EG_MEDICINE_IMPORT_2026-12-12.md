# Egypt medicine importer — pre-licence readiness (Phase 1 item 17)

Status: importer, Egyptian taxonomy and OBF join measurement are built and
gated on **synthetic rows only**. The Egyptian catalogue itself is still
**zero rows loaded**: the source licence (launch inventory item 36 —
eg-drugs licence text uncaptured, EDA terms unstated, no legal image path)
has not landed, and this slice does not change that. Nothing here fetches,
writes to a database, or publishes a product.

## What exists

- `backend/src/modules/medicines/eg-import/eg-taxonomy.ts` — Egyptian source
  labels (Arabic, English, Open Beauty Facts tags) mapped explicitly onto
  the catalogue's existing stored Arabic main categories. Unmapped labels
  resolve to `null`; the importer quarantines them for human mapping and
  never guesses a therapeutic class from a product name.
- `backend/src/modules/medicines/eg-import/eg-medicine-import.ts` — plan-only
  importer core. Turns source rows into planned concepts +
  `catalogue_registrations` (market `EG`) with validation, deduplication and
  a quarantine report. Writes nothing; applying a plan stays with the
  guarded catalogue-apply path plus human medical review.
- `backend/src/modules/medicines/eg-import/eg-synthetic.ts` — deterministic
  clearly-fake rows (`SYNTH-` names, invented registration numbers) with a
  configurable defect rate, for scale measurement.
- `backend/src/modules/medicines/eg-import/obf-measure.ts` — Open Beauty
  Facts barcode-join **measurement only**: match rate and field presence,
  counts only, no OBF data copied into any document.
- `backend/src/scripts/eg-medicine-import-measure.ts` — local measurement
  CLI (no DB, no network):

  ```
  cd backend
  npx ts-node -T src/scripts/eg-medicine-import-measure.ts --rows=30000
  npx ts-node -T src/scripts/eg-medicine-import-measure.ts --rows=30000 --obf=<obf.jsonl>
  ```

## Safety shape (why not the generic bulk import)

- Identity is EDA registration number, else GTIN barcode, else
  name+strength+form — never name alone, so strengths of one brand stay
  distinct products. Same barcode under two registrations (or vice versa)
  quarantines as `identity_conflict`.
- The Egyptian official price lands on the EG registration as
  `reference_price` (EGP, with source + date), never on the concept's
  `price` field, which belongs to the Saudi catalogue. Absent price stays
  `null` — never 0, never copied from another market.
- Prescription classification is explicit-only. A row that does not state
  it quarantines as `rx_unknown`; it is never defaulted to
  "no prescription".
- Every planned concept is governance-closed (`medical_review_status:
  pending`, `public_eligibility: false`, `indexing_eligibility: false`,
  `verified: false`), so a plan applied verbatim cannot reach patients,
  guests or search engines before medical review.
- **Licence gate:** planning real (non-synthetic) rows throws unless a
  licence attestation (`sourceName` + `licenceRef`) is supplied. Synthetic
  plans are stamped `eg_import_synthetic_pending_review` in provenance.
- Re-planning is deterministic and idempotent: diffing a re-plan against
  the imported state yields zero inserts/updates, and governance or
  human-reviewed fields are never overwritten by a re-import.
- Images: the plan carries a source image URL for review only. There is
  still no legal image path; nothing publishes it.

## Measured on synthetic rows (2026-12-12, seed 17)

30,000 rows at a 5% injected defect rate → 28,519 planned, 1,481
quarantined (missing name 288, unmapped category 319, Rx unknown 293,
invalid barcode 289, duplicate identity 292); planning ~1.0s, re-plan +
diff ~2.1s, idempotent (0 inserts / 0 updates / 28,519 unchanged);
~625 bytes per planned concept, ~28.5 MB plan JSON at this scale.
Defect-free synthetic rows plan 100%. These numbers size the mechanical
load only — real-export defect rates are unknown until a licensed sample
exists.

OBF: the join measurement is proven on OBF-shaped synthetic records. The
**real** OBF match rate for Egyptian products is not measured and cannot
be until an operator supplies an OBF extract and real EG barcodes exist.
OBF's database is ODbL (share-alike + attribution); copying its contents
needs the owner decision EG-CAT-DECIDE-ODBL before any join writes data.

## When the licence lands (item 36)

1. Capture the licence text + EDA terms; record source name and licence
   reference for the attestation.
2. Map the real export's columns onto `EgSourceRow`; extend
   `eg-taxonomy.ts` aliases from the export's actual category labels
   (quarantine report lists every unmapped label — map, don't guess).
3. Run the measure CLI shape against a licensed sample; review quarantine
   rates before any write.
4. Apply through catalogue-apply with backup/plan-hash guards; concepts
   land pending-review and invisible until medical review approves them.
5. Decide OBF/ODbL and the image path separately — neither is implied by
   the medicine licence.
