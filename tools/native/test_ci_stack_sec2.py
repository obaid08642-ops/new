"""ci_stack.sh must seed the native-E2E admin accounts under SEC-2 (no fallback passwords).

Run: python3 -m unittest tools/native/test_ci_stack_sec2.py

seed_admin.js throws unless LIVE_ADMIN_PASSWORD / LIVE_OWNER_PASSWORD are exported, and
native-e2e.yml sets neither (the seed call is hidden inside ci_stack.sh — the same latent
failure scale-rehearsal/run.sh had until #3076). ci_stack.sh therefore generates ephemeral
per-run values when unset, masks them in CI, and appends generated values to $GITHUB_ENV so
later workflow steps (tools/native/seed.py -> j_admin.login()) sign in with the seeded
password. Caller-supplied values are preserved and never widened into $GITHUB_ENV.

These tests extract the marked SEC-2 block from ci_stack.sh and execute it for real; they
never print a generated value (only its shape is asserted).
"""
import os
import re
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
CI_STACK = os.path.join(HERE, 'ci_stack.sh')


def sec2_block():
    with open(CI_STACK) as f:
        src = f.read()
    m = re.search(r'# SEC-2-BEGIN.*?\n(.*?)# SEC-2-END', src, re.S)
    assert m, 'SEC-2 block markers missing from ci_stack.sh'
    return src, m.group(1)


def run_block(extra_env):
    """Execute the SEC-2 block; return (admin, owner, github_env_text, stdout)."""
    _, block = sec2_block()
    with tempfile.TemporaryDirectory() as td:
        gh_env = os.path.join(td, 'github_env')
        env = {'PATH': os.environ['PATH'], 'GITHUB_ENV': gh_env}
        env.update(extra_env)
        script = (
            'set -euo pipefail\n' + block +
            # report shape only, never the values themselves
            'echo "admin_len=${#LIVE_ADMIN_PASSWORD} owner_len=${#LIVE_OWNER_PASSWORD}"\n'
            '[ "$LIVE_ADMIN_PASSWORD" != "$LIVE_OWNER_PASSWORD" ] && echo distinct=yes\n'
            'case "$LIVE_ADMIN_PASSWORD" in *[!0-9a-f]*) echo admin_hex=no;; *) echo admin_hex=yes;; esac\n'
            'case "$LIVE_OWNER_PASSWORD" in *[!0-9a-f]*) echo owner_hex=no;; *) echo owner_hex=yes;; esac\n'
            # exact-match probe for caller preservation, without printing the value
            '[ "${LIVE_ADMIN_PASSWORD}" = "${EXPECT_ADMIN:-}" ] && echo admin_preserved=yes || echo admin_preserved=no\n'
        )
        out = subprocess.run(['bash', '-c', script], env=env,
                             capture_output=True, text=True, timeout=30)
        assert out.returncode == 0, out.stderr
        gh = open(gh_env).read() if os.path.exists(gh_env) else ''
        return out.stdout, gh


class CiStackSec2(unittest.TestCase):
    def test_block_precedes_seed_and_no_hardcoded_password(self):
        src, _ = sec2_block()
        self.assertLess(src.index('# SEC-2-BEGIN'), src.index('seed_admin.js'))
        # no committed fallback: neither variable is assigned a literal value
        self.assertIsNone(re.search(r'LIVE_(ADMIN|OWNER)_PASSWORD=[^\s$"\']', src))

    def test_generates_distinct_ephemeral_values_when_unset(self):
        stdout, gh = run_block({'GITHUB_ACTIONS': 'true'})
        self.assertIn('admin_len=48 owner_len=48', stdout)  # openssl rand -hex 24
        self.assertIn('distinct=yes', stdout)
        self.assertIn('admin_hex=yes', stdout)
        self.assertIn('owner_hex=yes', stdout)
        # both generated values handed to later workflow steps, masked in the log
        self.assertEqual(stdout.count('::add-mask::'), 2)
        self.assertRegex(gh, r'(?m)^LIVE_ADMIN_PASSWORD=[0-9a-f]{48}$')
        self.assertRegex(gh, r'(?m)^LIVE_OWNER_PASSWORD=[0-9a-f]{48}$')
        # the masked values are the same ones written to GITHUB_ENV
        for line in gh.strip().splitlines():
            self.assertIn('::add-mask::' + line.split('=', 1)[1], stdout)

    def test_caller_values_preserved_and_not_widened(self):
        stdout, gh = run_block({
            'GITHUB_ACTIONS': 'true',
            'LIVE_ADMIN_PASSWORD': 'caller-admin-value',
            'LIVE_OWNER_PASSWORD': 'caller-owner-value',
            'EXPECT_ADMIN': 'caller-admin-value',
        })
        self.assertIn('admin_preserved=yes', stdout)
        self.assertIn('admin_len=18 owner_len=18', stdout)
        self.assertNotIn('::add-mask::', stdout)
        self.assertEqual(gh, '')

    def test_no_github_env_write_outside_actions(self):
        stdout, gh = run_block({})  # local run: generate + export only
        self.assertIn('admin_len=48 owner_len=48', stdout)
        self.assertNotIn('::add-mask::', stdout)
        self.assertEqual(gh, '')


if __name__ == '__main__':
    unittest.main()
