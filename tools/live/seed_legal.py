"""TEST database only: publish the patient site's four policies from docs/legal before any journey runs.

A fresh gate database has no published policy, so /ar/terms, /ar/privacy, /ar/refund-policy and /ar/telehealth-consent
answer 404, and the site keeps that not-found in its data cache for an hour (lib/api/legal-policy.ts revalidates hourly),
so a journey that publishes a text later still reads 404. Production always has them published; the gate starts the same.
Idempotent: a policy that already has content is left as it is.
"""
import os
import subprocess
import sys

import j_admin
from j_telehealth_consent import POLICIES, legal_text
from lib import Client

SITE_POLICIES = POLICIES + (
    # key, docs/legal file, applies_to, requires_acceptance, title_ar, title_en
    ('patient_terms', '01_PATIENT_TERMS.ar.md', ['patient'], False, 'شروط الاستخدام', 'Terms of use'),
    ('privacy_policy', '02_PRIVACY_POLICY.ar.md', ['all'], False, 'سياسة الخصوصية', 'Privacy policy'),
    # TEST database only: the provider contract needs a published agreement to be signed (submit refuses without one). The gate seeds the
    # repository text of docs/legal; it is NOT the production text (the owner provides that). `requires_acceptance` is off here so the
    # journeys' pre-made provider accounts are not locked out of /provider/ routes; the lock itself is covered by the guard's own spec.
    ('provider_agreement', '03_PROVIDER_AGREEMENT.ar.md', ['provider'], False, 'اتفاقية المزود', 'Provider agreement'),
)


def ensure_via_db():
    """Publish the policies straight into Mongo (tools/live/seed_legal_db.js).

    The API seed's PUT is @StepUp(): before enrolment it 403s, so the API
    path cannot CREATE the policy the journeys need — shard 1's axe step runs
    this seed before run_gate.sh enrols, and its PUTs 403 there (identical
    3s axe failure on the pre-fix, v1 and v2 proof runs). The database is the
    setup layer that cannot be refused by the feature under test (same
    direct-seed precedent as seed_admin.js). Returns True when the DB seed
    exited 0; the caller's re-GET decides whether it landed.
    """
    here = os.path.dirname(os.path.abspath(__file__))
    r = subprocess.run(['node', os.path.join(here, 'seed_legal_db.js')],
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, end='')
    if r.stderr:
        print(r.stderr, end='', file=sys.stderr)
    return r.returncode == 0


def main():
    admin, _ = j_admin.login()
    bad = 0
    db_seed_tried = False
    for key, name, applies, required, ar, en in SITE_POLICIES:
        cur = Client().get(f'/legal/policy/{key}?lang=ar')
        if cur.ok and isinstance(cur.body, dict) and cur.body.get('content'):
            print(f'legal seed: {key} already published')
            continue
        r = admin.put(f'/admin/admin/legal/policy/{key}', {'title_ar': ar, 'title_en': en, 'version': '1.0', 'content_ar': legal_text(name),
                                                          'requires_acceptance': required, 'applies_to': applies, 'change_note': 'live gate seed (docs/legal 1.0)'})
        print(f'legal seed: {key} -> {r.status}')
        if r.ok:
            continue
        # The PUT is @StepUp(): before enrolment it 403s. Fall back to the
        # DB seed once, then re-read — the GET decides whether it landed.
        if not db_seed_tried:
            db_seed_tried = True
            if ensure_via_db():
                cur = Client().get(f'/legal/policy/{key}?lang=ar')
                if cur.ok and isinstance(cur.body, dict) and cur.body.get('content'):
                    print(f'legal seed: {key} published via DB seed')
                    continue
        bad += 1
    return bad


if __name__ == '__main__':
    sys.exit(1 if main() else 0)
