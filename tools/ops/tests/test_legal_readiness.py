import importlib.util, os, tempfile, unittest
HERE=os.path.dirname(os.path.abspath(__file__))
S=importlib.util.spec_from_file_location("lr",os.path.join(HERE,"..","legal_readiness.py"))
lr=importlib.util.module_from_spec(S); S.loader.exec_module(lr)
def root(d,eg="status: 'draft', legal_name: null, tax_registration: null"):
    for rel,txt in [("backend/src/modules/markets/eg-market.seed.ts",eg),
                    ("backend/src/common/insurance-display.ts","display_only: true"),
                    ("tools/ops/licence_slots.py","# slots")]:
        p=os.path.join(d,rel); os.makedirs(os.path.dirname(p),exist_ok=True); open(p,"w").write(txt)
    return d
class T(unittest.TestCase):
    def test_fail_closed_posture_passes(self):
        with tempfile.TemporaryDirectory() as d:
            rows=lr.checks(root(d)); self.assertNotIn("FAIL",[r[0] for r in rows])
            self.assertTrue(any("0/29" in r[2] for r in rows))
    def test_invented_legal_name_fails(self):
        with tempfile.TemporaryDirectory() as d:
            rows=lr.checks(root(d,"status: 'live', legal_name: 'Invented Co', tax_registration: null"))
            self.assertIn("FAIL",[r[0] for r in rows])
if __name__=="__main__": unittest.main()
