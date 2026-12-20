import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import phase5_frozen_money as p5  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))

GOOD = {
    "backend/src/modules/payments/payments.module.ts":
        "toMinor(x) partially_refunded Math.round(refundable * 100) / 100\n",
    "backend/src/modules/moyasar/moyasar.module.ts":
        "enum: ['initiated', 'paid', 'failed', 'refunded', 'authorized'] "
        "partially_refunded Math.round(refundable * 100) / 100 "
        "payment_gateway_not_configured\n",
    "backend/src/modules/durable-events/payment-events.reconciler.ts": ".limit(200)\n",
    "backend/src/modules/care/consultation-pricing.ts": "export const PLATFORM_FEES = {}\n",
    "backend/src/modules/instant-consultation/instant-consultation.service.ts":
        "payment_status: 'not_charged'\n",
    "backend/src/modules/unified-bookings/booking-ops.module.ts":
        "set.transaction_id = body.transaction_id || null;\n",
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
    return [(item, name) for item, name, ok, _ in p5.checks(root) if not ok]


class Phase5FrozenMoneyTest(unittest.TestCase):
    def test_real_repo_passes(self):
        self.assertEqual(failures(REPO), [])
        self.assertEqual(p5.main(["--root", REPO]), 0)

    def test_fake_good_tree_passes(self):
        self.assertEqual(failures(make_tree()), [])

    def test_exponent_regression_bites(self):
        root = make_tree({"backend/src/modules/payments/payments.module.ts":
                          "partially_refunded Math.round(refundable * 100) / 100\n"})
        self.assertIn(51, [i for i, _ in failures(root)])

    def test_reconciler_fixed_without_doc_update_bites(self):
        root = make_tree({"backend/src/modules/durable-events/payment-events.reconciler.ts":
                          ".limit(1000)\n"})
        self.assertIn(51, [i for i, _ in failures(root)])

    def test_fail_open_moyasar_bites(self):
        root = make_tree({"backend/src/modules/moyasar/moyasar.module.ts":
                          "enum: ['initiated', 'paid', 'failed', 'refunded', 'authorized'] "
                          "partially_refunded Math.round(refundable * 100) / 100\n"})
        self.assertIn(53, [i for i, _ in failures(root)])


if __name__ == "__main__":
    unittest.main()
