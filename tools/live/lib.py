"""Live journey harness: real HTTP against a running backend, findings collected per step.

Every request carries what the real clients send (JSON, idempotency key on mutations).
`step()` records PASS/FAIL with the actual status/body; a journey keeps going after a
failure when later steps do not depend on it, so one run shows every broken step.
"""
import json, os, re, time, uuid, urllib.request, urllib.error, urllib.parse

BASE = os.environ.get('NABD_API', 'http://127.0.0.1:8002/api/v1')
MAIL = os.environ.get('NABD_MAIL', '/tmp/nabd-mail.jsonl')
# Passkeys for the gate admins. run_gate.sh seeds a software-authenticator credential for
# admin@nabd.test + owner@nabd.test straight into the database (tools/live/seed_passkey_db.js) right
# after seed_admin.js, and keeps the private key in this per-run file — never in the repo. An enrolled account
# meets two ceremonies the password-only seed never had: passkey login (auth.service.ts gives an admin
# WITH a passkey no OTP fallback) and step-up (@StepUp() routes; audit5 S1 refuses an account with no
# passkey outright). The helpers below complete both, the way the real admin client does.
PASSKEY_FILE = os.environ.get('LIVE_PASSKEY_FILE') or '/tmp/nabd-live-passkeys.json'
_LIVE_DIR = os.path.dirname(os.path.abspath(__file__))
# Two passkey credentials per gate account (seed_passkey_db.js, v10): the
# API/software authenticator signs the `accounts` credential and the
# browser's virtual authenticator signs the `browser_accounts` credential.
# Each has its own passkey_credentials row and its own server-side
# signature counter, so no ordering between browser and API ceremonies
# can collide: one credential shared by two signers failed the server's
# monotonic-counter check the moment the API assertions advanced the
# stored counter past the browser's range (the reports-export step-up was
# refused with "counter value 300012 was lower than expected"). The
# browser entry still reserves a range per run (BROWSER_COUNTER_RANGE)
# because a fresh browser context re-adds its credential from the key
# file and its counter must keep increasing across runs.
BROWSER_COUNTER_RANGE = 100000
# 7C: admin hardening headers. The gate backend requires every direct
# /api/v1/admin/* call to carry an enrolled device id (C2) and the network
# gate token (C3). Non-admin clients are unaffected.
ADMIN_DEVICE_ID = os.environ.get('NABD_ADMIN_DEVICE') or 'live-gate-owner-macbook-01'
# start-backend.sh sets ADMIN_GATE_TOKEN (and mirrors it to NABD_ADMIN_GATE_TOKEN)
# with this same default, so the harness must present the identical secret. Reading
# the env alone left the default empty and every /admin/* call 403'd once the C3
# gate actually became active.
ADMIN_GATE_TOKEN = (os.environ.get('NABD_ADMIN_GATE_TOKEN')
                    or os.environ.get('ADMIN_GATE_TOKEN')
                    or 'live-gate-token')


def enroll_admin_device(admin, email=None):
    """Enroll the gate run's device id for the admin user (C2). Idempotent.

    D-35: enrollment is a flow, not a single call. A fresh (first) device gets
    a 202 pending request plus an e-mailed code; confirming with that code
    enrols it (no approval exists yet for the first device). An
    already-enrolled device answers already_enrolled.
    """
    t0 = time.time()
    r = admin.post('/admin/devices/enroll', {'device_id': ADMIN_DEVICE_ID, 'name': 'gate-run-owner-macbook'})
    if r.status == 202 and r.get('status') == 'pending_approval' and email:
        code = mail_code(email, t0)
        step('enrollment code emailed to the admin (D-35)', bool(code), 'no mail')
        rc = admin.post(f"/admin/devices/requests/{r.get('request_id')}/confirm", {'code': code or ''})
        step('new admin device confirmed with the e-mailed code (D-35)', rc.ok, rc)
        return rc.ok
    step('admin device enrolled for the gate run (C2)', r.ok, r)
    return r.ok


def enroll_device_flow(admin, device_id, email, name):
    """D-35: enroll one admin device end to end — request, approve from the
    caller's enrolled device, e-mailed code, confirm as the new device.
    Returns True when the device is usable. Already-enrolled ids are a no-op.
    Shared by the python-requests journeys (j_admin) and the Playwright
    journey (j_admin_clicks), so both enroll the same way."""
    import time as _time
    if not device_id or len(device_id) < 16:
        step(f'{name} present for enrollment (D-35)', False, 'no device id')
        return False
    t0 = _time.time()
    r = admin.post('/admin/devices/enroll', {'device_id': device_id, 'name': name})
    if r.get('status') == 'already_enrolled':
        step(f'{name} already enrolled (D-35)', True, '')
        return True
    if not (r.status == 202 and r.get('status') == 'pending_approval'):
        step(f'{name} enrollment requested (D-35)', False, r)
        return False
    request_id = r.get('request_id')
    ra = admin.post(f'/admin/devices/requests/{request_id}/approve')
    step(f'{name} enrollment approved from the enrolled device (D-35)', ra.ok, ra)
    if not ra.ok:
        return False
    code = mail_code(email, t0)
    step(f'{name} enrollment code emailed (D-35)', bool(code), 'no mail')
    rc = admin.post(f'/admin/devices/requests/{request_id}/confirm', {'code': code or ''},
                    headers={'x-admin-device': device_id})
    step(f'{name} confirmed with the e-mailed code (D-35)', rc.ok, rc)
    return rc.ok
RESULTS = []  # {journey, step, ok, detail}
_journey = ['?']


def journey(name):
    _journey[0] = name
    _last[0] = time.time()
    print(f'\n=== {name}', flush=True)


_last = [time.time()]
SLOW = []  # (seconds before the step, step): where a journey's time goes (printed by summary())


def step(name, ok, detail=''):
    now = time.time()
    if now - _last[0] >= 8:
        SLOW.append((now - _last[0], name))
    _last[0] = now
    RESULTS.append({'journey': _journey[0], 'step': name, 'ok': bool(ok), 'detail': str(detail)[:600]})
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + ('' if ok else f'  ->  {str(detail)[:400]}'), flush=True)
    return bool(ok)


class Resp:
    def __init__(self, status, body, headers):
        self.status, self.body, self.headers = status, body, headers

    @property
    def ok(self):
        return 200 <= self.status < 300

    def __repr__(self):
        return f'{self.status} {json.dumps(self.body, ensure_ascii=False)[:400] if not isinstance(self.body, str) else self.body[:400]}'

    def get(self, *path, default=None):
        """Dig into body; unwraps a {data: ...} envelope when the key is not at top level."""
        cur = self.body
        for k in path:
            if isinstance(cur, dict) and k not in cur and isinstance(cur.get('data'), dict):
                cur = cur['data']
            if isinstance(cur, dict):
                cur = cur.get(k)
            elif isinstance(cur, list) and isinstance(k, int) and -len(cur) <= k < len(cur):
                cur = cur[k]
            else:
                return default
        return default if cur is None else cur

    def items(self):
        b = self.body
        if isinstance(b, list):
            return b
        if isinstance(b, dict):
            for k in ('data', 'items', 'results', 'rows', 'orders', 'bookings'):
                v = b.get(k)
                if isinstance(v, list):
                    return v
                if isinstance(v, dict):
                    for kk in ('items', 'data', 'rows'):
                        if isinstance(v.get(kk), list):
                            return v[kk]
        return []


# the routes a patient creates a booking or an order with (backend: every one asks for `refund_policy_accepted`, common/refund-policy-acceptance.ts)
_TICK_PATHS = re.compile(r'^/(care/appointments|unified-bookings|unified-bookings/(diagnostics/orders|nursing-broadcast|checkout-cart)|labs/bookings|radiology/bookings|home-care/bookings|nursing/bookings|cart/checkout|consultations/instant|ordering/(bookings|asap|photo-order)|patient/pharmacy/orders)/?$')


class Client:
    def __init__(self, token=None, label='anon', admin=False):
        self.token, self.label = token, label
        # 7C: admin API clients carry the device + gate headers the backend requires.
        self.is_admin = admin or 'admin' in str(label or '')
        # The gate account this session belongs to, when it has an enrolled passkey: req() then answers
        # a @StepUp() refusal with the real step-up ceremony (step_up_token) and retries once. Set by
        # j_admin.login for the seeded gate admins; None for every other client (patients, sub-admins
        # created mid-journey — they hold no step-up identity and their refusals stay refusals).
        self.stepup_email = None

    def req(self, method, path, body=None, headers=None, idem=True):
        # Owner decision 2026-11-09: every patient create of a booking or an order carries the refund-policy tick. The journeys play an updated client: the field is added unless the
        # journey set it itself (a journey that wants the refusal sends `refund_policy_accepted: None` or False).
        if method == 'POST' and isinstance(body, dict) and 'refund_policy_accepted' not in body and _TICK_PATHS.match(re.sub(r'^https?://[^/]+', '', path).split('?')[0].replace('/api/v1', '', 1)):
            body = {**body, 'refund_policy_accepted': True}
        url = path if path.startswith('http') else BASE + path
        h = {'accept': 'application/json'}
        if body is not None:
            h['content-type'] = 'application/json'
        if self.token:
            h['authorization'] = f'Bearer {self.token}'
        if self.is_admin:
            h['x-admin-device'] = ADMIN_DEVICE_ID
            if ADMIN_GATE_TOKEN:
                h['x-admin-gate-token'] = ADMIN_GATE_TOKEN
        if idem and method in ('POST', 'PATCH', 'PUT', 'DELETE'):
            h['idempotency-key'] = f'live-{uuid.uuid4()}'
        h.update(headers or {})
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(url, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(r, timeout=60) as resp:
                raw, status, hdrs = resp.read(), resp.status, dict(resp.headers)
        except urllib.error.HTTPError as e:
            raw, status, hdrs = e.read(), e.code, dict(e.headers)
        if status == 429 and not getattr(self, '_retrying', False) and os.environ.get('NABD_LIVE_WAIT_429', '1') == '1':
            # Real per-IP throttles (e.g. send-otp 5/min). Wait out the window instead of faking IPs.
            self._retrying = True
            try:
                time.sleep(62)
                return self.req(method, path, body, headers, idem)
            finally:
                self._retrying = False
        txt = raw.decode('utf8', 'replace')
        try:
            parsed = json.loads(txt) if txt else None
        except ValueError:
            parsed = txt
        # Admission control (backend/src/common/admission.ts) answers a safe read with 503 server_busy / server_shedding_load + Retry-After
        # when the API is strained (the shared CI runner is). That is its documented contract: a client waits and asks again. Only GET/HEAD
        # are ever refused that way, so repeating them is safe; a bounded wait (the overload level calms after 30 s) and then the 503 is reported as is.
        if (status == 503 and method in ('GET', 'HEAD') and isinstance(parsed, dict)
                and parsed.get('message') in ('server_busy', 'server_shedding_load')):
            tries = getattr(self, '_busy_tries', 0)
            if tries < 12:
                self._busy_tries = tries + 1
                try:
                    time.sleep(min(10, max(1, int(parsed.get('retry_after_seconds') or 3))))
                    return self.req(method, path, body, headers, idem)
                finally:
                    self._busy_tries = 0 if tries == 0 else tries
        # Step-up (@StepUp() routes): the guard answers 403 step_up_required / step_up_invalid when the call
        # carries no (or a spent) single-use token. The real admin client (admin/src/lib/step-up.ts) performs
        # the passkey ceremony for the exact action and retries once with x-step-up-token; a gate client whose
        # account has an enrolled passkey does the same here. The guard refused before the handler ran, so the
        # retry is the first execution, with a fresh idempotency key. When the ceremony cannot complete, the
        # original refusal is returned untouched — a step that needs step-up then fails honestly.
        if (status == 403 and self.stepup_email and not getattr(self, '_stepup_retrying', False)
                and not getattr(self, '_in_stepup', False) and isinstance(parsed, dict)
                and (parsed.get('message') in ('step_up_required', 'step_up_invalid')
                     or parsed.get('code') in ('step_up_required', 'step_up_invalid'))):
            token = step_up_token(self, method, path)
            if token:
                self._stepup_retrying = True
                try:
                    return self.req(method, path, body, {**(headers or {}), 'x-step-up-token': token}, idem)
                finally:
                    self._stepup_retrying = False
        return Resp(status, parsed, hdrs)

    def get(self, p, **kw): return self.req('GET', p, **kw)
    def post(self, p, b=None, **kw): return self.req('POST', p, {} if b is None else b, **kw)
    def patch(self, p, b=None, **kw): return self.req('PATCH', p, {} if b is None else b, **kw)
    def put(self, p, b=None, **kw): return self.req('PUT', p, {} if b is None else b, **kw)
    def delete(self, p, **kw): return self.req('DELETE', p, **kw)


def mail_code(to, since, timeout=20):
    """6-digit code from the newest mail to `to` received after `since` (smtp_sink.py)."""
    end = time.time() + timeout
    while time.time() < end:
        if os.path.exists(MAIL):
            for line in reversed(open(MAIL, encoding='utf8').read().splitlines()):
                m = json.loads(line)
                if m['at'] >= since and any(to.lower() == t.lower() for t in m['to']):
                    c = re.search(r'(?<!\d)(\d{6})(?!\d)', m['subject'] + ' ' + m['body'])
                    if c:
                        return c.group(1)
        time.sleep(0.5)
    return None


def mail_to(to, since, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        if os.path.exists(MAIL):
            hits = [json.loads(l) for l in open(MAIL, encoding='utf8').read().splitlines()]
            hits = [m for m in hits if m['at'] >= since and any(to.lower() == t.lower() for t in m['to'])]
            if hits:
                return hits
        time.sleep(0.5)
    return []


def passkey_entry(email):
    """The enrolled software-authenticator record for a gate account (key file written by
    seed_passkey_db.js), or None when this run has none for the account."""
    try:
        with open(PASSKEY_FILE, encoding='utf8') as f:
            return (json.load(f).get('accounts') or {}).get((email or '').lower())
    except Exception:
        return None


def browser_passkey_entry(email):
    """The enrolled BROWSER record for a gate account (key file
    `browser_accounts`, seeded by seed_passkey_db.js next to the API
    record): a different credential id and keypair from passkey_entry,
    so the virtual authenticator's signature counter lives on its own
    server-side row and can never collide with the API ceremonies'."""
    try:
        with open(PASSKEY_FILE, encoding='utf8') as f:
            return (json.load(f).get('browser_accounts') or {}).get((email or '').lower())
    except Exception:
        return None


def webauthn_assertion(email, challenge):
    """One assertion from the gate account's enrolled authenticator (tools/live/webauthn_assert.js),
    as an AuthenticationResponseJSON dict — or None when the account has no usable credential here."""
    import subprocess
    if not challenge or not passkey_entry(email):
        return None
    try:
        out = subprocess.run(['node', os.path.join(_LIVE_DIR, 'webauthn_assert.js')],
                             input=json.dumps({'email': email, 'challenge': challenge}),
                             capture_output=True, text=True, timeout=30)
        if out.returncode == 0:
            return json.loads(out.stdout)
    except Exception:
        pass
    return None


def step_up_token(client, method, path):
    """The step-up ceremony of the real admin client (admin/src/lib/step-up.ts), server to server:
    assertion options for the signed-in admin, one assertion from the enrolled authenticator, then
    the single-use token bound to the exact action the guard recomputes from the request —
    `METHOD:/api/v1/<concrete path>` (query excluded). Returns the token, or None when any leg
    fails (no passkey, refused assertion): the caller then surfaces the guard's original refusal."""
    email = getattr(client, 'stepup_email', None)
    if not email:
        return None
    p = path
    if p.startswith('http'):
        p = urllib.parse.urlparse(p).path
    elif not p.startswith('/api/v1'):
        p = '/api/v1' + p
    action = f"{method}:{p.split('?')[0]}"
    client._in_stepup = True
    try:
        r = client.post('/auth/step-up/options', {})
        assertion = webauthn_assertion(email, r.get('challenge')) if r.ok else None
        if not assertion:
            return None
        r = client.post('/auth/step-up/issue', {'identifier': email, 'action': action, 'response': assertion})
        return r.get('token') if r.ok else None
    finally:
        client._in_stepup = False


def browser_passkey_authenticator(ctx, page, email):
    """Register the gate account's BROWSER passkey as a Chromium virtual authenticator (CDP
    WebAuthn), so the real browser login's passkey step completes against the browser
    credential seeded for this account. It is a DIFFERENT credential from the API
    ceremonies' (seed_passkey_db.js seeds one row per signer): each signer verifies
    against its own server-side counter row, so browser and API assertions can
    interleave freely — the v8 range split over a single shared credential could
    not survive that (the API assertions advanced the stored counter past the
    browser's range and the browser's step-up was refused as a suspected clone).
    The stored browser counter still jumps BROWSER_COUNTER_RANGE ahead at setup
    and the browser counts from the pre-jump value, because a fresh browser
    context re-adds the credential from the key file and its counter must keep
    increasing across runs. Returns False — a failed step, never a silent
    skip — when no browser credential is enrolled."""
    import base64
    entry = browser_passkey_entry(email)
    if not entry:
        step('browser passkey: enrolled browser credential present for the virtual authenticator', False,
             f'no browser passkey for {email} in {PASSKEY_FILE} (seed_passkey_db.js runs at gate setup)')
        return False
    try:
        with open(PASSKEY_FILE, encoding='utf8') as f:
            data = json.load(f)
        data.setdefault('browser_accounts', {})
        acct = data['browser_accounts'][email.lower()]
        start = int(acct.get('counter') or 0)
        acct['counter'] = start + BROWSER_COUNTER_RANGE
        tmp = PASSKEY_FILE + '.tmp'
        with open(tmp, 'w', encoding='utf8') as f:
            json.dump(data, f)
        os.replace(tmp, PASSKEY_FILE)
        os.chmod(PASSKEY_FILE, 0o600)
    except Exception as e:
        step('browser passkey: counter range reserved for the virtual authenticator', False, str(e))
        return False
    def _std_b64(b64url):
        # The key file stores base64url (webauthn_authenticator.js's format);
        # Chrome's WebAuthn.addCredential validates STANDARD base64 and rejects
        # '-'/'_' outright ("Invalid parameters") — a random key file contains
        # one with near-certainty, which is why the browser journeys crashed at
        # this call in CI. Convert before handing the credential over.
        raw = base64.urlsafe_b64decode(b64url + '=' * (-len(b64url) % 4))
        return base64.b64encode(raw).decode()
    credential = {
        'credentialId': _std_b64(entry['credential_id']),
        'isResidentCredential': True,
        'rpId': os.environ.get('WEBAUTHN_RP_ID') or os.environ.get('PASSKEY_RP_ID') or 'nabd.plus',
        'privateKey': _std_b64(entry['private_key']),
        'signCount': start,
    }
    if entry.get('user_id'):
        credential['userHandle'] = base64.b64encode(str(entry['user_id']).encode()).decode()
    cdp = ctx.new_cdp_session(page)
    cdp.send('WebAuthn.enable')
    v = cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
        'protocol': 'ctap2', 'transport': 'internal', 'hasResidentKey': True,
        'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True,
    }})
    cdp.send('WebAuthn.addCredential', {'authenticatorId': v['authenticatorId'], 'credential': credential})
    step('browser passkey: virtual authenticator holds the enrolled credential', True, '')
    return True


def uniq(prefix='u'):
    return f'{prefix}{int(time.time() * 1000) % 10**9}{uuid.uuid4().hex[:4]}'


def phone():
    return '+9665' + str(int(time.time() * 1000))[-8:]


def summary(path=None):
    fails = [r for r in RESULTS if not r['ok']]
    for secs, name in sorted(SLOW, reverse=True)[:5]:
        print(f'  SLOW {secs:.0f}s before: {name[:120]}')
    print(f'\n##### {len(RESULTS) - len(fails)}/{len(RESULTS)} steps passed, {len(fails)} failed')
    for r in fails:
        print(f"  FAIL [{r['journey']}] {r['step']}: {r['detail'][:300]}")
    if path:
        json.dump(RESULTS, open(path, 'w'), ensure_ascii=False, indent=1)
    return len(fails)


class WebClient(Client):
    """Browser-like client for a Next.js BFF (patient-web /api/*, admin /api/admin/*): keeps cookies,
    sends JSON, and adds an idempotency key only when the page itself would (explicit headers)."""

    def __init__(self, base, label='web'):
        import http.cookiejar
        super().__init__(None, label)
        self.base = base.rstrip('/')
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, method, path, body=None, headers=None, idem=False):
        url = path if path.startswith('http') else self.base + path
        h = {'accept': 'application/json', 'origin': self.base}
        if body is not None:
            h['content-type'] = 'application/json'
        if idem and method in ('POST', 'PATCH', 'PUT', 'DELETE'):
            h['idempotency-key'] = f'web-{uuid.uuid4()}'
        h.update(headers or {})
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(url, data=data, method=method, headers=h)
        try:
            with self.opener.open(r, timeout=60) as resp:
                raw, status, hdrs = resp.read(), resp.status, dict(resp.headers)
        except urllib.error.HTTPError as e:
            raw, status, hdrs = e.read(), e.code, dict(e.headers)
        if status == 429 and not getattr(self, '_retrying', False) and os.environ.get('NABD_LIVE_WAIT_429', '1') == '1':
            # Same as Client.req: the BFF's sign-in reaches the per-IP login throttle (every journey signs in from this
            # one machine); wait the window out once instead of failing the journey.
            self._retrying = True
            try:
                time.sleep(62)
                return self.req(method, path, body, headers, idem)
            finally:
                self._retrying = False
        for c in self.jar:  # production cookies are Secure; the local run is plain http on localhost
            c.secure = False
        txt = raw.decode('utf8', 'replace')
        try:
            parsed = json.loads(txt) if txt else None
        except ValueError:
            parsed = txt
        return Resp(status, parsed, hdrs)

    def cookie(self, name):
        return next((c.value for c in self.jar if c.name == name), None)


def web_step_up_token(client, method, bff_path):
    """The step-up ceremony of the real admin client, driven through the BFF
    (admin/src/lib/step-up.ts): assertion options and issue are BFF routes
    (/api/admin/auth/step-up/*, proxied 1:1 to /api/v1/auth/step-up/*), and the
    token is bound to the action stepUpAction computes from the BFF path —
    `METHOD:/api/v1/<rest after /api/admin/>`, segments re-encoded, query
    excluded. Returns the token, or None when any leg fails (no passkey,
    refused assertion): the caller then surfaces the guard's original refusal."""
    email = getattr(client, 'stepup_email', None)
    if not email:
        return None
    rest = bff_path.split('?')[0]
    if rest.startswith('/api/admin/'):
        rest = rest[len('/api/admin/'):]
    rest = '/'.join(urllib.parse.quote(urllib.parse.unquote(seg), safe="-_.!~*'()") for seg in rest.split('/'))
    action = f"{method.upper()}:/api/v1/{rest}"
    client._in_stepup = True
    try:
        r = client.post('/api/admin/auth/step-up/options', {})
        assertion = webauthn_assertion(email, r.get('challenge')) if r.ok else None
        if not assertion:
            return None
        r = client.post('/api/admin/auth/step-up/issue', {'identifier': email, 'action': action, 'response': assertion})
        return r.get('token') if r.ok else None
    finally:
        client._in_stepup = False


class AdminWeb(WebClient):
    """admin/src/utils/api.ts: fetchWithAdminGuard -> /api/admin/<path>, x-admin-csrf on writes."""

    def req(self, method, path, body=None, headers=None, idem=False):
        h = dict(headers or {})
        if method in ('POST', 'PUT', 'PATCH', 'DELETE') and self.cookie('admin_csrf'):
            h['x-admin-csrf'] = urllib.parse.unquote(self.cookie('admin_csrf'))
        # same normalisation as admin/src/utils/api.ts toAdminProxyUrl
        if path.startswith('/api/v1/admin/'):
            path = '/api/admin/' + path[len('/api/v1/admin/'):]
        elif path.startswith('/admin/'):
            path = '/api/admin/' + path[len('/admin/'):]
        elif not path.startswith('/api/') and not path.startswith('http'):
            path = '/api/admin' + path
        r = super().req(method, path, body, h, idem)
        # Step-up (@StepUp() routes): the real admin client answers the guard's
        # 403 step_up_required / step_up_invalid with the passkey ceremony for the
        # exact action (admin/src/lib/step-up.ts) and retries once with
        # x-step-up-token; a gate panel session whose account has an enrolled
        # passkey does the same here. WebClient.req carries no such retry of its
        # own, so without this every @StepUp() call through the panel session —
        # the client the journeys drive for admin operations — surfaced the
        # refusal untouched. The guard refused before the handler ran, so the
        # retry is the first execution. When the ceremony cannot complete, the
        # original refusal is returned untouched.
        if (r.status == 403 and self.stepup_email and not getattr(self, '_stepup_retrying', False)
                and not getattr(self, '_in_stepup', False) and isinstance(r.body, dict)
                and (r.body.get('message') in ('step_up_required', 'step_up_invalid')
                     or r.body.get('code') in ('step_up_required', 'step_up_invalid'))):
            token = web_step_up_token(self, method, path)
            if token:
                self._stepup_retrying = True
                try:
                    return self.req(method, path, body, {**(headers or {}), 'x-step-up-token': token}, idem)
                finally:
                    self._stepup_retrying = False
        return r


def web_login(ctx, base, identifier, password, path='/api/auth/login'):
    """A browser sign-in through a website's BFF (a Playwright request context, so the cookies land in the browser).
    Like Client.req, a 429 from the per-IP login throttle (every journey signs in from this one machine) is waited out
    once instead of failing the journey."""
    url = base.rstrip('/') + path
    r = ctx.request.post(url, data={'identifier': identifier, 'password': password})
    if r.status == 429 and os.environ.get('NABD_LIVE_WAIT_429', '1') == '1':
        time.sleep(62)
        r = ctx.request.post(url, data={'identifier': identifier, 'password': password})
    return r
