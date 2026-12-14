import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import licence_slots as ls  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


def make_root(tmp, env_example, files=None):
    os.makedirs(os.path.join(tmp, "backend"), exist_ok=True)
    os.makedirs(os.path.join(tmp, "deploy"), exist_ok=True)
    with open(os.path.join(tmp, ls.ENV_EXAMPLE), "w") as fh:
        fh.write(env_example)
    for rel, body in (files or {}).items():
        path = os.path.join(tmp, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as fh:
            fh.write(body)
    return tmp


class ClassifyTest(unittest.TestCase):
    def test_placeholder_counts_as_not_filled(self):
        for v in ("pending", "pending_real_key", "__APPLE_TEAM_ID__",
                  "changeme", "your-key", "TODO", "xxx"):
            self.assertEqual(ls.classify(v), "placeholder", v)
        self.assertEqual(ls.classify(""), "empty")
        self.assertEqual(ls.classify("  "), "empty")
        self.assertEqual(ls.classify("300000000000003"), "filled")


class ProbeTest(unittest.TestCase):
    def test_env_example_must_ship_empty_and_present(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_root(tmp, "APPLE_TEAM_ID=\n")
            slot = dict(keys=["APPLE_TEAM_ID"], probe=("env_example", ls.ENV_EXAMPLE))
            self.assertEqual(ls.probe_slot(root, slot, None)[0], "empty")
            slot = dict(keys=["ADMIN_PASSKEY_EMAIL"],
                        probe=("env_example", ls.ENV_EXAMPLE))
            state, _, ok = ls.probe_slot(root, slot, None)
            self.assertEqual((state, ok), ("slot-missing", False))

    def test_filled_example_value_is_a_defect(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_root(tmp, "ZATCA_VAT_NUMBER=300000000000003\n")
            slot = dict(keys=["ZATCA_VAT_NUMBER"],
                        probe=("env_example", ls.ENV_EXAMPLE))
            state, _, ok = ls.probe_slot(root, slot, None)
            self.assertEqual((state, ok), ("filled-in-example", False))

    def test_env_file_classified_without_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_root(tmp, "APPLE_TEAM_ID=\n")
            slot = dict(keys=["APPLE_TEAM_ID"], probe=("env_example", ls.ENV_EXAMPLE))
            state, detail, ok = ls.probe_slot(
                root, slot, {"APPLE_TEAM_ID": "__APPLE_TEAM_ID__"})
            self.assertEqual(state, "placeholder")
            self.assertNotIn("__APPLE_TEAM_ID__", detail)
            state, _, _ = ls.probe_slot(root, slot, {"APPLE_TEAM_ID": "ABCDE12345"})
            self.assertEqual(state, "filled")

    def test_absent_slot_and_needle_and_json_count(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_root(tmp, "MOYASAR_API_KEY=\n", {
                ls.EG_SEED: "legal_name: null\n",
                ls.INSURANCE: json.dumps({"companies": [
                    {"licence_no": "TMN/1", "classes": []},
                    {"licence_no": "", "classes": []}]}),
            })
            slot = dict(keys=["PAYMOB_API_KEY"], probe=("env_absent", ls.ENV_EXAMPLE))
            self.assertEqual(ls.probe_slot(root, slot, None)[0], "empty")
            slot = dict(keys=[], probe=("needle", ls.EG_SEED, "legal_name: null"))
            self.assertTrue(ls.probe_slot(root, slot, None)[2])
            slot = dict(keys=[], probe=("needle", ls.EG_SEED, "legal_name: 'x'"))
            self.assertFalse(ls.probe_slot(root, slot, None)[2])
            slot = dict(keys=[], probe=("json_count", ls.INSURANCE,
                                        "companies", "licence_no"))
            state, detail, _ = ls.probe_slot(root, slot, None)
            self.assertEqual((state, detail),
                             ("partial", "1/2 licence_no filled in content"))


class EgCrEtaSlotTest(unittest.TestCase):
    def test_placeholder_cr_and_eta_values_read_as_not_filled(self):
        # Negative control: a placeholder in the new slots must never
        # read as a real registry number / ETA registration.
        with tempfile.TemporaryDirectory() as tmp:
            root = make_root(tmp, "EG_COMMERCIAL_REGISTRY_NUMBER=\n"
                                  "ETA_CLIENT_ID=\nETA_CLIENT_SECRET=\n"
                                  "ETA_ESEAL_CERTIFICATE_ID=\n")
            for slot_id in ("eg-commercial-registry", "eg-eta-eseal"):
                slot = next(s for s in ls.SLOTS if s["id"] == slot_id)
                env = {k: "pending" for k in slot["keys"]}
                state, _, ok = ls.probe_slot(root, slot, env)
                self.assertEqual((state, ok), ("placeholder", True), slot_id)
                env = {k: "__" + k + "__" for k in slot["keys"]}
                state, _, _ = ls.probe_slot(root, slot, env)
                self.assertEqual(state, "placeholder", slot_id)
                state, _, _ = ls.probe_slot(root, slot, {})
                self.assertEqual(state, "empty", slot_id)


class RealRepoTest(unittest.TestCase):
    def test_registry_ids_unique_and_every_slot_documented(self):
        ids = [s["id"] for s in ls.SLOTS]
        self.assertEqual(len(ids), len(set(ids)))
        for s in ls.SLOTS:
            for field in ("name", "drop_in", "fail_closed", "unblocks"):
                self.assertTrue(s[field].strip(), (s["id"], field))

    @unittest.skipUnless(os.path.isfile(os.path.join(REPO, ls.EG_SEED)),
                         "not run inside the repo tree")
    def test_real_repo_evidence_holds(self):
        rows = ls.evaluate(REPO)
        broken = [r["id"] for r in rows if not r["evidence_ok"]]
        self.assertEqual(broken, [])
        by_id = {r["id"]: r for r in rows}
        # Egypt stays draft/unserved with no invented legal identity.
        self.assertEqual(by_id["eg-market-status"]["state"], "empty")
        self.assertEqual(by_id["eg-operator-legal-name"]["state"], "empty")
        # Dedicated EG commercial-registry + ETA e-seal slots exist and
        # ship empty (named gaps from the 17-slot registry, now created).
        self.assertEqual(by_id["eg-commercial-registry"]["state"], "empty")
        self.assertEqual(by_id["eg-eta-eseal"]["state"], "empty")
        self.assertEqual(len(rows), 19)
        # Insurer licence numbers are sourced in content; classes are not.
        self.assertIn("29/29", by_id["insurer-licences-sa"]["detail"])
        self.assertEqual(by_id["insurer-classes-sa"]["state"], "empty")


if __name__ == "__main__":
    unittest.main()
