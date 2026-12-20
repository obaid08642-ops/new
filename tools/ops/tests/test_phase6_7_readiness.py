import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import phase6_7_readiness as p67  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))

GOOD = {
    "patient-web/app/robots.txt/route.ts": "Sitemap: https://example.invalid/sitemap.xml\n",
    "patient-web/app/sitemap.xml/route.ts": "export {}\n",
    "tools/seo/verify-discovery.mjs": "// verify\n",
    "patient-web/app/.well-known/apple-app-site-association/route.ts":
        "process.env.APPLE_TEAM_ID; status 503\n",
    "patient-web/app/.well-known/assetlinks.json/route.ts":
        "process.env.ANDROID_SHA256_FINGERPRINT; status: 503\n",
    "provider-app/app.json": '{ "expo": { "name": "Nabd Doctor" } }\n',
    "patient-app/perf/bundle-budget.json": '{ "android_bundle_bytes": 15393070 }\n',
}


def make_tree(overrides=None):
    tmp = tempfile.mkdtemp()
    files = dict(GOOD)
    files.update(overrides or {})
    for rel, body in files.items():
        path = os.path.join(tmp, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(body)
    return tmp


def failures(root):
    return [(item, name) for item, name, ok, _ in p67.checks(root) if not ok]


class Phase67ReadinessTest(unittest.TestCase):
    def test_real_repo_passes(self):
        self.assertEqual(failures(REPO), [])
        self.assertEqual(p67.main(["--root", REPO]), 0)

    def test_fake_good_tree_passes(self):
        self.assertEqual(failures(make_tree()), [])

    def test_aasa_fail_open_bites(self):
        root = make_tree({"patient-web/app/.well-known/apple-app-site-association/route.ts":
                          "process.env.APPLE_TEAM_ID; status 200\n"})
        self.assertIn(57, [i for i, _ in failures(root)])

    def test_bundle_budget_raised_bites(self):
        root = make_tree({"patient-app/perf/bundle-budget.json":
                          '{ "android_bundle_bytes": 16000000 }\n'})
        self.assertIn(62, [i for i, _ in failures(root)])

    def test_robots_without_sitemap_bites(self):
        root = make_tree({"patient-web/app/robots.txt/route.ts": "User-agent: *\n"})
        self.assertIn(54, [i for i, _ in failures(root)])


if __name__ == "__main__":
    unittest.main()
