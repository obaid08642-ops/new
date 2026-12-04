# ADR (DRAFT): multi-country data plane — directory, cells, residency inventory

Status: DRAFT for lead/owner decision. Blueprint step 10 (`docs/platform/MULTI-COUNTRY-BLUEPRINT.md`
sections 3 and 11). This draft records the design only: **no data moves, no new collections are
created by this document**, and the SA in-Kingdom move stays governed by
`docs/platform/R19-data-residency.md` and the owner's decision. Nothing here launches a market.

## Context

Steps 1-9 make code and clients market-aware inside one deployment. Step 10 is the data plane:
when a second market's data may not live in the first market's jurisdiction (health-data law per
market — blueprint section 12, open question 1), the platform must be able to place a market's
data in its own cell without another rewrite.

## Decision (proposed)

1. **Global control plane** (no health data): `markets`, `operators`, `market_configs`, and a new
   `directory` collection. It may live outside any single cell.
2. **Directory**: one row per account identity, keyed by `phone_hash` (SHA-256 of the canonical
   E.164 number as produced by the market phone plugin — never the number itself), holding
   `{ home_market, cell_id, account_id, updated_at }`. It answers exactly one question — "which
   cell owns this account?" — and holds no profile, clinical or payment data. Lookups happen at
   sign-in and at cross-market deep links; booking is only ever in the account's home market
   (blueprint section 12, assumption 5).
3. **Cell**: a self-contained deployment unit per residency jurisdiction — Mongo, Redis, queues,
   object buckets, LiveKit/TURN, logs — built from one template (the current deployment's compose
   + env shape, parameterised by `cell_id` and its market list). Every event, queue message, key
   and file already carries `market_id` (steps 3-9); cell routing adds `cell_id` at the directory
   lookup, not inside domain code.
4. **Cell 1 = SA = today's deployment.** Creating the directory and the template changes nothing
   for SA: every existing account's directory row says `{ home_market: 'SA', cell_id: 'cell-1' }`,
   written by a backfill ops run (owner-approved, dry-run first, same discipline as D-2/D-3).
5. **Residency inventory**: a per-cell spec (`residency-inventory.spec.ts`) enumerates every
   collection/bucket/queue and asserts each is either cell-scoped (carries `market_id`, lives in
   exactly one cell) or named in the control-plane list above. A new collection that is neither
   fails CI. The inventory is generated from the schema registry, never hand-maintained.

## Consequences

- Adding a market inside an existing cell stays configuration + data (steps 1-9). Placing a
  market in a new jurisdiction becomes: stand up a cell from the template, point its directory
  rows at it. Domain code does not change either way.
- The directory is on the sign-in path: it needs the same availability discipline as auth
  (cached reads, fail-closed for booking, never for emergency reads of one's own records —
  blueprint assumption 5).
- `phone_hash` collisions across markets are expected (same person, two markets): the key is
  `(phone_hash, home_market)` for account resolution; the bare hash only routes.

## Open questions (owner/lead — also in docs/handoff/OWNER_QUESTIONS.md)

- Health-data law per market (EG PDPC transfer licence [unverified]; SA SDAIA draft [pending])
  decides one cell vs two for the Egypt pilot — counsel, not engineering.
- Whether the directory lives in the control plane only, or is replicated read-only into cells.
- R19: the SA in-Kingdom move itself — timing and host are the owner's; this ADR only makes it a
  cell operation instead of a migration project.

## Implementation order when approved

1. `directory` schema + write hooks on account creation/phone change (one PR, tests).
2. Directory backfill ops run for SA (owner-approved, dry-run first).
3. Cell template extracted from the current deployment files (one PR; no behaviour change).
4. `residency-inventory.spec.ts` generated inventory + CI wiring (one PR).
