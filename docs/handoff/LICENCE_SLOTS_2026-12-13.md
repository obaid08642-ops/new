# Licence / registry slots — registry and validator (2026-12-13)

Direction: build everything now, papers later. Every licence, registry and
legal value is an **empty slot that fails closed** until the real paper
arrives. Nothing is invented. This file is the human summary; the machine
registry is `tools/ops/licence_slots.py` (19 slots; the two named gaps —
dedicated EG commercial-registry field and ETA slot — were created as
empty fail-closed env slots on 2026-12-14), which verifies each
slot's fail-closed evidence in the repo and classifies a real env file
without ever printing a value:

```
python3 tools/ops/licence_slots.py                 # report + evidence check
python3 tools/ops/licence_slots.py --env-file .env.production   # empty/placeholder/filled
python3 tools/ops/licence_slots.py --strict        # launch gate: exit 1 while blocking slots empty
python3 -m unittest discover -s tools/ops/tests
```

A placeholder (`pending`, `__NAME__`, `changeme`, …) counts as **empty**
everywhere. That rule is now enforced for legal slots too (see Defects).

## Slots (state on main, 2026-12-13)

| Slot | Drops in | State | Empty ⇒ | Paper unblocks |
|---|---|---|---|---|
| EG operator legal name | DB `markets.legal_name` (seed null) | empty | EG draft/unserved, `operator_legal_name_missing` blocker | EG pilot, contracts, legal pages |
| EG tax card | DB `markets.tax_registration` (seed null) | empty | draft/unserved, blocker | EG invoicing identity, gateway KYC |
| EG commercial registry | env `EG_COMMERCIAL_REGISTRY_NUMBER` (ships empty, mirrors `ZATCA_CR_NUMBER`) | empty | no registry number may be named; draft/unserved; placeholder stripped at boot | EG legal identity, gateway KYC, ETA seller identity |
| EG VAT treatment | config `tax.scheme='eg-vat-unconfirmed'` | empty | no eg-vat plugin, nothing computes EG tax, unserved | EG tax documents |
| EG ETA e-seal | env `ETA_CLIENT_ID`/`ETA_CLIENT_SECRET`/`ETA_ESEAL_CERTIFICATE_ID` (ship empty; cert/key material in secret store only) | empty | no EG e-invoice/e-receipt issued or sealed under a fake seller; placeholder stripped at boot | ETA issuance once registration + e-seal exist |
| EG market status | DB `markets.status` | `draft` | middleware refuses draft; never stamped | any Egypt traffic |
| EG Paymob-class gateway | env (no `PAYMOB_*` slot yet) + config `payments.gateways=[]` | empty | cash-on-service only, no EG adapter | EG card/wallet collection |
| SA operator legal/tax | DB `markets.*` (seed null) | empty | launch blockers, `operated_by` null | SA legal identity |
| ZATCA seller/VAT/CR/address | DB `finance_config{key:'invoice'}` else `ZATCA_*` env | empty | **receipt mode**: no VAT line, no QR, never a tax invoice | simplified tax invoices |
| Invoice support contact | DB else `INVOICE_SUPPORT_*` env | empty | absent from documents | support contact on documents |
| SA gateways (Moyasar/Tap/Stripe) | env keys | empty | 503 `payment_gateway_not_configured` | online collection |
| Insurer licence numbers (SA) | content `insurance-official.v1.json` → DB via catalogue-apply | **29/29 filled in content** | not-on-list ⇒ not presented as licensed | licensed display; **DB application not provable from repo — verify live** |
| Insurer network classes | content `classes[]` | **0/29 filled** | no class/network claim shown | class/network display |
| Provider licence review | DB profile licence fields + documents | per provider | approval 409 `licence_review_incomplete`; unlicensed never shown | provider approval/visibility |
| SCFHS auto-verification | env `SCFHS_VERIFY_URL/API_KEY` | empty | re-check does nothing; manual admin check is the gate | automatic re-verification |
| EG medicine catalogue licence | catalogue pipeline; no EG content file | zero loaded | EG unserved, nothing unlicensed shown | EG pharmacy catalogue |
| `APPLE_TEAM_ID` | patient-web env | empty | AASA 503 no-store (format-validated) | iOS universal links |
| `ANDROID_SHA256_FINGERPRINT` | patient-web env | empty | assetlinks 503 no-store (sample refused) | Android app links |
| `ADMIN_PASSKEY_EMAIL` | backend env | empty in example | production boot refuses without a real value | designated admin passkey |

Notes: `APNS_TEAM_ID` ships filled in the example (push, not a legal slot;
owner to confirm it is the real team). Egypt legal texts and operator naming
land with the papers — the slots above are where they go. Filling the EG
registry/ETA env slots alone serves no traffic: Egypt stays draft until the
governed flip.

## Defects found and fixed in this slice

1. **Placeholder legal values read as filled.** Boot placeholder-stripping
   only covered secret-named vars (`KEY|SECRET|TOKEN|…`), so
   `ZATCA_VAT_NUMBER=pending` would have switched documents to tax invoices
   naming a bogus seller, and `ADMIN_PASSKEY_EMAIL=pending` would have
   passed the production boot gate. Fixed in
   `backend/src/config/env.validation.ts` (legal slot names stripped too,
   `isPlaceholderValue` exported) and `backend/src/common/tax-registration.ts`
   (placeholder seller/VAT reads as empty from DB exactly as from env).
   Tests: `env.placeholders.spec.ts` (+2 cases).
2. **Slots missing from `deploy/.env.production.example`.**
   `ZATCA_CR_NUMBER`, `ZATCA_SELLER_ADDRESS`, `INVOICE_SUPPORT_EMAIL/PHONE`
   are read by code but had no example slot, and boot-required
   `ADMIN_PASSKEY_EMAIL` was absent entirely. All five now ship empty with
   the fail-closed rule written next to them. The validator fails if any
   slot disappears from the example again or ships filled.

## When a paper arrives

Fill exactly the slot named above (env or DB, never code), then run
`licence_slots.py --env-file <real env>`: the slot must read `filled`, and
`--strict` names every blocking slot still empty. Egypt additionally needs
the governed draft → pilot flip; filling EG slots alone serves no traffic.
