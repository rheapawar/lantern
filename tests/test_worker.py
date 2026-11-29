"""lantern/api/worker.py with a fake model and the fixture case as the demo patient (no API, no Synthea data)."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fixtures  # noqa: E402
from test_verifier import valid_answer  # noqa: E402

from lantern.api import worker  # noqa: E402
from lantern.api.store import InMemoryStore, now  # noqa: E402

NOTE = "New palpitations for two weeks with a racing heart on stairs; no fainting. Please advise."


class Fake:
    def __init__(self, raise_quota=False):
        self.raise_quota, self.requests = raise_quota, []

    def call(self, request, feedback=None):
        self.requests.append(request)
        if self.raise_quota:
            from lantern.llm import QuotaExhausted
            raise QuotaExhausted("out of credit")
        return {"text": json.dumps(valid_answer()), "model_version": "fake", "seconds": 0, "usage": None}


class Worker(unittest.TestCase):
    def setUp(self):
        self.store = InMemoryStore()

    def runner(self, **kw):
        return worker.Runner(lambda: self.store, source=lambda cid: fixtures.case(),
                             patients=lambda: {"p-fix": "fixture"}, **kw)

    def job(self, **kw):
        return self.store.create_job({"job_id": "j1", "patient_id": "p-fix", "reason": "palpitations_afib",
                                      "note": NOTE, "requested_specialist": None, "submitted_by": "pcp-nguyen",
                                      "submitted_at": now(), **kw})

    def test_done_job_makes_a_card_with_the_new_note(self):
        fake = Fake()
        self.job(requested_specialist="dr-lindqvist")
        self.runner(provider=fake).run("j1")
        j = self.store.get_job("j1")
        self.assertEqual(j["status"], "done", j["error"])
        r = self.store.get(j["case_id"])
        self.assertTrue(j["case_id"].startswith("live-"))
        self.assertEqual((r.card.note, r.card.reason_id), (NOTE, "palpitations_afib"))
        self.assertEqual((r.owner, r.referred_by), ("dr-lindqvist", "pcp-nguyen"))
        self.assertEqual(r.card.note_ref, f"ServiceRequest/referral-{j['case_id']}")
        self.assertIn(NOTE, fake.requests[0]["user"])                         # the model saw the NEW note...
        self.assertNotIn(fixtures.NOTE, fake.requests[0]["user"])             # ...not the case's old one

    def test_model_failing_checks_still_gives_a_card(self):
        self.job()                                       # the fixture answer cites the OLD note -> rejected twice
        self.runner(provider=Fake()).run("j1")
        j = self.store.get_job("j1")
        self.assertEqual(j["status"], "done")
        self.assertIn(self.store.get(j["case_id"]).card.status, ("verified", "needs_manual_review"))

    def test_out_of_quota_fails_the_job_without_a_card(self):
        self.job()
        self.runner(provider=Fake(raise_quota=True)).run("j1")
        j = self.store.get_job("j1")
        self.assertEqual((j["status"], j["case_id"]), ("failed", None))
        self.assertIn("out of quota", j["error"])
        self.assertEqual(self.store.all(), [])

    def test_unexpected_error_fails_visibly(self):
        self.job(patient_id="not-a-demo-patient")
        self.runner(provider=Fake()).run("j1")
        j = self.store.get_job("j1")
        self.assertEqual(j["status"], "failed")
        self.assertIn("KeyError", j["error"])

    def test_thread_pool_runs_it(self):
        self.job()
        self.runner(provider=Fake()).submit("j1").result(timeout=60)
        self.assertEqual(self.store.get_job("j1")["status"], "done")

    def test_describe_patient(self):
        d = worker.describe_patient(fixtures.case())
        self.assertEqual((d["age"], d["sex"], d["referral_date"]), (70, "female", fixtures.REFERRAL_DATE))
        self.assertIn("Essential hypertension", d["conditions"])
        self.assertNotIn("Pneumonia", d["conditions"])                       # resolved before the cutoff


class TrainingPatientsOnly(unittest.TestCase):
    def test_no_heldout_patient_is_offered(self):
        from lantern.cases import heldout_ids, training_ids
        pats = worker.training_patients()
        if not pats:
            self.skipTest("no cases/*/bundle.json (gitignored) - run build_cases.py")
        self.assertTrue(set(pats.values()) <= set(training_ids()))
        self.assertFalse(set(pats.values()) & heldout_ids())
