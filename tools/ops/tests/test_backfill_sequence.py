import importlib.util, os, tempfile, unittest
HERE=os.path.dirname(os.path.abspath(__file__))
S=importlib.util.spec_from_file_location("bs",os.path.join(HERE,"..","backfill_sequence.py"))
bs=importlib.util.module_from_spec(S); S.loader.exec_module(bs)
class T(unittest.TestCase):
    def test_sequence_one_per_run_medicine_first(self):
        lines=bs.sequence(["a","b"],bs.DEFAULT_KINDS); t="\n".join(lines)
        self.assertIn("COLLECTION=a CONFIRM=a",t); self.assertIn("2 collections",t)
        self.assertLess(t.index("KIND=medicine"),t.index("KIND=lab_test"))
        self.assertIn("ROLLBACK_RUN",t)
    def test_collections_parse(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d,"backend/src/modules/markets"))
            open(os.path.join(d,"backend/src/modules/markets/market-backfill.ts"),"w").write(
                "export const MARKET_BACKFILL_COLLECTIONS = ['x','y','z'];")
            self.assertEqual(bs.collections(d),["x","y","z"])
            open(os.path.join(d,"backend/src/modules/markets/market-backfill.ts"),"w").write(
                "export const MARKET_BACKFILL_COLLECTIONS = ['x','y','x'];")
            self.assertEqual(bs.collections(d),["x","y"])
if __name__=="__main__": unittest.main()
