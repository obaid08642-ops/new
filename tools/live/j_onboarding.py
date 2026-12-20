"""Journey: provider onboarding (provider-app src/screens/*/…Registration.tsx) -> admin review
(admin/src/pages/admin/provider-moderation.tsx) -> provider login -> visible to patients."""
import base64, datetime, time
from lib import Client, journey, step, mail_code, uniq, phone

# A real (valid) 8x8 PNG, built here: stands in for photographed documents / the drawn signature.
def _png():
    import struct, zlib
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    raw = b''.join(b'\x00' + b'\x00\x00\x00' * 8 for _ in range(8))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


PNG = base64.b64encode(_png()).decode()


STATE_PHONE = [None]


def provider_client(tok=None):
    # provider-app src/api/client.ts (axios): JSON, X-Device-ID, idempotency key on mutations
    c = Client(tok, 'provider')
    return c


def upload(c, name, mime='image/png'):
    # The bytes above are a PNG, so the declared MIME is a PNG. Phase 16.5
    # decides the type from the magic bytes and refuses a mismatch, so claiming
    # image/jpeg over PNG content is no longer accepted here.
    r = c.post('/storage/upload', {'data_base64': PNG, 'mime': mime, 'original_name': name})
    ref = r.get('id') or r.get('url')
    step(f'upload {name}', r.ok and ref, r)
    return ref


# Licence-review gate (#3034, owner model 2026-12-11): approval is refused
# 409 licence_review_incomplete until the required typed documents exist as
# provider_documents rows. Rows are created at submit from
# license_documents_typed entries whose storage object really exists, so the
# journeys must upload a real file per required type (mirrors
# REQUIRED_DOCS_BY_PROVIDER_TYPE in backend provider.enums.ts) instead of the
# fabricated storage_id the generic payload builder used to send.
REQUIRED_DOCS = {
    'pharmacy': ['commercial_registration', 'facility_license', 'iban_letter'],
    'hospital': ['commercial_registration', 'facility_license', 'vat_certificate', 'iban_letter'],
    'clinic': ['commercial_registration', 'facility_license', 'iban_letter'],
    'doctor': ['national_id', 'medical_license', 'professional_cv', 'iban_letter'],
    'lab': ['commercial_registration', 'facility_license', 'iban_letter'],
    'laboratory': ['commercial_registration', 'facility_license', 'iban_letter'],
    'radiology': ['commercial_registration', 'facility_license', 'iban_letter'],
    'home_care': ['commercial_registration', 'facility_license', 'iban_letter'],
    'nursing': ['national_id', 'medical_license', 'iban_letter'],
}

# C5 (owner+lawyer decisions 2026-12-13): a Saudi provider is approved/listed
# only with a declared VAT-registration status (deemed-supplier rule);
# 'registered' needs the 15-digit VAT number. Every journey provider is a
# Saudi business, so the declaration rides the same step2 that uploads the
# required licence documents — approval then fails only for the reason a
# negative journey intends (e.g. SCFHS), never vat_registration_status_missing.
VAT_DECLARATION = {'vat_registration_status': 'registered', 'vat_number': '300000000000003'}


def upload_required_docs(c, ptype):
    typed = [{'doc_type': t, 'storage_id': upload(c, f'{t}.png')} for t in REQUIRED_DOCS.get(ptype, [])]
    r = c.post('/provider-onboarding/step2', {'license_number': '1010123456', 'license_documents_typed': typed,
                                              'license_documents': [d['storage_id'] for d in typed], **VAT_DECLARATION})
    step(f'required licence documents uploaded ({ptype})', r.ok, r)
    return typed


def register_pharmacy():
    journey('onboarding: pharmacy registers in the provider app')
    email = f'{uniq("pharm")}@nabd.test'
    pw = 'Ph@rm-' + uniq('')[-6:] + 'x'
    anon = provider_client()
    STATE_PHONE[0] = phone()
    r = anon.post('/provider-onboarding/start', {'phone': STATE_PHONE[0], 'password': pw, 'full_name': 'مدير صيدلية اختبار', 'email': email, 'type': 'pharmacy'})
    step('start (account + profile)', r.ok, r)
    # api/provider.ts onboardingLogin: the wizard runs as the onboarding identity start just created
    r = anon.post('/auth/login', {'identifier': email, 'password': pw})
    t = r.get('token')
    tok = t if isinstance(t, str) else (t or {}).get('accessToken')
    step('wizard sign-in (onboarding identity)', r.ok and tok, r)
    r = anon.post('/provider-onboarding/start', {'phone': STATE_PHONE[0], 'password': 'wrong-Pass-1', 'full_name': 'x', 'email': email, 'type': 'lab'})
    step('start with an existing phone and a wrong password is refused', r.status == 409, r)
    c = provider_client(tok)
    docs = [upload(c, n) for n in ('cr.jpg', 'moh.jpg', 'sfda.jpg')]
    r = c.post('/provider-onboarding/step2', {'license_number': '1010123456', 'license_documents': docs})
    step('step2: licenses', r.ok, r)
    hours = [{'day': d, 'open': '09:00', 'close': '23:00', 'open_evening': None, 'close_evening': None, 'closed': False} for d in ('sun', 'mon', 'tue', 'wed', 'thu')]
    r = c.post('/provider-onboarding/step3', {
        'pharmacy_chain': False, 'has_own_drivers': True, 'has_own_delivery': True, 'delivery_radius_km': 10,
        'delivery_fee': 15, 'free_delivery_above': 200, 'min_order_sar': 30, 'express_delivery': False, 'express_fee': 0,
        'express_minutes': 0, 'working_hours': hours, 'accepts_insurance': False, 'accepted_insurance': [],
        'insurance_plans': {}, 'accepts_cash': True, 'rx_dispensing': True, 'otc_selling': True, 'enabled_categories': ['otc', 'rx']})
    step('step3: capabilities + hours', r.ok, r)
    # Same PNG payload as above, so the declared MIME must be image/png here too:
    # 16.5 reads the type from the bytes and refuses a mismatch.
    docs2 = [upload(c, n) for n in ('cr_document', 'moh_license', 'sfda_license')]
    logo = upload(c, 'pharmacy_logo')
    loc = {'lat': 24.7136, 'lng': 46.6753}
    r = c.post('/provider-onboarding/step2', {
        'name_ar': 'صيدلية الاختبار الحي', 'name_en': 'Live Test Pharmacy', 'pharmacist_name': 'د. صيدلي',
        'city': 'الرياض', 'location': loc, 'district': 'العليا', 'address': 'شارع العليا 12', 'pharmacy_type': 'community',
        'cr_number': '1010123456', 'moh_license_number': 'MOH-PHR-12345', 'sfda_license_number': 'SFDA-12345',
        'tax_number': '300000000000003', 'license_documents': docs2, 'logo': logo, 'languages': ['ar', 'en']})
    step('step2: identity, location, documents, logo', r.ok, r)
    sig = upload(c, 'signature.png', 'image/png')
    r = c.post('/provider-onboarding/step2', {'iban': 'SA0380000000608010167519', 'bank_account_name': 'صيدلية الاختبار'})
    step('step2: bank', r.ok, r)
    t0 = time.time()
    r = c.post('/provider/auth/send-otp', {'email': email, 'purpose': 'email_verification'})
    step('send email verification code', r.ok, r)
    code = mail_code(email, t0)
    step('verification code emailed', code, 'no mail')
    r = c.post('/provider/auth/verify-email', {'email': email, 'code': code})
    step('verify email', r.ok, r)
    r = c.post('/legal/accept/provider_agreement', {})
    step('the provider reads and accepts the provider agreement', r.ok, r)
    upload_required_docs(c, 'pharmacy')
    r = c.post('/provider-onboarding/submit', {'signer_name': 'مدير صيدلية اختبار', 'signer_role': 'owner', 'lat': loc['lat'], 'lng': loc['lng'], 'signature_url': sig, 'full_data': {'nameAr': 'صيدلية الاختبار الحي', 'city': 'الرياض'}})
    step('submit for review', r.ok, r)
    r = c.get('/provider-onboarding/progress')
    step('progress shows submitted/pending', r.ok, r)
    return {'email': email, 'password': pw, 'token': tok, 'type': 'pharmacy', 'name': 'صيدلية الاختبار الحي'}


def admin_review(admin, prov):
    journey(f"onboarding: admin reviews the {prov['type']}")
    # The moderation list lives behind the admin controller (BFF 1:1 → /api/v1/admin/providers);
    # GET /providers is the public discovery feed and never shows pending accounts.
    r = admin.get('/admin/admin/providers?status=pending&limit=100')
    items = r.body.get('items', []) if isinstance(r.body, dict) else []
    mine = next((i for i in items if i.get('email') == prov['email']), None)
    step('pending list (provider-moderation) shows the new provider', r.ok and mine, f"{r.status} {len(items)} items; emails={[i.get('email') for i in items][:5]}")
    if not mine:
        return None
    r = admin.get(f"/admin/admin/providers/{mine['id']}")
    step('provider detail opens', r.ok, r)
    body = {'reason': 'مستندات مكتملة', 'commission_cash': 10, 'commission_insurance': 8}
    r = admin.post(f"/admin/admin/providers/{mine['id']}/approve", body)
    if r.status == 409:
        # 19.3: a doctor, pharmacist or individual nurse needs a confirmed SCFHS licence. Nothing answers for SCFHS here, so
        # the approval fails closed until the admin records their own check (reference + expiry date).
        step('approval without a confirmed SCFHS licence is refused (fails closed)', 'scfhs_' in str(r.body), r)
        import datetime
        expiry = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=365)).strftime('%Y-%m-%dT%H:%M:%SZ')
        r = admin.post(f"/admin/admin/providers/{mine['id']}/approve", {**body, 'manual_license_check': {'reference': 'JOURNEY-CHECK', 'expiry_date': expiry}})
    step('approve with commissions', r.ok, r)
    r = admin.get('/admin/admin/providers?status=pending&limit=100')
    still = [i for i in (r.body.get('items', []) if isinstance(r.body, dict) else []) if i.get('email') == prov['email']]
    step('no longer pending', r.ok and not still, r)
    return mine['id']


def provider_after_approval(prov):
    journey(f"onboarding: approved {prov['type']} signs in")
    r = Client().post('/provider/auth/login', {'email': prov['email'], 'password': prov['password']})
    tok = r.get('access_token')
    step('provider login', r.ok and tok, r)
    prov['token'] = tok
    # 23.6: a provider sees their own sign-in history and signed-in devices
    c = provider_client(tok)
    r = c.get('/provider/auth/history')
    step('provider sees their own sign-in history (the login just made)', r.ok and any(e.get('action') == 'login' for e in r.get('events') or []) and 'hash' not in str(r.body), r)
    r = c.get('/provider/auth/sessions')
    step('provider sees their own signed-in device (no token hash)', r.ok and len(r.get('devices') or []) >= 1 and 'refresh_token' not in str(r.body), r)
    return tok




# ── Every provider type: payload structure taken from the registration screen itself ─────────
import json as _json, os as _os, subprocess as _sp

SCREENS = {  # provider type -> registration screen (provider-app/src/screens)
    'doctor': 'doctor/DoctorRegistration.tsx', 'lab': 'lab/LabRegistration.tsx',
    # The laboratory and the radiology centre share one wizard since #1205 (the centre type picks the body).
    'radiology': 'lab/LabRegistration.tsx',
    'home_care': 'nursing/NursingRegistration.tsx', 'hospital': 'facility/FacilityRegistration.tsx',
}
_CT = []


def _calls():
    """clientbodies --types output (typed payload shape per call site)."""
    if not _CT:
        root = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '../..'))
        out = _sp.run(['node', 'tools/audit/clientbodies.js', '--types'], cwd=root, capture_output=True, text=True, check=True).stdout
        _CT.extend(_json.loads(out))
    return _CT


# Fields the type checker could not infer (kind None): what the registration screens actually send, by name.
UNTYPED = {'working_hours': [{'day': 'sunday', 'open': '09:00', 'close': '17:00', 'open_evening': None, 'close_evening': None, 'closed': False}],
           'home_visit_radius_km': 10, 'coverage_radius_km': 10, 'gender': 'female', 'pricingModel': ['visit'],
           'nursing_services': [], 'equipment_list': [], 'test_categories': []}


def _value(key, kind):
    k = key.lower()
    if kind is None or kind == 'null':
        return UNTYPED.get(key)
    if kind == 'string':
        if 'expiry' in k:
            # a licence the backend accepts: still valid two years from now (never a fixed date that will lapse)
            return (datetime.date.today() + datetime.timedelta(days=730)).isoformat()
        if 'date' in k:
            return '2027-06-30'
        if k in ('gender', 'gender_pref', 'home_collector_gender'):
            return 'male'
        if 'email' in k:
            return None
        if 'iban' in k:
            return 'SA0380000000608010167519'
        if k == 'vat_registration_status':
            return 'registered'  # C5 closed vocabulary; anything else is refused at step2
        if k in ('vat_number', 'tax_number'):
            return '300000000000003'  # a 15-digit Saudi VAT number (format the C5 gate checks)
        if k in ('specialty',):
            return 'cardiology'
        if k == 'academic_degree':
            return 'consultant'  # one of the DEGREES ids the wizard offers (provider-profile enum)
        if 'city' in k:
            return 'الرياض'
        return 'قيمة اختبار'
    if kind == 'number':
        return 10
    if kind == 'boolean':
        return True
    if key == 'nursing_services':
        # NursingRegistration sends one entry per enabled service: {key, name_ar, price}.
        return [{'key': 'wound_care', 'name_ar': 'العناية بالجروح', 'price': 50}]
    if key == 'license_documents_typed':
        # Registration screens send one entry per uploaded licence document: {doc_type, storage_id}.
        # doc_type must be a real ProviderDocumentType (backend enum) and storage_id a string
        # within the DTO limits (LicenseDocumentTypedDto: doc_type <= 64, storage_id <= 256).
        # The generic array<object> fabrication below ([{'name': ...}]) is rejected by the
        # DTO whitelist, which is what failed every live-gate shard on #2958. At submit,
        # createKycDocumentRows skips entries whose storage object does not exist, so this
        # fabricated entry never creates a KYC row.
        return [{'doc_type': 'national_id', 'storage_id': 'test-document-1'}]
    if kind.startswith('array<object>'):
        if 'schedule' in k or 'hours' in k:
            return [{'day': 'sunday', 'open': '09:00', 'close': '17:00', 'closed': False}]
        return [{'name': 'وحدة اختبار'}]
    if kind.startswith('array<string>'):
        return ['clinic', 'video'] if 'modes' in k else ['قيمة']
    if kind.startswith('array<number>'):
        return [1]
    if kind.startswith('array'):
        return []
    if kind == 'object':
        return {}
    return None


def screen_payloads(ptype):
    """[(url, payload)] for every step2/step3 call the screen makes, in source order."""
    screen = SCREENS[ptype]
    rows = [c for c in _calls() if c['url'] in ('/provider-onboarding/step2', '/provider-onboarding/step3') and c['at'].endswith(screen.split('/')[-1] + ':' + c['at'].split(':')[-1]) and screen in c['at']]
    rows.sort(key=lambda c: int(c['at'].split(':')[-1]))
    out = []
    for c in rows:
        body = {k: v for k, v in ((k, _value(k, kind)) for k, kind in (c.get('kinds') or {}).items()) if v is not None}
        if 'address' in body:
            body['address'] = 'شارع التحلية 7'
        if 'location' in (c.get('kinds') or {}):
            body['location'] = {'lat': 24.7, 'lng': 46.7}
        if c['url'].endswith('step2') and 'license_documents' in (c.get('kinds') or {}):
            body['license_documents'] = []
        out.append((c['url'], body, c['at']))
    return out


def existing_hospital():
    """A hospital account as it existed before A11 closed hospital/clinic to
    NEW registrations (owner+lawyer decisions 2026-12-13: only doctor, lab,
    radiology, pharmacy, nursing/home_care open at launch; existing
    closed-type accounts are untouched). Asserts the closure first — a new
    hospital start is refused 400 provider_type_not_open — then seeds the
    pre-A11 approved account (seed_existing_hospital.js; no admin endpoint
    creates a facility account) for the facility surfaces. The caller signs
    in with provider_after_approval; there is no admin_review, it was
    approved before A11."""
    journey('onboarding: hospital registration is closed at launch (A11), existing hospital still works')
    email = f'{uniq("hospital")}@nabd.test'
    pw = 'Prov-' + uniq('')[-6:] + 'x!'
    # Throwaway identity for the refusal probe: the seeded account below is a
    # different (pre-A11) identity, never the refused registration.
    r = provider_client().post('/provider-onboarding/start',
                               {'phone': phone(), 'password': pw, 'full_name': 'مسؤول hospital',
                                'email': f'{uniq("hospital-closed")}@nabd.test', 'type': 'hospital'})
    step('new hospital registration refused (provider_type_not_open)', r.status == 400 and 'provider_type_not_open' in str(r.body), r)
    import os as _os2, subprocess as _sp2
    here = _os2.path.dirname(_os2.path.abspath(__file__))
    env = {**_os2.environ, 'LIVE_HOSPITAL_EMAIL': email, 'LIVE_HOSPITAL_PASSWORD': pw, 'LIVE_HOSPITAL_PHONE': phone()}
    out = _sp2.run(['node', _os2.path.join(here, 'seed_existing_hospital.js')], capture_output=True, text=True, timeout=120, env=env)
    step('existing (pre-A11) approved hospital seeded', out.returncode == 0, out.stderr[-400:] or out.stdout[-200:])
    return {'email': email, 'password': pw, 'token': None, 'type': 'hospital'}


def register_type(ptype, overrides=None):
    """overrides: {field: value} for choices the screen fills from live data (e.g. test_categories = catalog ids)."""
    if ptype == 'hospital':
        raise ValueError('hospital registration is closed at launch (A11) — use existing_hospital()')
    journey(f'onboarding: {ptype} registers in the provider app')
    email = f'{uniq(ptype)}@nabd.test'
    pw = 'Prov-' + uniq('')[-6:] + 'x!'
    anon = provider_client()
    r = anon.post('/provider-onboarding/start', {'phone': phone(), 'password': pw, 'full_name': f'مسؤول {ptype}', 'email': email, 'type': ptype})
    step('start', r.ok, r)
    r = anon.post('/auth/login', {'identifier': email, 'password': pw})
    t = r.get('token')
    tok = t if isinstance(t, str) else (t or {}).get('accessToken')
    step('wizard sign-in', r.ok and tok, r)
    c = provider_client(tok)
    for url, body, at in screen_payloads(ptype):
        sent = {k for c in _calls() if c['at'] == at for k in (c.get('kinds') or {})}
        body = {**body, **{k: v for k, v in (overrides or {}).items() if k in body or k in sent}}
        r = c.post(url, body)
        step(f"{url.split('/')[-1]} as sent by {at.split('/')[-1]}", r.ok, f'{r} body_keys={sorted(body)}')
    upload_required_docs(c, ptype)
    sig = upload(c, 'signature.png', 'image/png')
    t0 = time.time()
    r = c.post('/provider/auth/send-otp', {'email': email, 'purpose': 'email_verification'})
    code = mail_code(email, t0)
    r = c.post('/provider/auth/verify-email', {'email': email, 'code': code})
    step('email verified', r.ok, r)
    r = c.post('/legal/accept/provider_agreement', {})
    step('the provider reads and accepts the provider agreement', r.ok, r)
    r = c.post('/provider-onboarding/submit', {'signer_name': f'مسؤول {ptype}', 'signer_role': 'owner', 'lat': 24.7, 'lng': 46.7, 'signature_url': sig, 'full_data': {}})
    step('submit for review', r.ok, r)
    return {'email': email, 'password': pw, 'token': tok, 'type': ptype}


def onboard_all(admin):
    """Register, approve and sign in one provider of every type; returns {type: provider}."""
    provs = {}
    p = register_pharmacy()
    admin_review(admin, p)
    provider_after_approval(p)
    provs['pharmacy'] = p
    for ptype in SCREENS:
        if ptype == 'hospital':
            continue  # A11: closed to new registrations; the existing account below stands in
        p = register_type(ptype)
        admin_review(admin, p)
        provider_after_approval(p)
        provs[ptype] = p
    p = existing_hospital()
    provider_after_approval(p)
    provs['hospital'] = p
    return provs


if __name__ == '__main__':
    from lib import summary
    import j_admin
    admin, _ = j_admin.login()
    onboard_all(admin)
    summary()
