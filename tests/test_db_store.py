"""PostgresStore on its own (database 'lantern_test', see tests/pg.py). Skips if Postgres isn't running."""
import datetime as dt
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fixtures  # noqa: E402
import pg  # noqa: E402
from test_verifier import PATHWAY, PREP  # noqa: E402

from lantern.api.store import now  # noqa: E402
from lantern.card import SpecialistInput, build_card  # noqa: E402

PROV = {"run_id": "t", "created_at": "2026-11-28T00:00:00", "pathway_version": "x"}


def card(cid, **update):
    c = build_card({**fixtures.case(), "id": cid}, PREP, {"status": "error", "attempts": []}, PATHWAY, PROV)
    return c.model_copy(update=update)


class Store(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = pg.engine_or_skip()

    def setUp(self):
        from lantern.db.store import PostgresStore
        pg.wipe(self.engine)
        self.s = PostgresStore(engine=self.engine)

    def reopen(self):
        """A brand-new store object on the same database: what a server restart looks like."""
        from lantern.db.store import PostgresStore
        return PostgresStore(engine=self.engine)

    def test_card_round_trips_through_jsonb(self):
        c = card("a1", requested_specialist="dr-okafor")
        self.s.add_card(c)
        r = self.reopen().get("a1")
        self.assertEqual(r.card.model_dump(mode="json"), c.model_dump(mode="json"))
        self.assertEqual((r.owner, r.requested, r.state), ("dr-okafor", "dr-okafor", "new"))
        self.assertIsNone(self.s.get("nope"))

    def test_workflow_survives_a_restart(self):
        self.s.add_card(card("a1"))
        self.s.assign("a1", "dr-chen")
        self.s.add_tag("a1", "dr-haddad", "lead-rivera", "HF?")
        self.s.add_tag("a1", "dr-haddad", "lead-rivera", "again")              # no-op
        self.s.add_comment("a1", "dr-haddad", "agree")
        sid = self.s.add_suggestion("a1", "dr-haddad", {"selected_tests": ["ecg"]}, None)["id"]
        self.s.decide_suggestion("a1", sid, True, "dr-chen")
        self.s.log_event("dr-chen", {"type": "card_opened", "case_id": "a1"})
        r = self.reopen().get("a1")
        self.assertEqual(r.owner, "dr-chen")
        self.assertEqual([(t["user"], t["note"]) for t in r.tags], [("dr-haddad", "HF?")])
        self.assertEqual([c["text"] for c in r.comments], ["agree"])
        self.assertEqual((r.suggestions[0]["status"], r.specialist.selected_tests, r.state),
                         ("accepted", ["ecg"], "in_progress"))
        self.assertEqual([e["type"] for e in self.reopen().events], ["card_opened"])

    def test_assign_drops_owner_from_tags(self):
        self.s.add_card(card("a1"))
        self.s.add_tag("a1", "dr-chen", "lead-rivera", None)
        self.s.assign("a1", "dr-chen")
        self.assertEqual(self.reopen().get("a1").tags, [])

    def test_sends_keep_history_latest_is_sent(self):
        self.s.add_card(card("a1"))
        si = SpecialistInput(urgency_confirmed="urgent", interim_plan_text="first")
        self.s.send("a1", {"outcome": "request_info", "by": "dr-chen", "at": now(), "question": "ECG?", "specialist": si})
        self.assertEqual(self.reopen().get("a1").state, "waiting_on_pcp")
        self.s.send("a1", {"outcome": "book_visit", "by": "dr-chen", "at": now(),
                           "specialist": si.model_copy(update={"interim_plan_text": "final"})})
        r = self.reopen().get("a1")
        self.assertEqual((r.state, r.sent["outcome"], r.sent["specialist"].interim_plan_text),
                         ("sent", "book_visit", "final"))
        self.assertEqual([x["outcome"] for x in self.s.sends("a1")], ["request_info", "book_visit"])

    def test_reimport_replaces_card_keeps_workflow(self):
        self.s.add_card(card("a1"))
        self.s.assign("a1", "dr-chen")
        self.s.add_comment("a1", "dr-chen", "keep me")
        newer = card("a1", summary="re-run summary")
        self.s.add_card(newer)
        r = self.reopen().get("a1")
        self.assertEqual((r.card.summary, r.owner, len(r.comments)), ("re-run summary", "dr-chen", 1))
        self.assertEqual(len(self.s.all()), 1)

    def test_reimport_syncs_requested_specialist_without_overriding_an_owner(self):
        self.s.add_card(card("a1"))
        self.s.add_card(card("a2"))
        self.s.assign("a2", "dr-chen")
        self.s.add_card(card("a1", requested_specialist="dr-okafor"))
        self.s.add_card(card("a2", requested_specialist="dr-okafor"))
        a1, a2 = self.reopen().get("a1"), self.reopen().get("a2")
        self.assertEqual((a1.requested, a1.owner), ("dr-okafor", "dr-okafor"))      # unowned -> the requested one
        self.assertEqual((a2.requested, a2.owner), ("dr-okafor", "dr-chen"))        # assignment kept

    def test_load_run_is_idempotent(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            for cid in ("a1", "a2"):
                with open(os.path.join(d, f"{cid}.json"), "w") as fh:
                    json.dump({"card": card(cid).model_dump(mode="json")}, fh)
            with open(os.path.join(d, "manifest.json"), "w") as fh:
                json.dump({}, fh)
            self.assertEqual(self.s.load_run(d), 2)
            self.s.load_run(d)
        self.assertEqual(sorted(r.card.case_id for r in self.reopen().all()), ["a1", "a2"])

    def test_times_are_timezone_aware(self):
        t = now() - dt.timedelta(days=3)
        self.s.add_card(card("a1"), received_at=t)
        self.assertEqual(self.reopen().get("a1").received_at, t)


class ImportRun(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = pg.engine_or_skip()

    def setUp(self):
        from lantern.db.store import PostgresStore
        pg.wipe(self.engine)
        self.s = PostgresStore(engine=self.engine)

    def run_dir(self, d, final=False):
        for cid in ("a1", "a2"):
            with open(os.path.join(d, f"{cid}.json"), "w") as fh:
                json.dump({"card": card(cid).model_dump(mode="json")}, fh)
        with open(os.path.join(d, "manifest.json"), "w") as fh:
            json.dump({"run_id": "r9", "final": final}, fh)
        return d

    def test_import_then_reimport(self):
        import tempfile
        from lantern.db.import_run import import_run
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(import_run(self.run_dir(d), self.s, set()), {"run_id": "r9", "cards": 2, "new": 2, "updated": 0})
            self.assertEqual(import_run(d, self.s, set()), {"run_id": "r9", "cards": 2, "new": 0, "updated": 2})

    def test_heldout_runs_are_refused(self):
        import tempfile
        from lantern.db.import_run import import_run
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(SystemExit):
                import_run(self.run_dir(d, final=True), self.s, set())
        self.assertEqual(self.s.all(), [])
