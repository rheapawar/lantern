"""tools/demo_reset.py on the test database (lantern_test), never the dev database.

A small scene on the committed sample cards always runs; the real scene runs too when runs/baseline-v4 is here
(runs/ is gitignored). Skips if Postgres isn't up."""
import json
import os
import sys
import tempfile
import unittest

from lantern.cases import ROOT
from tests import pg

sys.path.insert(0, os.path.join(ROOT, "tools"))
import demo_reset  # noqa: E402

USERS = {"lead-rivera", "dr-okafor", "dr-lindqvist", "dr-haddad", "dr-chen", "dr-moreau", "pcp-nguyen", "pcp-adeyemi"}
SMALL = {
    "assign": {"c001": "dr-moreau"},
    "in_progress": {"c009": {"by": "dr-lindqvist", "input": {"urgency_confirmed": "urgent"},
                             "tag": ("dr-okafor", "lead-rivera", None), "comment": ("dr-lindqvist", "hi")}},
    "sent": {"c002": {"by": "dr-okafor", "outcome": "econsult_answer", "fit": "econsult_enough",
                      "urgency": "routine", "plan": "demo plan"},
             "c005": {"by": "dr-okafor", "outcome": "request_info", "fit": None, "urgency": "routine",
                      "question": "demo question"}},
}


def sample_run(d, final=False):
    for f in sorted(os.listdir(os.path.join(ROOT, "samples", "cards"))):
        with open(os.path.join(ROOT, "samples", "cards", f)) as fh:
            card = json.load(fh)
        with open(os.path.join(d, f), "w") as out:
            json.dump({"card": card}, out)
    with open(os.path.join(d, "manifest.json"), "w") as fh:
        json.dump({"run_id": "samples", "final": final}, fh)
    return d


class DemoReset(unittest.TestCase):
    def setUp(self):
        from lantern.db.store import PostgresStore
        self.store = PostgresStore(engine=pg.engine_or_skip())
        demo_reset.wipe(self.store)
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def test_small_scene_and_repeatable(self):
        run = sample_run(self.tmp.name)
        first = demo_reset.reset(self.store, run, SMALL, users=USERS)
        again = demo_reset.reset(self.store, run, SMALL, users=USERS)
        self.assertEqual(first, again)                       # a second reset gives the same state, no duplicates
        self.assertEqual(again["by_state"], {"new": 5, "in_progress": 1, "waiting_on_pcp": 1, "sent": 1})
        r = {x.card.case_id: x for x in self.store.all()}
        self.assertEqual(r["c001"].owner, "dr-moreau")
        self.assertEqual((r["c009"].tags[0]["user"], len(r["c009"].comments)), ("dr-okafor", 1))
        self.assertEqual(r["c002"].referred_by, demo_reset.MAIN_PCP)
        self.assertEqual({x.referred_by for x in r.values()}, set(demo_reset.PCPS))
        for x in r.values():                                 # emergent / urgent cases arrived recently
            lo, hi = demo_reset.DAYS_BY_TIER[x.card.urgency.final]
            days = (demo_reset.now() - x.received_at).days
            self.assertTrue(lo <= days <= hi, (x.card.case_id, days))
        self.assertTrue(all(x.owner is None for x in r.values() if x.card.urgency.final == "emergent"))

    def test_scene_that_breaks_send_rules_is_refused(self):
        bad = {"assign": {}, "in_progress": {},
               "sent": {"c002": {"by": "dr-okafor", "outcome": "econsult_answer", "urgency": "routine"}}}
        with self.assertRaises(SystemExit) as e:
            demo_reset.reset(self.store, sample_run(self.tmp.name), bad, users=USERS)
        self.assertIn("plan text", str(e.exception))

    def test_unknown_ids_and_users_are_refused(self):
        run = sample_run(self.tmp.name)
        for scene, msg in [({"assign": {"c001": "dr-nobody"}, "in_progress": {}, "sent": {}}, "dr-nobody"),
                           ({"assign": {"c999": "dr-okafor"}, "in_progress": {}, "sent": {}}, "c999"),
                           ({"assign": {}, "in_progress": {"c009": {"by": "dr-lindqvist",
                             "input": {"selected_options": ["made_up"]}}}, "sent": {}}, "made_up")]:
            with self.assertRaises(SystemExit) as e:
                demo_reset.reset(self.store, run, scene, users=USERS)
            self.assertIn(msg, str(e.exception))

    def test_held_out_run_is_refused(self):
        with self.assertRaises(SystemExit):
            demo_reset.reset(self.store, sample_run(self.tmp.name, final=True), SMALL, users=USERS)

    @unittest.skipUnless(os.path.isdir(os.path.join(ROOT, "runs", "baseline-v4")), "runs/baseline-v4 not here")
    def test_real_scene_on_baseline_v4(self):
        out = demo_reset.reset(self.store, os.path.join(ROOT, "runs", "baseline-v4"), users=USERS)
        self.assertEqual(out["cards"], 30)
        self.assertEqual(out["by_state"], {"new": 27, "in_progress": 1, "waiting_on_pcp": 1, "sent": 1})
        self.assertEqual(out["emergent"], ["c004", "c028", "c029", "c036"])


if __name__ == "__main__":
    unittest.main()
