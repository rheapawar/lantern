"""What the deployed image may contain: demo_data/ (training cases, cards only), the .dockerignore allow-list,
and the scorecards the internal page builds from. Nothing held out, no answer keys, no secrets."""
import csv
import glob
import json
import os
import re
import unittest

from lantern.cases import ROOT, heldout_ids, training_ids

DEMO = os.path.join(ROOT, "demo_data")


@unittest.skipUnless(os.path.isdir(DEMO), "demo_data/ not exported (tools/export_demo_data.py)")
class DemoData(unittest.TestCase):
    def setUp(self):
        with open(os.path.join(DEMO, "cases", "plan.csv")) as fh:
            self.rows = list(csv.DictReader(fh))
        self.ids = {r["case_id"] for r in self.rows}

    def test_training_cases_only(self):
        self.assertTrue(self.ids)
        self.assertEqual(self.ids & heldout_ids(), set())
        self.assertLessEqual(self.ids, set(training_ids()))
        self.assertTrue(all(r["heldout"] == "False" for r in self.rows))

    def test_plan_has_no_label_like_columns(self):
        self.assertEqual(list(self.rows[0]), ["case_id", "reason", "heldout"])

    def test_only_allowed_files(self):
        allowed = re.compile(r"^(README\.md|cases/plan\.csv|cases/c\d{3}/(meta\.json|bundle\.json|referral\.txt)"
                             r"|runs/[\w.-]+/(c\d{3}|manifest)\.json)$")
        files = [os.path.relpath(f, DEMO) for f in glob.glob(os.path.join(DEMO, "**", "*"), recursive=True)
                 if os.path.isfile(f)]
        self.assertEqual([f for f in files if not allowed.match(f)], [])
        self.assertFalse(any(f.endswith("label.json") for f in files))

    def test_case_folders_match_the_plan(self):
        dirs = {d for d in os.listdir(os.path.join(DEMO, "cases")) if re.match(r"c\d{3}$", d)}
        self.assertEqual(dirs, self.ids)

    def test_runs_hold_cards_only_and_are_not_final(self):
        for run in glob.glob(os.path.join(DEMO, "runs", "*")):
            with open(os.path.join(run, "manifest.json")) as fh:
                self.assertIs(json.load(fh)["final"], False)
            for f in glob.glob(os.path.join(run, "c*.json")):
                with open(f) as fh:
                    rec = json.load(fh)
                self.assertEqual(list(rec), ["card"], f)
                self.assertIn(rec["card"]["case_id"], self.ids)

    def test_nothing_in_demo_data_is_gitignored(self):
        """The host builds from GitHub, not this disk: an ignored file is missing from the deploy (this broke the
        first Railway build - an unanchored 'runs/' rule hid demo_data/runs/)."""
        import subprocess
        files = [os.path.relpath(f, ROOT) for f in glob.glob(os.path.join(DEMO, "**", "*"), recursive=True)
                 if os.path.isfile(f)]
        try:
            r = subprocess.run(["git", "check-ignore", "--no-index", "--stdin"], cwd=ROOT, input="\n".join(files),
                               capture_output=True, text=True)
        except FileNotFoundError:
            self.skipTest("git not installed")
        self.assertEqual(r.stdout.split(), [], "ignored by .gitignore, so missing on the host")

    def test_matches_the_cases_it_was_exported_from(self):
        for cid in self.ids:
            for name in ("meta.json", "bundle.json", "referral.txt"):
                with open(os.path.join(DEMO, "cases", cid, name), "rb") as a, \
                        open(os.path.join(ROOT, "cases", cid, name), "rb") as b:
                    self.assertEqual(a.read(), b.read(), f"{cid}/{name} is stale: re-run tools/export_demo_data.py")


class DockerIgnore(unittest.TestCase):
    def setUp(self):
        with open(os.path.join(ROOT, ".dockerignore")) as fh:
            self.lines = [ln.strip() for ln in fh if ln.strip() and not ln.startswith("#")]

    def test_is_an_allow_list(self):
        self.assertEqual(self.lines[0], "*")

    def test_never_allows_sensitive_paths(self):
        allowed = [ln[1:] for ln in self.lines if ln.startswith("!")]
        for bad in ("cases", "runs", "selection", "output", ".env", "docs", "tests", "research", "samples",
                    "synthea-with-dependencies.jar", "eval.py", "tools/", "config/users.local.yaml"):
            self.assertFalse(any(a == bad or a.startswith(bad.rstrip("/") + "/") and a != "tools/demo_reset.py"
                                 for a in allowed), bad)
        for must in ("config/users.local.yaml", "frontend/.env*.local", "frontend/node_modules"):
            self.assertIn(must, self.lines)


class Scorecards(unittest.TestCase):
    def test_scorecards_built_into_the_internal_page_are_training_only(self):
        held, train = heldout_ids(), set(training_ids())
        for f in glob.glob(os.path.join(ROOT, "scorecards", "*.json")):
            with open(f) as fh:
                ids = set(re.findall(r'"([ch]\d{3})"', fh.read()))
            self.assertEqual(ids & held, set(), f)
            self.assertFalse(any(i.startswith("h") for i in ids), f)
            self.assertLessEqual(ids, train, f)


if __name__ == "__main__":
    unittest.main()
