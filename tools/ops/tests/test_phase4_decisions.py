import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import phase4_decisions as p4  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))

GOOD = {
    "patient-web/lib/seo/public-indexable.ts": "const PUBLIC_INDEXABLE = /doctors/;\n",
    "backend/src/modules/markets/eg-market.seed.ts": "status: 'draft',\n",
    "backend/src/modules/ratings/ratings.module.ts": "await this.killSwitches?.assertOn('reviews_enabled');\n",
    "backend/src/modules/auth/auth.controller.ts": "@Post('convert-guest')\n",
    "backend/src/modules/auth/otp-channel.ts": "// otp_no_channel; empty until a provider is contracted\n",
    "backend/src/modules/ai-commerce/ai-commerce.controller.ts":
        "throw new GoneException('ai_checkout_session_not_available_use_mcp_ordering_tools');\n",
    "provider-app/app.json": '{ "expo": { "name": "Nabd Doctor" } }\n',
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
    return [(item, name) for item, name, ok, _ in p4.checks(root) if not ok]


class Phase4DecisionsTest(unittest.TestCase):
    def test_real_repo_passes(self):
        self.assertEqual(failures(REPO), [])
        self.assertEqual(p4.main(["--root", REPO]), 0)

    def test_fake_good_tree_passes(self):
        self.assertEqual(failures(make_tree()), [])

    def test_insurer_pages_indexable_bites(self):
        root = make_tree({"patient-web/lib/seo/public-indexable.ts": "insurers(?:/[^/]+)?\n"})
        self.assertIn(44, [i for i, _ in failures(root)])

    def test_eg_flipped_live_bites(self):
        root = make_tree({"backend/src/modules/markets/eg-market.seed.ts": "status: 'live',\n"})
        self.assertIn(45, [i for i, _ in failures(root)])

    def test_ratings_ungated_bites(self):
        root = make_tree({"backend/src/modules/ratings/ratings.module.ts": "// always on\n"})
        self.assertIn(45, [i for i, _ in failures(root)])

    def test_whatsapp_channel_not_fail_closed_bites(self):
        root = make_tree({"backend/src/modules/auth/otp-channel.ts": "// always sends\n"})
        self.assertIn(46, [i for i, _ in failures(root)])

    def test_fake_payment_link_bites(self):
        root = make_tree({"backend/src/modules/ai-commerce/ai-commerce.controller.ts":
                          "return { checkout_url: 'https://example.invalid/pay' };\n"})
        self.assertIn(47, [i for i, _ in failures(root)])

    def test_provider_renamed_bites(self):
        root = make_tree({"provider-app/app.json": '{ "expo": { "name": "Other" } }\n'})
        self.assertIn(48, [i for i, _ in failures(root)])


if __name__ == "__main__":
    unittest.main()
