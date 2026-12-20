#!/usr/bin/env python3
"""appendix_evidence_scan: finds named patterns, skips node_modules, bad root exits 2."""
import importlib.util, os, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("scan", os.path.join(HERE, "..", "appendix_evidence_scan.py"))
scan = importlib.util.module_from_spec(spec); spec.loader.exec_module(scan)
class T(unittest.TestCase):
    def test_finds_and_skips(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "a.md"), "w").write("APPLE_TEAM_ID and licence_no\n")
            os.makedirs(os.path.join(d, "node_modules"))
            open(os.path.join(d, "node_modules", "b.md"), "w").write("APPLE_TEAM_ID\n")
            out = scan.scan(d)
            self.assertEqual(out["team_id_present"]["count"], 1)
            self.assertEqual(out["insurance_licence_no"]["count"], 1)
    def test_bad_root(self):
        self.assertEqual(scan.main(["--root", "/nonexistent-xyz"]), 2)
if __name__ == "__main__":
    unittest.main()
