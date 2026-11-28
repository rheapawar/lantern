"""TARGET TESTS for the route bodies you're building (behavior we agreed on, not the implementation).

Not run yet (unittest only discovers test*.py). When you start on the routes:
    git mv tests/todo_api_routes.py tests/test_api_routes.py
and work until they pass. Add your own for edge cases you decide.
"""
import json
import os
import unittest

os.environ["LANTERN_AUTH"] = "dev"
os.environ.pop("LANTERN_RUN", None)

from fastapi.testclient import TestClient  # noqa: E402

from lantern.api import app as api  # noqa: E402
from lantern.card import build_card  # noqa: E402
from lantern.cases import ROOT  # noqa: E402
from lantern.chart import load_map  # noqa: E402
from lantern.llm import load_config, prepare  # noqa: E402
from lantern.api.store import InMemoryStore  # noqa: E402
from tests import fixtures  # noqa: E402

P = json.load(open(os.path.join(ROOT, "pathways", "cardiology.json")))
F = load_map(os.path.join(ROOT, "config", "fhir_map.yaml"))


def H(uid):
    return {"Authorization": f"Bearer dev:{uid}"}


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        case = fixtures.case()
        cls.prep = prepare(P, F, case, load_config())
        cls.card = build_card(case, cls.prep, {"status": "error", "attempts": []}, P,
                              {"run_id": "t", "created_at": "2026-11-28T00:00:00", "pathway_version": P["version"]})

    def setUp(self):
        api.store = InMemoryStore()
        api.store.add_card(self.card.model_copy(update={"case_id": "x1"}))                       # unassigned
        api.store.add_card(self.card.model_copy(update={"case_id": "x2", "requested_specialist": "dr-okafor"}))
        self.c = TestClient(api.app)

    def test_auth(self):
        self.assertEqual(self.c.get("/me").status_code, 401)
        self.assertEqual(self.c.get("/me", headers=H("nobody")).status_code, 401)
        self.assertEqual(self.c.get("/me", headers=H("dr-okafor")).json()["role"], "specialist")

    def test_requested_specialist_owns_it(self):
        mine = self.c.get("/queue?view=mine", headers=H("dr-okafor")).json()
        self.assertEqual([r["case_id"] for r in mine], ["x2"])
        self.assertEqual(self.c.get("/queue?view=unassigned", headers=H("dr-okafor")).status_code, 403)
        pool = self.c.get("/queue?view=unassigned", headers=H("lead-rivera")).json()
        self.assertEqual([r["case_id"] for r in pool], ["x1"])

    def test_only_lead_assigns_and_others_cant_open(self):
        self.assertEqual(self.c.get("/cards/x1", headers=H("dr-chen")).status_code, 403)
        self.assertEqual(self.c.post("/cards/x1/assign", json={"user_id": "dr-chen"},
                                     headers=H("dr-okafor")).status_code, 403)
        v = self.c.post("/cards/x1/assign", json={"user_id": "dr-chen"}, headers=H("lead-rivera")).json()
        self.assertEqual(v["owner"]["id"], "dr-chen")
        self.assertEqual(self.c.get("/cards/x1", headers=H("dr-chen")).json()["my_relation"], "owner")

    def test_tag_comment_suggest_accept(self):
        t = self.card.tests[0].id
        self.assertEqual(self.c.post("/cards/x2/tags", json={"user_id": "dr-haddad"},
                                     headers=H("dr-chen")).status_code, 403)
        self.c.post("/cards/x2/tags", json={"user_id": "dr-haddad"}, headers=H("dr-okafor"))
        self.assertEqual(self.c.post("/cards/x2/comments", json={"text": "agree"},
                                     headers=H("dr-haddad")).status_code, 200)
        # tagged can suggest but not edit
        self.assertEqual(self.c.put("/cards/x2/specialist", json={"selected_tests": [t]},
                                    headers=H("dr-haddad")).status_code, 403)
        v = self.c.post("/cards/x2/suggestions", json={"changes": {"selected_tests": [t]}},
                        headers=H("dr-haddad")).json()
        sid = v["suggestions"][0]["id"]
        self.assertEqual(self.c.post(f"/cards/x2/suggestions/{sid}/accept",
                                     headers=H("dr-haddad")).status_code, 403)
        v = self.c.post(f"/cards/x2/suggestions/{sid}/accept", headers=H("dr-okafor")).json()
        self.assertEqual(v["specialist"]["selected_tests"], [t])
        self.assertEqual(v["state"], "in_progress")

    def test_send_rules_and_lock(self):
        h = H("dr-okafor")
        self.assertEqual(self.c.post("/cards/x2/send", json={"outcome": "book_visit"}, headers=h).status_code, 422)
        self.assertEqual(self.c.put("/cards/x2/specialist", json={"selected_tests": ["not_a_test"]},
                                    headers=h).status_code, 422)
        self.c.put("/cards/x2/specialist", json={"urgency_confirmed": "urgent"}, headers=h)
        self.assertEqual(self.c.post("/cards/x2/send", json={"outcome": "econsult_answer"},
                                     headers=h).status_code, 422)          # needs plan text
        self.assertEqual(self.c.post("/cards/x2/send", json={"outcome": "redirect"},
                                     headers=h).status_code, 422)          # needs redirect_to
        v = self.c.post("/cards/x2/send", json={"outcome": "book_visit"}, headers=h).json()
        self.assertEqual(v["state"], "sent")
        self.assertFalse(v["can_edit"])
        self.assertEqual(self.c.put("/cards/x2/specialist", json={}, headers=h).status_code, 409)

    def test_request_info_keeps_card_open(self):
        h = H("dr-okafor")
        self.c.put("/cards/x2/specialist", json={"urgency_confirmed": "routine"}, headers=h)
        v = self.c.post("/cards/x2/send", json={"outcome": "request_info", "question": "Any prior ECG?"},
                        headers=h).json()
        self.assertEqual(v["state"], "waiting_on_pcp")
        self.assertTrue(v["can_edit"])

    def test_queue_order_and_events(self):
        rows = self.c.get("/queue?view=all", headers=H("lead-rivera")).json()
        self.assertTrue(all(r["summary"] for r in rows))                   # note fallback when model failed
        self.assertEqual(self.c.post("/events", json={"type": "card_opened", "case_id": "x1"},
                                     headers=H("dr-chen")).status_code, 403)
        self.assertEqual(self.c.post("/events", json={"type": "queue_viewed"},
                                     headers=H("dr-chen")).status_code, 204)
        self.assertEqual(len(api.store.events), 1)

    def test_live_demo_is_stubbed(self):
        r = self.c.post("/referrals", json={"patient_id": "p", "note": "n"}, headers=H("lead-rivera"))
        self.assertEqual(r.status_code, 501)


if __name__ == "__main__":
    unittest.main()
