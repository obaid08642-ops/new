"""Tests for tools/ops/deploy_preflight.py (synthetic fixtures only,
no real secret values anywhere)."""
import importlib.util
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC = importlib.util.spec_from_file_location(
    "deploy_preflight", os.path.join(HERE, "..", "deploy_preflight.py"))
dp = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(dp)

GOOD_ENV = {k: "synthetic-value-123" for k in dp.REQUIRED_ENV}
GOOD_ENV.update({
    "NODE_ENV": "production",
    "ADMIN_PASSKEY_EMAIL": "admin@example.invalid",
    "SCHEDULER": "off",
    "TRUST_PROXY_HOPS": "2",
})


def make_root(tmp, collections=106, nginx_extra=""):
    os.makedirs(os.path.join(tmp, "tools/ops/tasks"), exist_ok=True)
    os.makedirs(os.path.join(tmp, "backend/src/modules/markets"), exist_ok=True)
    os.makedirs(os.path.join(tmp, "deploy/nginx/conf.d"), exist_ok=True)
    for name in ("98u-market-id-backfill.sh",
                 "98v-catalogue-registration-backfill.sh"):
        with open(os.path.join(tmp, "tools/ops/tasks", name), "w") as fh:
            fh.write('#!/bin/bash\nAPPLY=""\nCONFIRM=""\n# kind=medicine\n')
    cols = ", ".join(f"'c{i}'" for i in range(collections))
    with open(os.path.join(
            tmp, "backend/src/modules/markets/market-backfill.ts"), "w") as fh:
        fh.write(f"export const MARKET_BACKFILL_COLLECTIONS = [{cols}];\n")
    with open(os.path.join(tmp, "deploy/nginx/conf.d/app.conf"), "w") as fh:
        fh.write("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n"
                 + nginx_extra)
    return tmp


def levels(rep):
    return [r[0] for r in rep.rows]


class DeployPreflightTest(unittest.TestCase):
    def test_good_fixture_has_no_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            rep = dp.run(make_root(tmp), dict(GOOD_ENV), workers=2)
            self.assertNotIn("FAIL", levels(rep))

    def test_missing_and_placeholder_env_fail_without_printing_values(self):
        env = dict(GOOD_ENV)
        del env["JWT_SECRET"]
        env["REDIS_PASSWORD"] = "changeme"
        with tempfile.TemporaryDirectory() as tmp:
            rep = dp.run(make_root(tmp), env)
            msgs = " ".join(r[2] for r in rep.rows)
            self.assertIn("FAIL", levels(rep))
            self.assertNotIn("synthetic-value-123", msgs)

    def test_scheduler_must_be_off_for_extra_workers(self):
        env = dict(GOOD_ENV, SCHEDULER="on")
        with tempfile.TemporaryDirectory() as tmp:
            rep = dp.run(make_root(tmp), env, workers=3)
            self.assertTrue(any(r[0] == "FAIL" and r[1] == "scheduler"
                                for r in rep.rows))

    def test_trust_proxy_bound_and_cf_country_guard(self):
        env = dict(GOOD_ENV, TRUST_PROXY_HOPS="9",
                   TRUST_CF_IP_COUNTRY="true")
        with tempfile.TemporaryDirectory() as tmp:
            rep = dp.run(make_root(tmp), env)
            fails = [r for r in rep.rows if r[0] == "FAIL" and r[1] == "proxy"]
            self.assertEqual(len(fails), 2)
            rep2 = dp.run(make_root(tmp),
                          dict(GOOD_ENV, TRUST_CF_IP_COUNTRY="true"),
                          origin_locked=True)
            self.assertFalse(any(r[0] == "FAIL" and r[1] == "proxy"
                                 for r in rep2.rows))

    def test_backfill_collection_count_and_nginx_spoof_guard(self):
        with tempfile.TemporaryDirectory() as tmp:
            rep = dp.run(make_root(tmp, collections=105,
                                   nginx_extra="set_real_ip_from 0.0.0.0/0;\n"),
                         dict(GOOD_ENV))
            self.assertTrue(any(r[0] == "FAIL" and r[1] == "backfill"
                                for r in rep.rows))
            self.assertTrue(any(r[0] == "FAIL" and r[1] == "nginx"
                                for r in rep.rows))

    def test_parse_env_ignores_comments(self):
        env = dp.parse_env("# comment\nA=1\nB = \"two\"\n\nC=\n")
        self.assertEqual(env, {"A": "1", "B": "two", "C": ""})


if __name__ == "__main__":
    unittest.main()
