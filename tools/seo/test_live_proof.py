#!/usr/bin/env python3
"""live_proof.py harness test: self-test fixture + MANUAL items never PASS."""
import importlib.util, os, subprocess, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("live_proof", os.path.join(HERE, "live_proof.py"))
lp = importlib.util.module_from_spec(spec); spec.loader.exec_module(lp)
class T(unittest.TestCase):
    def test_self_test_passes(self):
        self.assertEqual(lp.self_test(), 0)
    def test_refuses_non_https_base(self):
        r = subprocess.run([sys.executable, os.path.join(HERE, "live_proof.py"),
                            "--base", "http://127.0.0.1:9"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)
        self.assertIn("REFUSED", r.stdout)
if __name__ == "__main__":
    unittest.main()
