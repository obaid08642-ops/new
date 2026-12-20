# Phase 4 — open owner decisions, state proof (2026-12-12)

Items 44–49 of `LAUNCH-INVENTORY-1212-AR.md`. Every item is an owner
decision with its recommendation already written; there is no buildable
product code in this phase, and building ahead of a decision would break
the phase gate. The buildable half — done here — is a mechanical proof
that the repository still matches the state each decision assumes:
`python3 tools/ops/phase4_decisions.py` (read-only, secret-free).

| Item | Decision owed (owner) | Repo state proven |
|---|---|---|
| 44 §H-1 | Public insurer pages | `insurers` absent from the public indexable allow-list; display-only stands until FRA licence numbers (item 35) |
| 45 §H-2/H-4 | EG origin; doctor-ratings activation; description-word source | EG seed still `draft`; ratings behind `reviews_enabled` kill switch |
| 46 | Guest-conversion verification channel (SMS/WhatsApp/email proof/drop) | `convert-guest` endpoint present; recorded no-SMS decision intact |
| 47 | AI-agent token payment link approval (bookings first) | `ai-commerce/checkout-session` answers honest 410, stores nothing, no fake link |
| 48 | Any wider in-app renaming | Provider app name is `Nabd Doctor` (icons = item 18 owner upload) |
| 49 | Pregnancy style pick; SA→EG default-flip timing; mobile tester tool (no paid subscription) | Sample brief prepared, generation + style pick still owed (item 20); flip not pre-empted (EG draft); state re-verified vs main 57c42a9ed7 on 2026-12-13 |

A green run makes none of these decisions. Each stays named owner work;
the moment one is decided, its build slice enters the push queue in
phase order. Merged ≠ live; gated ≠ decided.
