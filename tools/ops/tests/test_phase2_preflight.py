"""tools/ops/phase2_preflight.py: green on this repo, and it BITES — an
armed backfill task, a raw parseInt trust-proxy, cluster unpinned, staging
pointing at the production env, or an over-tripwire derived.json each fail
by name. Static and secret-free: fixtures are tiny fake trees."""
import importlib.util
import os
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
spec = importlib.util.spec_from_file_location(
    "phase2_preflight", os.path.join(HERE, "..", "phase2_preflight.py"))
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)

FILES = [
    "tools/ops/tasks/98u-market-id-backfill.sh",
    "tools/ops/tasks/98v-catalogue-registration-backfill.sh",
    "tools/ops/tasks/96v-index-usage.sh",
    "backend/src/config/env.validation.ts",
    "backend/src/main.ts",
    "backend/src/common/client-ip.ts",
    "backend/src/common/cluster-config.ts",
    "deploy/scripts/deploy.sh",
    "deploy/docker-compose.production.yml",
    "deploy/docker-compose.staging.yml",
    "patient-web/lib/seo/keywords/derived.json",
]


def fake_tree(mutate=None):
    root = tempfile.mkdtemp()
    for rel in FILES:
        dst = os.path.join(root, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(os.path.join(REPO, rel), dst)
    if mutate:
        mutate(root)
    return root


def failures(root):
    return [name for _i, name, ok, _d in preflight.checks(root) if not ok]


def rewrite(root, rel, old, new):
    path = os.path.join(root, rel)
    with open(path) as fh:
        src = fh.read()
    assert old in src, rel
    with open(path, "w") as fh:
        fh.write(src.replace(old, new, 1))


class Phase2Preflight(unittest.TestCase):
    def test_green_on_this_repo(self):
        self.assertEqual(failures(REPO), [])
        self.assertEqual(preflight.main(["--root", REPO]), 0)

    def test_armed_backfill_task_fails(self):
        root = fake_tree(lambda r: rewrite(
            r, "tools/ops/tasks/98u-market-id-backfill.sh", 'APPLY=""', 'APPLY="yes"'))
        self.assertTrue(any("98u" in f for f in failures(root)))

    def test_raw_parseint_trust_proxy_fails(self):
        root = fake_tree(lambda r: rewrite(
            r, "backend/src/main.ts", "parseTrustProxyHops(process.env.TRUST_PROXY_HOPS)",
            "Number.parseInt(process.env.TRUST_PROXY_HOPS || '2', 10)"))
        self.assertTrue(any("trust-proxy" in f for f in failures(root)))

    def test_cluster_unpinned_fails(self):
        def mutate(r):
            rewrite(r, "deploy/docker-compose.production.yml",
                    'CLUSTER_MODE: "false"', 'CLUSTER_MODE: "true"')
            rewrite(r, "deploy/docker-compose.production.yml",
                    'CLUSTER_MODE: "false"', 'CLUSTER_MODE: "true"')
        self.assertTrue(any("CLUSTER_MODE" in f for f in failures(fake_tree(mutate))))

    def test_staging_on_production_env_fails(self):
        root = fake_tree(lambda r: rewrite(
            r, "deploy/docker-compose.staging.yml",
            "!override [.env.staging]", "!override [.env.production]"))
        self.assertTrue(any("staging" in f for f in failures(root)))

    def test_derived_over_tripwire_fails(self):
        def mutate(r):
            with open(os.path.join(r, "patient-web/lib/seo/keywords/derived.json"), "wb") as fh:
                fh.truncate(preflight.DERIVED_TRIPWIRE_BYTES + 1)
        self.assertTrue(any("derived" in f for f in failures(fake_tree(mutate))))


if __name__ == "__main__":
    unittest.main()
