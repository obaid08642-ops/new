import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from legal_gate_check import check

BASE = {"slots": [], "egypt": {"status": "draft", "gates": []},
        "fra_insurers": {"rows": 29, "verified": 0, "public_pages_open": False}}

class Gate(unittest.TestCase):
    def test_current_state_draft_closed_pages_no_false_clear_on_required(self):
        s = dict(BASE, slots=[{"name": "eg_cr", "value": None, "required_for_launch": True}])
        self.assertTrue(any("eg_cr" in e for e in check(s)))
    def test_invented_value_without_source_blocked(self):
        s = dict(BASE, slots=[{"name": "fra_licence", "value": "12345"}])
        self.assertTrue(check(s))
    def test_value_with_official_source_ok(self):
        s = dict(BASE, slots=[{"name": "x", "value": "v", "source_url": "https://fra.gov.eg/x"}])
        self.assertEqual(check(s), [])
    def test_egypt_live_without_gates_blocked(self):
        s = dict(BASE, egypt={"status": "live", "gates": [{"name": "EG-L5"}]})
        self.assertTrue(check(s))
    def test_fra_pages_open_unverified_blocked(self):
        s = dict(BASE, fra_insurers={"rows": 29, "verified": 0, "public_pages_open": True})
        self.assertTrue(check(s))
    def test_placeholder_treated_empty(self):
        s = dict(BASE, slots=[{"name": "vat", "value": "TBD", "required_for_launch": True}])
        self.assertTrue(check(s))

if __name__ == "__main__":
    unittest.main()
