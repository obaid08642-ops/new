import importlib.util, os, unittest
HERE=os.path.dirname(os.path.abspath(__file__))
S=importlib.util.spec_from_file_location("sr",os.path.join(HERE,"..","secret_rotation.py"))
sr=importlib.util.module_from_spec(S); S.loader.exec_module(sr)
class T(unittest.TestCase):
    def test_names_only_classification(self):
        keys=sr.secret_keys("JWT_SECRET=\nNODE_ENV=production\nRESEND_API_KEY=\n# X_TOKEN=\n")
        self.assertEqual(keys,["JWT_SECRET","RESEND_API_KEY"])
        self.assertEqual(sr.classify("JWT_SECRET"),"rotate-before-d1")
        self.assertEqual(sr.classify("RESEND_API_KEY"),"rotate-at-d1")
        t="\n".join(sr.checklist(keys)); self.assertIn("owner-account",t)
        self.assertIn("FIELD_ENCRYPTION_KEY_PREVIOUS",t)
if __name__=="__main__": unittest.main()
