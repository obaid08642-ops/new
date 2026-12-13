import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import decisions_tracker as dt  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
REAL = os.path.join(
    REPO, "docs", "decisions", "OWNER_LAWYER_DECISIONS_2026-12-13.md")

SAMPLE = """# title
| # | القرار | رد نايف |
|---|---|---|
| A1 ⛔ | workflow | موافق |
| A2 ⏳ | icons | |
| B1 ⛔ | licence | بديل: تأجيل |
| B2 ⛔ | entity | |
| E3 ⏳ | data | x | y |
not a row | A9 ⛔ | ignored |
"""


class DecisionsTrackerTest(unittest.TestCase):
    def test_parse_counts_and_answers(self):
        rows = dt.parse(SAMPLE)
        self.assertEqual([r["id"] for r in rows],
                         ["A1", "A2", "B1", "B2", "E3"])
        summary = dt.summarise(rows)
        self.assertEqual(summary["total"], 5)
        self.assertEqual(summary["answered"], 3)
        self.assertEqual(summary["blocking_total"], 3)
        self.assertEqual(summary["blocking_unanswered"], ["B2"])
        self.assertEqual(summary["deferrable_unanswered"], ["A2"])
        self.assertEqual(summary["by_section"]["B"]["blocking"], 2)

    def test_empty_answer_is_never_approval(self):
        rows = dt.parse("| A1 ⛔ | x |  |\n")
        self.assertFalse(rows[0]["answered"])

    def test_duplicate_ids_named(self):
        rows = dt.parse("| A1 ⛔ | x | موافق |\n| A1 ⏳ | y | |\n")
        self.assertEqual(dt.summarise(rows)["duplicate_ids"], ["A1"])

    def test_real_file_shape(self):
        with open(REAL, encoding="utf-8") as fh:
            summary = dt.summarise(dt.parse(fh.read()))
        self.assertEqual(summary["total"], 54)
        self.assertEqual(summary["blocking_total"], 28)
        self.assertEqual(summary["duplicate_ids"], [])
        self.assertEqual(
            {s: v["total"] for s, v in summary["by_section"].items()},
            {"A": 20, "B": 16, "C": 7, "D": 5, "E": 6})

    def test_strict_exit_codes(self):
        with tempfile.NamedTemporaryFile(
                "w", suffix=".md", delete=False, encoding="utf-8") as fh:
            fh.write(SAMPLE)
            path = fh.name
        try:
            self.assertEqual(dt.main(["--file", path]), 0)
            self.assertEqual(dt.main(["--file", path, "--strict"]), 1)
        finally:
            os.unlink(path)
        self.assertEqual(dt.main(["--file", path]), 2)


if __name__ == "__main__":
    unittest.main()
