"""Jobs and referred_by on BOTH stores (the Postgres class uses lantern_test and skips without Postgres)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pg  # noqa: E402
from test_db_store import card  # noqa: E402

from lantern.api.store import InMemoryStore, now  # noqa: E402


def job(jid, by="pcp-nguyen"):
    return {"job_id": jid, "patient_id": "p1", "reason": "chest_pain", "note": "x" * 30,
            "requested_specialist": None, "submitted_by": by, "submitted_at": now()}


class OnMemory(unittest.TestCase):
    def new_store(self):
        return InMemoryStore()

    def setUp(self):
        self.s = self.new_store()

    def test_job_lifecycle(self):
        self.assertEqual(self.s.create_job(job("j1"))["status"], "queued")
        self.s.update_job("j1", status="running", started_at=now())
        self.s.update_job("j1", status="done", case_id="live-1", finished_at=now())
        j = self.s.get_job("j1")
        self.assertEqual((j["status"], j["case_id"], j["error"]), ("done", "live-1", None))
        self.assertIsNone(self.s.get_job("nope"))

    def test_jobs_for_and_counts(self):
        self.s.create_job(job("j1"))
        self.s.create_job(job("j2", by="pcp-adeyemi"))
        self.s.update_job("j2", status="running")
        self.assertEqual([j["job_id"] for j in self.s.jobs_for("pcp-nguyen")], ["j1"])
        self.assertEqual((self.s.count_jobs("queued"), self.s.count_jobs("queued", "running")), (1, 2))

    def test_restart_fails_unfinished_jobs(self):
        for jid in ("j1", "j2", "j3"):
            self.s.create_job(job(jid))
        self.s.update_job("j2", status="running")
        self.s.update_job("j3", status="done", case_id="c")
        self.assertEqual(self.s.fail_unfinished_jobs("server restarted"), 2)
        self.assertEqual({j: self.s.get_job(j)["status"] for j in ("j1", "j2", "j3")},
                         {"j1": "failed", "j2": "failed", "j3": "done"})
        self.assertEqual(self.s.get_job("j1")["error"], "server restarted")

    def test_referred_by(self):
        self.s.add_card(card("live-1"), referred_by="pcp-nguyen")
        self.s.add_card(card("c001"))
        self.assertEqual([r.card.case_id for r in self.s.referrals_by("pcp-nguyen")], ["live-1"])
        self.assertEqual((self.s.get("live-1").referred_by, self.s.get("c001").referred_by), ("pcp-nguyen", None))


class OnPostgres(OnMemory):
    @classmethod
    def setUpClass(cls):
        cls.engine = pg.engine_or_skip()

    def new_store(self):
        from lantern.db.store import PostgresStore
        pg.wipe(self.engine)
        return PostgresStore(engine=self.engine)
