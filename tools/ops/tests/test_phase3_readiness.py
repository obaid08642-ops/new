"""tools/ops/phase3_readiness.py: green on this repo, and it BITES — an EG
market flipped live in the seed, an insurance coverage guarantee, or an
unconditional Cloudflare-country trust each fail by name. Static and
secret-free: fixtures are tiny fake trees copied from this repo."""
import importlib.util
import os
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
spec = importlib.util.spec_from_file_location(
    "phase3_readiness", os.path.join(HERE, "..", "phase3_readiness.py"))
readiness = importlib.util.module_from_spec(spec)
spec.loader.exec_module(readiness)

FILES = [
    "backend/src/modules/markets/eg-market.seed.ts",
    "backend/src/common/insurance-display.ts",
    "backend/src/common/licence-review.ts",
    "backend/src/modules/markets/market-resolution.ts",
    "backend/src/modules/medicines/medicines.dto.ts",
    "patient-web/lib/legal/embedded-policies.ts",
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
    return [name for _item, name, ok, _d in readiness.checks(root) if not ok]


def rewrite(root, rel, old, new):
    path = os.path.join(root, rel)
    with open(path, encoding="utf-8") as fh:
        src = fh.read()
    assert old in src, rel
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(src.replace(old, new))


class Phase3ReadinessTest(unittest.TestCase):
    def test_green_on_this_repo(self):
        self.assertEqual(failures(REPO), [])

    def test_green_on_fake_tree(self):
        self.assertEqual(failures(fake_tree()), [])

    def test_eg_flipped_live_bites(self):
        root = fake_tree(lambda r: rewrite(
            r, FILES[0], "status: 'draft'", "status: 'live'"))
        self.assertTrue(any("draft" in n for n in failures(root)))

    def test_insurance_guarantee_bites(self):
        root = fake_tree(lambda r: rewrite(
            r, FILES[1], "coverage_guaranteed: false",
            "coverage_guaranteed: true"))
        self.assertTrue(any("insurance" in n for n in failures(root)))

    def test_unconditional_cf_trust_bites(self):
        root = fake_tree(lambda r: rewrite(
            r, FILES[3], "TRUST_CF_IP_COUNTRY !== 'yes'",
            "TRUST_CF_IP_COUNTRY === 'never'"))
        self.assertTrue(any("TRUST_CF" in n for n in failures(root)))

    def test_missing_licence_review_bites(self):
        root = fake_tree(lambda r: os.remove(os.path.join(r, FILES[2])))
        self.assertTrue(any("licence-review" in n for n in failures(root)))


if __name__ == "__main__":
    unittest.main()
