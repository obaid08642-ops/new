import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import live_proof_check as lp  # noqa: E402

GOOD = {
    "/robots.txt": (200, b"User-agent: *\nSitemap: https://x/sitemap.xml\n"),
    "/sitemap.xml": (200, b'<?xml version="1.0"?><urlset></urlset>'),
    "/.well-known/apple-app-site-association": (
        200, json.dumps({"applinks": {"details": [{"appID": "T.app"}]}}).encode()),
    "/.well-known/assetlinks.json": (
        200, json.dumps([{"relation": ["delegate_permission/common.handle_all_urls"],
                           "target": {"namespace": "android_app"}}]).encode()),
}


def fetcher_for(mapping):
    def fetch(url, timeout):
        for path, reply in mapping.items():
            if url.endswith(path):
                if isinstance(reply, Exception):
                    raise reply
                return reply
        return 404, b""
    return fetch


class LiveProofCheckTest(unittest.TestCase):
    def test_all_good_passes(self):
        results = lp.check("https://example.invalid",
                           fetcher=fetcher_for(GOOD))
        self.assertEqual([r["verdict"] for r in results], ["PASS"] * 4)

    def test_robots_without_sitemap_fails(self):
        bad = dict(GOOD, **{"/robots.txt": (200, b"User-agent: *\n")})
        results = lp.check("https://example.invalid",
                           fetcher=fetcher_for(bad))
        self.assertEqual(results[0]["verdict"], "FAIL")

    def test_wellknown_503_fails_by_default(self):
        bad = dict(GOOD, **{
            "/.well-known/apple-app-site-association": (503, b""),
            "/.well-known/assetlinks.json": (503, b"")})
        results = lp.check("https://example.invalid",
                           fetcher=fetcher_for(bad))
        self.assertEqual([r["verdict"] for r in results[2:]],
                         ["FAIL", "FAIL"])

    def test_wellknown_503_expected_only_when_allowed(self):
        bad = dict(GOOD, **{
            "/.well-known/apple-app-site-association": (503, b""),
            "/.well-known/assetlinks.json": (503, b"")})
        results = lp.check("https://example.invalid",
                           allow_503_wellknown=True,
                           fetcher=fetcher_for(bad))
        self.assertEqual([r["verdict"] for r in results[2:]],
                         ["EXPECTED-503", "EXPECTED-503"])

    def test_empty_aasa_details_fails(self):
        ok, _ = lp.validate("aasa", 200,
                            b'{"applinks": {"details": []}}')
        self.assertFalse(ok)

    def test_fetch_error_is_fail_not_pass(self):
        bad = dict(GOOD, **{"/sitemap.xml": TimeoutError()})
        results = lp.check("https://example.invalid",
                           fetcher=fetcher_for(bad))
        self.assertEqual(results[1]["verdict"], "FAIL")
        self.assertIsNone(results[1]["status"])


if __name__ == "__main__":
    unittest.main()
