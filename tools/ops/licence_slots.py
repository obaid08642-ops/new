#!/usr/bin/env python3
"""Licence / registry / legal-value slots: one registry, one validator.

Owner/lawyer direction (2026-12-13): build everything now, papers later.
Every licence, registry and legal value is therefore an EMPTY slot that
must fail closed until the real paper arrives — never an invented value.
This tool is the single machine-readable list of those slots: where each
value drops in (env / config / DB / content), its current state, the code
evidence that empty means closed, and what unblocks when the paper lands.

Read-only. It never prints a slot value: env values are reported only as
empty / placeholder / filled. A placeholder (pending, __NAME__, changeme,
...) counts as EMPTY everywhere — that is the fail-closed rule the backend
enforces in backend/src/config/env.validation.ts.

Usage:
  python3 tools/ops/licence_slots.py [--root DIR] [--env-file PATH]
                                     [--json] [--strict]
Exit 0: report only. Exit 1: an evidence needle is missing (a slot lost
its fail-closed proof — a defect), or, with --strict, any blocking slot
is still empty/placeholder (launch gate). Exit 2: root not a repo tree.
"""
import argparse
import json
import os
import re
import sys

PLACEHOLDER = re.compile(
    r"^(pending([_-]?real)?([_-]?key)?|changeme|change[_-]me|placeholder|"
    r"todo|xxx+|__[A-Z0-9_]+__|your[_-][\w-]*)$", re.I)

ENV_EXAMPLE = "deploy/.env.production.example"
EG_SEED = "backend/src/modules/markets/eg-market.seed.ts"
SA_SEED = "backend/src/modules/markets/sa-market.seed.ts"
INSURANCE = "backend/src/modules/catalogs/content/insurance-official.v1.json"

# probe kinds:
#   env_example  keys must exist in the example and ship empty
#   env_absent   keys must NOT exist yet (no slot invented ahead of paper)
#   needle       literal text must exist in the file (fail-closed proof)
#   json_count   count filled field in a JSON list under a top-level key
#   manual       state cannot be read from the repo; named honestly
SLOTS = [
    dict(id="eg-operator-legal-name", market="EG", blocking=True,
         name="Egypt operator legal name",
         drop_in="DB markets.legal_name (seeded null in eg-market.seed.ts)",
         keys=[], probe=("needle", EG_SEED, "legal_name: null"),
         fail_closed="EG market is draft/unserved; launch-readiness adds "
                     "operator_legal_name_missing; branding operated_by null",
         unblocks="EG pilot flip, contracts, legal pages naming the operator"),
    dict(id="eg-operator-registry-tax", market="EG", blocking=True,
         name="Egypt tax card / tax registration number",
         drop_in="DB markets.tax_registration (seeded null); the commercial "
                 "registry number has its own slot below — never overload "
                 "tax_registration with it",
         keys=[], probe=("needle", EG_SEED, "tax_registration: null"),
         fail_closed="draft/unserved; operator_tax_registration_missing blocker",
         unblocks="EG invoicing identity, gateway KYC, legal pages"),
    dict(id="eg-commercial-registry", market="EG", blocking=True,
         name="Egypt commercial registry number (dedicated slot)",
         drop_in="env EG_COMMERCIAL_REGISTRY_NUMBER (ships empty in "
                 "deploy/.env.production.example, mirroring ZATCA_CR_NUMBER); "
                 "fill only from the issued registry paper",
         keys=["EG_COMMERCIAL_REGISTRY_NUMBER"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty/placeholder reads as no registry number: Egypt "
                     "stays draft/unserved and no document, legal page or "
                     "gateway KYC may name a registry number; placeholders "
                     "are stripped at boot (env.validation.ts)",
         unblocks="EG legal identity on contracts/legal pages, gateway KYC, "
                  "ETA seller identity"),
    dict(id="eg-vat-eta-eseal", market="EG", blocking=True,
         name="Egypt VAT treatment (commission)",
         drop_in="market config tax.scheme (today 'eg-vat-unconfirmed'); "
                 "the ETA e-seal credentials have their own slot below",
         keys=[], probe=("needle", EG_SEED, "eg-vat-unconfirmed"),
         fail_closed="no eg-vat plugin; nothing computes tax from the draft "
                     "row; market unserved",
         unblocks="EG tax documents; commission VAT treatment per counsel"),
    dict(id="eg-eta-eseal", market="EG", blocking=True,
         name="Egypt ETA e-invoice/e-receipt e-seal credentials",
         drop_in="env ETA_CLIENT_ID / ETA_CLIENT_SECRET / "
                 "ETA_ESEAL_CERTIFICATE_ID (ship empty in "
                 "deploy/.env.production.example); certificate/key material "
                 "itself stays in the secret store, never in this repo",
         keys=["ETA_CLIENT_ID", "ETA_CLIENT_SECRET",
               "ETA_ESEAL_CERTIFICATE_ID"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty/placeholder reads as no ETA registration: no EG "
                     "e-invoice/e-receipt is issued or sealed under a fake "
                     "seller, Egypt stays draft/unserved, and placeholders "
                     "are stripped at boot (env.validation.ts)",
         unblocks="ETA e-invoice/e-receipt issuance once the accountant's "
                  "ETA registration and e-seal exist"),
    dict(id="eg-market-status", market="EG", blocking=True,
         name="Egypt market status (draft -> pilot -> live)",
         drop_in="DB markets.status / EG_MARKET seed",
         keys=[], probe=("needle", EG_SEED, "status: 'draft'"),
         fail_closed="middleware refuses draft markets; accounts are never "
                     "stamped to a draft market",
         unblocks="any Egypt traffic at all (governed flip after papers)"),
    dict(id="eg-paymob-gateway", market="EG", blocking=True,
         name="Egypt gateway credentials (Paymob-class aggregator)",
         drop_in="env (no PAYMOB_* slot yet) + EG config payments.gateways",
         keys=["PAYMOB_API_KEY", "PAYMOB_SECRET_KEY"],
         probe=("env_absent", ENV_EXAMPLE),
         fail_closed="EG payments.gateways is [] and methods are "
                     "cash-on-service only; no EG adapter exists",
         unblocks="EG card/wallet/Fawry-style collection (money stays "
                  "frozen until the aggregator account exists)"),
    dict(id="sa-operator-legal", market="SA", blocking=True,
         name="Saudi operator legal name + tax registration",
         drop_in="DB markets.legal_name / tax_registration (seeded null)",
         keys=[], probe=("needle", SA_SEED, "legal_name: null"),
         fail_closed="launch-readiness blockers; operated_by null, so no "
                     "partner/operator text is shown",
         unblocks="SA legal identity on contracts/legal pages"),
    dict(id="sa-zatca-invoice", market="SA", blocking=True,
         name="ZATCA seller name, VAT number, CR number, address",
         drop_in="DB finance_config {key:'invoice'} else env "
                 "ZATCA_SELLER_NAME/ZATCA_VAT_NUMBER/ZATCA_CR_NUMBER/"
                 "ZATCA_SELLER_ADDRESS",
         keys=["ZATCA_SELLER_NAME", "ZATCA_VAT_NUMBER", "ZATCA_CR_NUMBER",
               "ZATCA_SELLER_ADDRESS"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty/placeholder seller or VAT => receipt mode: no "
                     "VAT line, no QR, never a tax invoice "
                     "(common/tax-registration.ts)",
         unblocks="simplified tax invoices with VAT split + ZATCA QR"),
    dict(id="invoice-support-contact", market="SA", blocking=False,
         name="Invoice support email/phone",
         drop_in="DB finance_config else env INVOICE_SUPPORT_EMAIL/"
                 "INVOICE_SUPPORT_PHONE",
         keys=["INVOICE_SUPPORT_EMAIL", "INVOICE_SUPPORT_PHONE"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="absent from documents; nothing invented",
         unblocks="support contact printed on issued documents"),
    dict(id="sa-gateways", market="SA", blocking=True,
         name="Saudi gateway credentials (Moyasar/Tap/Stripe)",
         drop_in="env MOYASAR_*/TAP_API_KEY/STRIPE_SECRET_KEY",
         keys=["MOYASAR_API_KEY", "MOYASAR_SECRET_KEY",
               "MOYASAR_WEBHOOK_SECRET", "TAP_API_KEY", "STRIPE_SECRET_KEY"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty/placeholder key => 503 "
                     "payment_gateway_not_configured; placeholders are "
                     "stripped at boot (env.validation.ts)",
         unblocks="online payment collection (money frozen until then)"),
    dict(id="insurer-licences-sa", market="SA", blocking=False,
         name="Insurer licence numbers (29 companies, official list)",
         drop_in="content insurance-official.v1.json -> DB "
                 "insurance_companies.licence_no via catalogue-apply",
         keys=[], probe=("json_count", INSURANCE, "companies", "licence_no"),
         fail_closed="companies not on the official list are not presented "
                     "as licensed; licence fields apply only from the "
                     "sourced content file",
         unblocks="licensed-insurer display with licence number/expiry; "
                  "NOTE classes are 0/29 filled and DB application is not "
                  "provable from the repo — verify on the live DB"),
    dict(id="insurer-classes-sa", market="SA", blocking=False,
         name="Insurer network classes (29 companies)",
         drop_in="content insurance-official.v1.json classes[]",
         keys=[], probe=("json_count", INSURANCE, "companies", "classes"),
         fail_closed="empty classes => no class/network claim is shown",
         unblocks="per-insurer class/network display"),
    dict(id="provider-licence-review", market="ALL", blocking=True,
         name="Provider licence review (per provider, documents)",
         drop_in="DB provider profile licence fields (cr_number, "
                 "moh_license_number, scfhs_license_number, "
                 "sfda_license_number) + uploaded licence documents",
         keys=[], probe=("needle", "backend/src/common/licence-review.ts",
                        "licenceReviewProblems"),
         fail_closed="approval refuses with 409 licence_review_incomplete "
                     "until documents are reviewed; unlicensed providers "
                     "are never shown",
         unblocks="provider approval/visibility, per provider"),
    dict(id="scfhs-verify", market="SA", blocking=False,
         name="SCFHS automatic licence verification API",
         drop_in="env SCFHS_VERIFY_URL/SCFHS_API_KEY",
         keys=["SCFHS_VERIFY_URL", "SCFHS_API_KEY"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty => daily re-check does nothing; admin manual "
                     "licence check at approval/renewal is the gate",
         unblocks="automatic re-verification (not a launch item)"),
    dict(id="medicine-catalogue-eg", market="EG", blocking=True,
         name="Egypt medicine catalogue licence/source (EDA terms)",
         drop_in="catalogue content/apply pipeline; no EG medicine content "
                 "file exists in the repo (zero loaded)",
         keys=[], probe=("manual",),
         fail_closed="Egypt draft/unserved and zero EG medicines loaded, "
                     "so no unlicensed catalogue can be shown",
         unblocks="EG pharmacy catalogue once source licence/terms land"),
    dict(id="apple-team-id", market="ALL", blocking=False,
         name="Apple Team ID (universal links / webcredentials)",
         drop_in="env APPLE_TEAM_ID (patient-web)",
         keys=["APPLE_TEAM_ID"], probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty/malformed (not 10 upper-case alphanumerics) => "
                     "AASA answers 503 no-store; no sample value served",
         unblocks="iOS universal links + passkey webcredentials for both apps"),
    dict(id="android-sha256", market="ALL", blocking=False,
         name="Android signing SHA-256 fingerprint (app links)",
         drop_in="env ANDROID_SHA256_FINGERPRINT (patient-web)",
         keys=["ANDROID_SHA256_FINGERPRINT"],
         probe=("env_example", ENV_EXAMPLE),
         fail_closed="empty/malformed/documentation-sample => assetlinks "
                     "answers 503 no-store",
         unblocks="Android verified app links for both apps"),
    dict(id="admin-passkey-email", market="ALL", blocking=True,
         name="Designated admin passkey account email",
         drop_in="env ADMIN_PASSKEY_EMAIL (backend)",
         keys=["ADMIN_PASSKEY_EMAIL"], probe=("env_example", ENV_EXAMPLE),
         fail_closed="required in production: backend refuses to boot "
                     "without it; placeholder values are stripped at boot "
                     "so a placeholder also refuses; no hard-coded account",
         unblocks="passkey enrolment for the designated admin account"),
]


def classify(value):
    """empty | placeholder | filled — never returns the value itself."""
    v = (value or "").strip()
    if not v:
        return "empty"
    return "placeholder" if PLACEHOLDER.match(v) else "filled"


def parse_env(text):
    out = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        out[key.strip()] = value.strip().strip('"').strip("'")
    return out


def read(root, rel):
    try:
        with open(os.path.join(root, rel), encoding="utf-8") as fh:
            return fh.read()
    except OSError:
        return None


def probe_slot(root, slot, env_values):
    """Return (state, detail, evidence_ok)."""
    kind = slot["probe"][0]
    if kind == "env_example":
        text = read(root, slot["probe"][1])
        if text is None:
            return "unknown", "env example missing", False
        example = parse_env(text)
        missing = [k for k in slot["keys"] if k not in example]
        shipped = {k: classify(example.get(k)) for k in slot["keys"]}
        if missing:
            return "slot-missing", "not in example: " + ",".join(missing), False
        bad = [k for k, s in shipped.items() if s == "filled"]
        if bad:
            return "filled-in-example", ",".join(bad), False
        state = "empty"
        if env_values is not None:
            states = [classify(env_values.get(k)) for k in slot["keys"]]
            state = ("filled" if all(s == "filled" for s in states)
                     else "partial" if "filled" in states else
                     "placeholder" if "placeholder" in states else "empty")
        return state, "example ships empty", True
    if kind == "env_absent":
        text = read(root, slot["probe"][1]) or ""
        present = [k for k in slot["keys"] if re.search(rf"^{k}=", text, re.M)]
        if present:
            return "slot-exists", ",".join(present), False
        return "empty", "no slot invented ahead of the paper", True
    if kind == "needle":
        text = read(root, slot["probe"][1])
        if text is None or slot["probe"][2] not in text:
            return "unknown", f"evidence missing in {slot['probe'][1]}", False
        return "empty", f"evidence in {slot['probe'][1]}", True
    if kind == "json_count":
        text = read(root, slot["probe"][1])
        if text is None:
            return "unknown", "content file missing", False
        try:
            rows = json.loads(text)[slot["probe"][2]]
        except (ValueError, KeyError, TypeError):
            return "unknown", "content file unparsable", False
        field = slot["probe"][3]
        filled = sum(1 for r in rows if r.get(field) not in (None, "", []))
        state = ("filled" if filled == len(rows) and rows else
                 "empty" if filled == 0 else "partial")
        return state, f"{filled}/{len(rows)} {field} filled in content", True
    return "manual", "not readable from the repo; verify live", True


def evaluate(root, env_values=None):
    rows = []
    for slot in SLOTS:
        state, detail, ok = probe_slot(root, slot, env_values)
        rows.append(dict(id=slot["id"], name=slot["name"],
                         market=slot["market"], blocking=slot["blocking"],
                         drop_in=slot["drop_in"], keys=slot["keys"],
                         state=state, detail=detail, evidence_ok=ok,
                         fail_closed=slot["fail_closed"],
                         unblocks=slot["unblocks"]))
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--env-file", help="real env file to classify "
                    "(values are never printed)")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true",
                    help="exit 1 while any blocking slot is not filled")
    args = ap.parse_args(argv)
    if not os.path.isdir(os.path.join(args.root, "backend")):
        print(f"not a repo root: {args.root}", file=sys.stderr)
        return 2
    env_values = None
    if args.env_file:
        with open(args.env_file, encoding="utf-8") as fh:
            env_values = parse_env(fh.read())
    rows = evaluate(args.root, env_values)
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=1))
    else:
        for r in rows:
            mark = "OK " if r["evidence_ok"] else "FAIL"
            print(f"[{mark}] {r['id']:<26} {r['market']:<3} "
                  f"{r['state']:<16} {r['detail']}")
            print(f"       drops in: {r['drop_in']}")
            print(f"       empty => {r['fail_closed']}")
            print(f"       paper unblocks: {r['unblocks']}")
    broken = [r for r in rows if not r["evidence_ok"]]
    if broken:
        print(f"\n{len(broken)} slot(s) lost fail-closed evidence: "
              + ", ".join(r["id"] for r in broken), file=sys.stderr)
        return 1
    if args.strict:
        open_blocking = [r for r in rows
                         if r["blocking"] and r["state"] != "filled"]
        if open_blocking:
            print(f"\n{len(open_blocking)} blocking slot(s) still empty: "
                  + ", ".join(r["id"] for r in open_blocking),
                  file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
