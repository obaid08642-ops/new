# A10 — AI-agent booking + payment link (approved 2026-12-13)

Owner+lawyer decision A10: bookings through MCP/API for registered AI
agents, ending in a payment step the human patient completes themselves.
No autonomous agent payment, no money held by the platform.

## Built in this change (consent / audit / approval-request layer)

- Every agent write tool that creates something (`hold_consultation`,
  `hold_lab`, `hold_radiology`, `hold_nursing`, `create_pharmacy_request`)
  now requires `patient_explicit_approval: true` — the assistant asks the
  patient about THIS booking/order first. Missing or `false` is refused
  with `PATIENT_APPROVAL_REQUIRED` before anything is created.
- Each approved creation writes an `agent_approval_requests` record
  (request id, tool, patient, client, timestamp, booking/order id) next to
  the existing `mcp_audit_log` entry (`actor_type: 'agent'`).
- Holds remain unpaid card holds; the returned `payment_url` /
  `checkout_url` is the patient's own Nabd Plus page, where the patient
  confirms and pays. The agent never pays, never selects an offer, never
  bypasses a prescription (unchanged rules).

## NOT built — money freeze / reviewer gate

A tokenised payment link (a signed, expiring URL an agent can hand to the
patient that opens a pre-filled payment for a specific hold) touches the
frozen money surface: payment initiation, amount binding, expiry/replay,
refund and settlement semantics. Per the standing money freeze it is NOT
implemented here.

Gate to build it, in order:

1. Money reviewer sign-off on the link design: single-use token bound to
   (booking id, patient id, amount, currency, expiry ≤ hold expiry),
   server-side amount recomputation at redemption (never trust the link),
   replay/idempotency behaviour, and what happens on hold expiry.
2. Lawyer confirmation of patient-consent wording and platform liability
   for agent-created bookings (decision A10/B15).
3. Only then: mint/redeem endpoints + tests, as its own money PR.

Until that gate opens, the patient-page `payment_url` above is the
approved handoff.
