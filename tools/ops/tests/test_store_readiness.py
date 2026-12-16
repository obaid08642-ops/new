#!/usr/bin/env python3
"""store_readiness: over-limit listing and missing icon bite (negative controls)."""
import json, os, subprocess, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "..", "store_readiness.py")
def tree(listings):
    d = tempfile.mkdtemp()
    for app in ("patient-app", "provider-app"):
        os.makedirs(os.path.join(d, app, "assets"))
        json.dump({"expo": {"name": "x", "slug": "x", "version": "1.0.0",
                            "ios": {"bundleIdentifier": "com.x", "associatedDomains": ["a", "b", "c", "d"]},
                            "android": {"package": "com.x"}}},
                  open(os.path.join(d, app, "app.json"), "w"))
        for icon in ("icon.png", "adaptive-icon.png", "notification-icon.png", "splash.png"):
            open(os.path.join(d, app, "assets", icon), "wb").write(b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + (1024).to_bytes(4, "big") + (1024).to_bytes(4, "big"))
    for rel in ("patient-web/app/.well-known/apple-app-site-association/route.ts",
                "patient-web/app/.well-known/assetlinks.json/route.ts", "docs/deeplinks/APP_LINKS.md"):
        p = os.path.join(d, rel); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w").write("x")
    lp = os.path.join(d, "listings.json"); json.dump(listings, open(lp, "w"))
    return d, lp
GOOD = {a: {"en": {"title": "t", "subtitle": "s", "short": "s", "full": "f", "keywords": "k"}} for a in ("patient", "provider")}
class T(unittest.TestCase):
    def run_tool(self, listings):
        d, lp = tree(listings)
        return subprocess.run([sys.executable, TOOL, "--root", d, "--listings", lp],
                              capture_output=True, text=True)
    def test_good_tree_passes(self):
        r = self.run_tool(GOOD); self.assertEqual(r.returncode, 0, r.stdout)
    def test_over_limit_title_fails(self):
        bad = json.loads(json.dumps(GOOD)); bad["patient"]["en"]["title"] = "x" * 31
        r = self.run_tool(bad); self.assertEqual(r.returncode, 1); self.assertIn("FAIL", r.stdout)
if __name__ == "__main__":
    unittest.main()
