import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import phase8_9_readiness as p89  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))

GOOD = {
    "tools/perf/api_load.py": "res = {'p50': 1, 'p95': 2, 'p99': 3, 'rps': 4}\n",
    "backend/src/modules/maternity/pregnancy-weeks.service.ts":
        "export const FIRST_WEEK = 1;\nexport const LAST_WEEK = 42;\nimage_url\n",
    "patient-app/app/maternity/pregnancy-tracker.tsx":
        "return <Redirect href=\"/maternity/hub\" />;\n",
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
    return [(item, name) for item, name, ok, _ in p89.checks(root) if not ok]


class Phase89ReadinessTest(unittest.TestCase):
    def test_real_repo_passes(self):
        self.assertEqual(failures(REPO), [])
        self.assertEqual(p89.main(["--root", REPO]), 0)

    def test_fake_good_tree_passes(self):
        self.assertEqual(failures(make_tree()), [])

    def test_week_range_shrunk_bites(self):
        root = make_tree({"backend/src/modules/maternity/pregnancy-weeks.service.ts":
                          "export const FIRST_WEEK = 1;\nexport const LAST_WEEK = 40;\nimage_url\n"})
        self.assertIn(69, [i for i, _ in failures(root)])

    def test_load_harness_without_rps_bites(self):
        root = make_tree({"tools/perf/api_load.py": "res = {'p95': 2}\n"})
        self.assertIn(67, [i for i, _ in failures(root)])

    def test_tracker_inventing_estimates_bites(self):
        root = make_tree({"patient-app/app/maternity/pregnancy-tracker.tsx":
                          "export default function T() { return null; }\n"})
        self.assertIn(70, [i for i, _ in failures(root)])


if __name__ == "__main__":
    unittest.main()
