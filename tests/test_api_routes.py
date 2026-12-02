"""TARGET TESTS for the route bodies you're building (behavior we agreed on, not the implementation).

Not run yet (unittest only discovers test*.py). When you start on the routes:
    git mv tests/todo_api_routes.py tests/test_api_routes.py
and work until they pass. Add your own for edge cases you decide.
"""
import json
import os
import sys
import unittest

os.environ["LANTERN_AUTH"] = "dev"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("LANTERN_RUN", None)

from fastapi.testclient import TestClient  # noqa: E402

from lantern.api import app as api  # noqa: E402
from lantern.api import worker  # noqa: E402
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


class StoreMixin:
    """Which store the route tests run against. The Postgres variants at the bottom override both methods."""

    def new_store(self):
        return InMemoryStore()

    def set_record(self, case_id, **fields):
        """Test-only setup the routes don't offer (backdate received_at, set an unknown owner)."""
        for k, v in fields.items():
            setattr(api.store.get(case_id), k, v)


class Api(StoreMixin, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        case = fixtures.case()
        cls.prep = prepare(P, F, case, load_config())
        cls.card = build_card(case, cls.prep, {"status": "error", "attempts": []}, P,
                              {"run_id": "t", "created_at": "2026-11-28T00:00:00", "pathway_version": P["version"]})

    def setUp(self):
        api.store = self.new_store()
        api.store.add_card(self.card.model_copy(update={"case_id": "x1"}))                       # unassigned
        api.store.add_card(self.card.model_copy(update={"case_id": "x2", "requested_specialist": "dr-okafor"}))
        self.c = TestClient(api.app)

    def test_cors_default_allows_only_local_dev_servers(self):
        def preflight(origin):
            return self.c.options("/me", headers={"Origin": origin, "Access-Control-Request-Method": "GET",
                                                  "Access-Control-Request-Headers": "authorization"}).status_code
        if os.environ.get("LANTERN_CORS"):
            self.skipTest("LANTERN_CORS is set: an explicit list is in use")
        for origin in ("http://localhost:5173", "http://localhost:5174", "http://127.0.0.1:5173"):
            self.assertEqual(preflight(origin), 200, origin)
        for origin in ("https://evil.example.com", "http://localhost.evil.com", "https://localhost:5173"):
            self.assertEqual(preflight(origin), 400, origin)

    def test_card_view_carries_the_profile_list_from_config(self):
        v = self.c.get("/cards/x2", headers=H("dr-okafor")).json()
        self.assertEqual(v["profile_facts"][:2], ["age", "sex"])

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
        # routine is below this card's red-flag floor (urgent), so the urgency note is required to send
        self.c.put("/cards/x2/specialist", json={"urgency_confirmed": "routine",
                                                 "urgency_note": "Symptoms resolved; PCP to confirm"}, headers=h)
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

    def test_pcp_cannot_open_cards_or_the_queue(self):
        self.assertEqual(self.c.get("/cards/x2", headers=H("pcp-nguyen")).status_code, 403)
        self.assertEqual(self.c.get("/queue", headers=H("pcp-nguyen")).status_code, 403)


class GetCard(StoreMixin, unittest.TestCase):
    """GET /cards/{id} on its own (ownership/tags set through the store, not the routes still to build)."""
    setUpClass = classmethod(Api.setUpClass.__func__)     # same fixture cards as Api, without rerunning its tests
    setUp = Api.setUp

    def get(self, cid, uid):
        return self.c.get(f"/cards/{cid}", headers=H(uid))

    def test_unknown_card_is_404_before_permission(self):
        self.assertEqual(self.get("nope", "dr-chen").status_code, 404)

    def test_outsider_gets_403(self):
        self.assertEqual(self.get("x2", "dr-chen").status_code, 403)          # x2 is dr-okafor's

    def test_new_card_starts_with_the_pathway_preticks(self):
        v = self.get("x2", "dr-okafor").json()
        pre = [t["id"] for t in v["card"]["tests"] if t["prechecked"]]
        self.assertTrue(pre)
        self.assertEqual(v["specialist"]["selected_tests"], pre)
        self.assertEqual(v["specialist"]["selected_options"], [])                # options are never pre-ticked

    def test_chart_groups_come_with_the_card(self):
        c = self.get("x2", "dr-okafor").json()["card"]
        self.assertTrue(c["chart_groups"])
        names = [g["group"] for g in c["chart_groups"]]
        self.assertTrue(all(f["group"] in names for f in c["chart"] if f["group"]))

    def test_owner(self):
        v = self.get("x2", "dr-okafor").json()
        self.assertEqual((v["my_relation"], v["can_edit"], v["can_assign"]), ("owner", True, False))
        self.assertEqual(v["owner"]["name"], "Dr. Okafor")
        self.assertEqual(v["requested_specialist"]["id"], "dr-okafor")
        self.assertEqual(v["tag_suggestions"], [])

    def test_lead_sees_any_card_but_cannot_edit(self):
        v = self.get("x1", "lead-rivera").json()
        self.assertEqual((v["my_relation"], v["can_edit"], v["can_assign"]), ("none", False, True))
        self.assertIsNone(v["owner"])

    def test_tagged_reads_but_cannot_edit(self):
        api.store.add_tag("x2", "dr-haddad", "dr-okafor", "HF view?")
        v = self.get("x2", "dr-haddad").json()
        self.assertEqual((v["my_relation"], v["can_edit"]), ("tagged", False))
        self.assertEqual((v["tags"][0]["user"]["name"], v["tags"][0]["by"]["id"]), ("Dr. Haddad", "dr-okafor"))

    def test_waiting_on_pcp_stays_editable_sent_does_not(self):
        from lantern.api.store import now
        sent = {"outcome": "request_info", "by": "dr-okafor", "at": now(), "question": "Prior ECG?",
                "specialist": api.store.get("x2").specialist}
        api.store.send("x2", sent)
        self.assertTrue(self.get("x2", "dr-okafor").json()["can_edit"])
        api.store.send("x2", {**sent, "outcome": "book_visit", "question": None})
        v = self.get("x2", "dr-okafor").json()
        self.assertEqual((v["state"], v["can_edit"]), ("sent", False))
        self.assertEqual(v["sent"]["by"]["id"], "dr-okafor")

    def test_days_waiting_stops_at_send(self):
        import datetime as dt
        from lantern.api.store import now
        self.set_record("x2", received_at=now() - dt.timedelta(days=10))
        self.assertEqual(self.get("x2", "dr-okafor").json()["days_waiting"], 10)
        api.store.send("x2", {"outcome": "book_visit", "by": "dr-okafor", "at": now() - dt.timedelta(days=6),
                              "specialist": api.store.get("x2").specialist})
        self.assertEqual(self.get("x2", "dr-okafor").json()["days_waiting"], 4)

    def test_unknown_user_id_does_not_crash(self):
        self.set_record("x1", owner="dr-departed")
        self.assertEqual(self.get("x1", "lead-rivera").json()["owner"], {"id": "dr-departed", "name": "dr-departed",
                                                                         "subspecialty": None})


class Queue(StoreMixin, unittest.TestCase):
    """GET /queue: views, lead-only views, open/sent filter, order, row contents."""
    setUpClass = classmethod(Api.setUpClass.__func__)

    def setUp(self):
        import datetime as dt
        from lantern.api.store import now
        api.store = self.new_store()
        tier = lambda t: self.card.urgency.model_copy(update={"final": t, "advise_er": t == "emergent"})
        add = lambda cid, t, days, **kw: api.store.add_card(
            self.card.model_copy(update={"case_id": cid, "urgency": tier(t), **kw}), now() - dt.timedelta(days=days))
        add("r-old", "routine", 20)
        add("u-new", "urgent", 1)
        add("u-old", "urgent", 9)
        add("e-new", "emergent", 0)
        add("mine", "soon", 3, requested_specialist="dr-okafor")
        api.store.add_tag("u-old", "dr-haddad", "lead-rivera", None)
        self.c = TestClient(api.app)

    def ids(self, url, uid):
        r = self.c.get(url, headers=H(uid))
        self.assertEqual(r.status_code, 200, r.text)
        return [x["case_id"] for x in r.json()]

    def test_all_is_lead_only_and_ordered_by_tier_then_wait(self):
        self.assertEqual(self.ids("/queue?view=all", "lead-rivera"), ["e-new", "u-old", "u-new", "mine", "r-old"])
        for v in ("all", "unassigned"):
            self.assertEqual(self.c.get(f"/queue?view={v}", headers=H("dr-okafor")).status_code, 403)

    def test_mine_tagged_unassigned(self):
        self.assertEqual(self.ids("/queue?view=mine", "dr-okafor"), ["mine"])
        self.assertEqual(self.ids("/queue?view=tagged", "dr-haddad"), ["u-old"])
        self.assertEqual(self.ids("/queue?view=unassigned", "lead-rivera"), ["e-new", "u-old", "u-new", "r-old"])
        self.assertEqual(self.ids("/queue", "dr-chen"), [])                      # default view=mine

    def test_open_and_sent_filter(self):
        from lantern.api.store import now
        si = api.store.get("u-new").specialist
        api.store.send("u-new", {"outcome": "book_visit", "by": "lead-rivera", "at": now(), "specialist": si})
        api.store.send("r-old", {"outcome": "request_info", "by": "lead-rivera", "at": now(), "question": "?",
                                 "specialist": si})
        open_ids = self.ids("/queue?view=all", "lead-rivera")
        self.assertNotIn("u-new", open_ids)
        self.assertIn("r-old", open_ids)                                          # waiting_on_pcp is open
        self.assertEqual(self.ids("/queue?view=all&state=sent", "lead-rivera"), ["u-new"])
        self.assertEqual(len(self.ids("/queue?view=all&state=any", "lead-rivera")), 5)

    def test_row_contents(self):
        rows = {r["case_id"]: r for r in self.c.get("/queue?view=all", headers=H("lead-rivera")).json()}
        self.assertTrue(rows["e-new"]["advise_er"])
        self.assertEqual(rows["mine"]["owner"]["name"], "Dr. Okafor")
        self.assertEqual(rows["u-old"]["tagged"][0]["id"], "dr-haddad")
        self.assertEqual(rows["u-old"]["days_waiting"], 9)
        self.assertEqual(rows["mine"]["my_relation"], "none")
        self.assertEqual(self.c.get("/queue?view=mine", headers=H("dr-okafor")).json()[0]["my_relation"], "owner")

    def test_summary_falls_back_to_first_note_sentence(self):
        r = self.c.get("/queue?view=all", headers=H("lead-rivera")).json()[0]
        self.assertEqual(r["status"], "error")                                   # fixture card has no model answer
        self.assertEqual(r["summary"], fixtures.NOTE.split(". ")[0] + ".")


class AssignAndTags(StoreMixin, unittest.TestCase):
    setUpClass = classmethod(Api.setUpClass.__func__)
    setUp = Api.setUp

    def post(self, url, uid, **body):
        return self.c.post(url, json=body, headers=H(uid))

    def send_x2(self):
        from lantern.api.store import now
        api.store.send("x2", {"outcome": "book_visit", "by": "dr-okafor", "at": now(),
                              "specialist": api.store.get("x2").specialist})

    def test_assign_unknown_user_and_locked(self):
        self.assertEqual(self.post("/cards/x1/assign", "lead-rivera", user_id="dr-nobody").status_code, 422)
        self.assertEqual(self.post("/cards/nope/assign", "lead-rivera", user_id="dr-chen").status_code, 404)
        self.send_x2()
        self.assertEqual(self.post("/cards/x2/assign", "lead-rivera", user_id="dr-chen").status_code, 409)

    def test_assign_drops_new_owner_from_tags(self):
        self.post("/cards/x1/tags", "lead-rivera", user_id="dr-chen")
        v = self.post("/cards/x1/assign", "lead-rivera", user_id="dr-chen").json()
        self.assertEqual((v["owner"]["id"], v["tags"]), ("dr-chen", []))

    def test_tagging_rules(self):
        self.assertEqual(self.post("/cards/x2/tags", "dr-okafor", user_id="dr-okafor").status_code, 422)  # owner
        self.assertEqual(self.post("/cards/x2/tags", "dr-okafor", user_id="dr-nobody").status_code, 422)
        self.post("/cards/x2/tags", "dr-okafor", user_id="dr-haddad", note="HF?")
        v = self.post("/cards/x2/tags", "dr-okafor", user_id="dr-haddad").json()                         # no-op
        self.assertEqual([(t["user"]["id"], t["by"]["id"], t["note"]) for t in v["tags"]],
                         [("dr-haddad", "dr-okafor", "HF?")])
        self.assertEqual(self.post("/cards/x2/tags", "dr-haddad", user_id="dr-chen").status_code, 403)    # tagged can't tag

    def test_tag_and_untag_still_allowed_after_sending(self):
        self.send_x2()
        self.assertEqual(self.post("/cards/x2/tags", "dr-okafor", user_id="dr-chen").status_code, 200)
        self.assertEqual(self.c.delete("/cards/x2/tags/dr-chen", headers=H("dr-chen")).status_code, 200)  # untag self

    def test_untag_permissions(self):
        self.post("/cards/x2/tags", "dr-okafor", user_id="dr-haddad")
        self.post("/cards/x2/tags", "dr-okafor", user_id="dr-chen")
        self.assertEqual(self.c.delete("/cards/x2/tags/dr-haddad", headers=H("dr-chen")).status_code, 403)
        self.assertEqual(self.c.delete("/cards/x2/tags/dr-moreau", headers=H("dr-okafor")).status_code, 404)
        v = self.c.delete("/cards/x2/tags/dr-haddad", headers=H("lead-rivera")).json()
        self.assertEqual([t["user"]["id"] for t in v["tags"]], ["dr-chen"])


class CommentsAndSuggestions(StoreMixin, unittest.TestCase):
    setUpClass = classmethod(Api.setUpClass.__func__)

    def setUp(self):
        Api.setUp(self)
        api.store.add_tag("x2", "dr-haddad", "dr-okafor", None)
        self.t = self.card.tests[0].id

    def post(self, url, uid, **body):
        return self.c.post(url, json=body, headers=H(uid))

    def send_x2(self):
        from lantern.api.store import now
        api.store.send("x2", {"outcome": "book_visit", "by": "dr-okafor", "at": now(),
                              "specialist": api.store.get("x2").specialist})

    def test_comments(self):
        self.assertEqual(self.post("/cards/x2/comments", "dr-chen", text="hi").status_code, 403)    # can't open
        self.assertEqual(self.post("/cards/x2/comments", "dr-haddad", text="").status_code, 422)
        self.send_x2()
        v = self.post("/cards/x2/comments", "lead-rivera", text="still discussable").json()        # after sending
        self.assertEqual((v["comments"][0]["author"]["id"], v["comments"][0]["text"]),
                         ("lead-rivera", "still discussable"))

    def test_who_can_suggest(self):
        body = {"changes": {"selected_tests": [self.t]}}
        self.assertIn("edits the card directly", self.post("/cards/x2/suggestions", "dr-okafor", **body).text)
        self.assertEqual(self.post("/cards/x2/suggestions", "lead-rivera", **body).status_code, 403)
        self.assertEqual(self.post("/cards/x2/suggestions", "dr-haddad", changes={}).status_code, 422)
        self.assertEqual(self.post("/cards/x2/suggestions", "dr-haddad",
                                   changes={"selected_options": ["start_new_drug"]}).status_code, 422)
        self.send_x2()
        self.assertEqual(self.post("/cards/x2/suggestions", "dr-haddad", **body).status_code, 409)

    def test_decide_once_reject_keeps_input(self):
        sid = self.post("/cards/x2/suggestions", "dr-haddad", changes={"selected_tests": [self.t]}).json()[
            "suggestions"][0]["id"]
        self.assertEqual(self.post(f"/cards/x2/suggestions/nope/accept", "dr-okafor").status_code, 404)
        pre = [t.id for t in self.card.tests if t.prechecked]                    # the input a new card starts with
        v = self.post(f"/cards/x2/suggestions/{sid}/reject", "dr-okafor").json()
        self.assertEqual((v["suggestions"][0]["status"], v["specialist"]["selected_tests"], v["state"]),
                         ("rejected", pre, "new"))
        self.assertEqual(self.post(f"/cards/x2/suggestions/{sid}/accept", "dr-okafor").status_code, 409)

    def test_no_deciding_after_sending(self):
        sid = self.post("/cards/x2/suggestions", "dr-haddad", changes={"selected_tests": [self.t]}).json()[
            "suggestions"][0]["id"]
        self.send_x2()
        self.assertEqual(self.post(f"/cards/x2/suggestions/{sid}/accept", "dr-okafor").status_code, 409)


class EditAndSend(StoreMixin, unittest.TestCase):
    setUpClass = classmethod(Api.setUpClass.__func__)
    setUp = Api.setUp

    def put(self, uid, **body):
        return self.c.put("/cards/x2/specialist", json=body, headers=H(uid))

    def send(self, **body):
        return self.c.post("/cards/x2/send", json=body, headers=H("dr-okafor"))

    def test_edit_rules(self):
        self.assertEqual(self.put("lead-rivera").status_code, 403)                         # lead can't edit
        self.assertEqual(self.put("dr-okafor", selected_options=["start_new_drug"]).status_code, 422)
        self.assertEqual(self.put("dr-okafor", chosen_fit="neurology").status_code, 422)
        t, o = self.card.tests[0].id, self.card.options[0].id
        v = self.put("dr-okafor", selected_tests=[t], selected_options=[o], interim_plan_text="x").json()
        self.assertEqual((v["specialist"]["selected_tests"], v["state"]), ([t], "in_progress"))

    def test_below_floor_needs_a_note(self):
        self.assertEqual(self.card.urgency.floor, "urgent")
        self.put("dr-okafor", urgency_confirmed="routine")
        r = self.send(outcome="book_visit")
        self.assertEqual(r.status_code, 422)
        self.assertIn("below the red-flag floor", r.text)
        self.assertEqual(self.send(outcome="request_info", question="ECG?").status_code, 422)   # every outcome
        self.put("dr-okafor", urgency_confirmed="routine", urgency_note="Pain resolved on PPI; low risk")
        v = self.send(outcome="book_visit").json()
        self.assertEqual((v["state"], v["sent"]["specialist"]["urgency_note"], v["card"]["urgency"]["floor"]),
                         ("sent", "Pain resolved on PPI; low risk", "urgent"))      # auditable together

    def test_at_or_above_floor_needs_no_note(self):
        self.put("dr-okafor", urgency_confirmed="emergent")
        self.assertEqual(self.send(outcome="book_visit").status_code, 200)

    def test_redirect_must_be_a_fit_choice(self):
        self.put("dr-okafor", urgency_confirmed="urgent")
        self.assertEqual(self.send(outcome="redirect", redirect_to="neurology").status_code, 422)
        fit = self.card.fit.choices and next(iter(self.card.fit.choices))
        v = self.send(outcome="redirect", redirect_to=fit).json()
        self.assertEqual((v["sent"]["outcome"], v["sent"]["redirect_to"], v["sent"]["by"]["id"]),
                         ("redirect", fit, "dr-okafor"))

    def test_sent_copy_is_frozen_and_request_info_can_be_resent(self):
        self.put("dr-okafor", urgency_confirmed="urgent", interim_plan_text="first")
        self.send(outcome="request_info", question="Prior ECG?")
        self.put("dr-okafor", urgency_confirmed="urgent", interim_plan_text="after PCP reply")
        v = self.c.get("/cards/x2", headers=H("dr-okafor")).json()
        self.assertEqual(v["sent"]["specialist"]["interim_plan_text"], "first")             # frozen copy
        v = self.send(outcome="econsult_answer").json()
        self.assertEqual((v["state"], v["sent"]["specialist"]["interim_plan_text"]), ("sent", "after PCP reply"))
        self.assertEqual(self.send(outcome="book_visit").status_code, 409)                   # locked now


class Events(StoreMixin, unittest.TestCase):
    setUpClass = classmethod(Api.setUpClass.__func__)
    setUp = Api.setUp

    def post(self, uid, **body):
        return self.c.post("/events", json=body, headers=H(uid))

    def test_card_events_need_card_access(self):
        self.assertEqual(self.post("lead-rivera", type="card_opened", case_id="x1").status_code, 204)
        self.assertEqual(self.post("dr-okafor", type="card_opened", case_id="nope").status_code, 404)
        self.assertEqual(self.post("dr-okafor", type="nonsense").status_code, 422)

    def test_event_is_stored_with_user_and_server_time(self):
        self.post("dr-okafor", type="source_viewed", case_id="x2", ref="Observation/ldl")
        e = api.store.events[0]
        self.assertEqual((e["user"], e["type"], e["case_id"], e["ref"]), ("dr-okafor", "source_viewed", "x2",
                                                                          "Observation/ldl"))
        self.assertIsNotNone(e["server_at"])


class Referrals(StoreMixin, unittest.TestCase):
    """The thin PCP side: submit, track, read the reply. Fake model, fixture patient, jobs run synchronously."""
    setUpClass = classmethod(Api.setUpClass.__func__)
    NOTE = "New palpitations for two weeks with a racing heart on stairs; no fainting. Please advise."

    def setUp(self):
        from test_worker import Fake
        Api.setUp(self)
        r = worker.Runner(lambda: api.store, provider=Fake(), source=lambda cid: fixtures.case(),
                          patients=lambda: {"p-fix": "fixture"})
        r.submit = r.run                                  # run jobs inline so tests don't wait on threads
        self._old_runner, api.runner = api.runner, r

    def tearDown(self):
        api.runner = self._old_runner

    def submit(self, uid="pcp-nguyen", **kw):
        body = {"patient_id": "p-fix", "note": self.NOTE, "reason": "palpitations_afib", **kw}
        return self.c.post("/referrals", json=body, headers=H(uid))

    def test_patients_list(self):
        p = self.c.get("/referrals/patients", headers=H("pcp-nguyen")).json()
        self.assertEqual([(x["patient_id"], x["age"]) for x in p], [("p-fix", 70)])
        self.assertEqual(self.c.get("/referrals/patients", headers=H("dr-okafor")).status_code, 403)
        self.assertEqual(self.c.get("/referrals/patients", headers=H("lead-rivera")).status_code, 200)

    def test_reasons_list(self):
        r = self.c.get("/referrals/reasons", headers=H("pcp-nguyen")).json()
        self.assertEqual([x["id"] for x in r][:1], ["chest_pain"])
        self.assertEqual(len(r), 5)
        self.assertEqual(self.c.get("/referrals/reasons", headers=H("dr-okafor")).status_code, 403)

    def test_submit_runs_and_lands_in_the_queue(self):
        r = self.submit(requested_specialist="dr-lindqvist")
        self.assertEqual(r.status_code, 202, r.text)
        job = self.c.get(f"/referrals/{r.json()['job_id']}", headers=H("pcp-nguyen")).json()
        self.assertEqual((job["status"], job["submitted_by"]["id"]), ("done", "pcp-nguyen"), job.get("error"))
        mine = self.c.get("/queue?view=mine", headers=H("dr-lindqvist")).json()
        self.assertEqual([x["case_id"] for x in mine], [job["case_id"]])
        self.assertEqual(mine[0]["referred_by"]["id"], "pcp-nguyen")
        v = self.c.get(f"/cards/{job['case_id']}", headers=H("dr-lindqvist")).json()
        self.assertEqual((v["card"]["note"], v["referred_by"]["name"]), (self.NOTE, "Dr. Nguyen (PCP)"))

    def test_submit_validation_and_permissions(self):
        self.assertEqual(self.submit(uid="dr-okafor").status_code, 403)                  # specialists don't submit
        self.assertEqual(self.submit(reason="neurology").status_code, 422)
        self.assertEqual(self.submit(patient_id="someone-else").status_code, 422)
        self.assertEqual(self.submit(requested_specialist="pcp-adeyemi").status_code, 422)  # a PCP isn't a specialist
        self.assertEqual(self.submit(note="too short").status_code, 422)

    def test_job_status_permissions(self):
        jid = self.submit().json()["job_id"]
        self.assertEqual(self.c.get(f"/referrals/{jid}", headers=H("pcp-adeyemi")).status_code, 403)
        self.assertEqual(self.c.get(f"/referrals/{jid}", headers=H("lead-rivera")).status_code, 200)
        self.assertEqual(self.c.get("/referrals/nope", headers=H("pcp-nguyen")).status_code, 404)

    def test_too_many_queued(self):
        for i in range(worker.MAX_QUEUED):
            api.store.create_job({"job_id": f"q{i}", "patient_id": "p-fix", "reason": "palpitations_afib",
                                  "note": self.NOTE, "requested_specialist": None, "submitted_by": "pcp-adeyemi",
                                  "submitted_at": api.now()})
        self.assertEqual(self.submit().status_code, 429)

    def test_pcp_sees_status_then_the_reply(self):
        case_id = self.c.get(f"/referrals/{self.submit(requested_specialist='dr-lindqvist').json()['job_id']}",
                             headers=H("pcp-nguyen")).json()["case_id"]
        mine = self.c.get("/referrals/mine", headers=H("pcp-nguyen")).json()
        self.assertEqual([(m["case_id"], m["state"], m["reply"]) for m in mine], [(case_id, "new", None)])
        self.assertEqual(self.c.get("/referrals/mine", headers=H("pcp-adeyemi")).json(), [])     # only their own
        self.assertEqual(self.c.get("/referrals/mine", headers=H("dr-lindqvist")).status_code, 403)
        h = H("dr-lindqvist")
        card = self.c.get(f"/cards/{case_id}", headers=h).json()["card"]
        t = card["tests"][0]
        self.c.put(f"/cards/{case_id}/specialist", headers=h,
                   json={"urgency_confirmed": card["urgency"]["floor"], "selected_tests": [t["id"]],
                         "interim_plan_text": "Holter, then clinic."})
        self.c.post(f"/cards/{case_id}/send", headers=h, json={"outcome": "econsult_answer", "message": "Thanks"})
        reply = self.c.get("/referrals/mine", headers=H("pcp-nguyen")).json()[0]["reply"]
        self.assertEqual((reply["outcome"], reply["by"]["id"], reply["plan_text"], reply["tests_requested"],
                          reply["message"]), ("econsult_answer", "dr-lindqvist", "Holter, then clinic.", [t["name"]],
                                              "Thanks"))

    def test_request_info_reply_shows_only_the_question(self):
        case_id = self.c.get(f"/referrals/{self.submit(requested_specialist='dr-lindqvist').json()['job_id']}",
                             headers=H("pcp-nguyen")).json()["case_id"]
        h = H("dr-lindqvist")
        card = self.c.get(f"/cards/{case_id}", headers=h).json()["card"]
        self.c.put(f"/cards/{case_id}/specialist", headers=h,
                   json={"urgency_confirmed": card["urgency"]["floor"], "selected_tests": [card["tests"][0]["id"]],
                         "selected_options": [card["options"][0]["id"]], "interim_plan_text": "draft"})
        self.c.post(f"/cards/{case_id}/send", headers=h, json={"outcome": "request_info", "question": "Prior ECG?"})
        reply = self.c.get("/referrals/mine", headers=H("pcp-nguyen")).json()[0]["reply"]
        self.assertEqual((reply["outcome"], reply["question"], reply["urgency"]),
                         ("request_info", "Prior ECG?", card["urgency"]["floor"]))
        self.assertEqual((reply["tests_requested"], reply["options_chosen"], reply["plan_text"]), ([], [], ""))

    def test_pcps_are_not_on_the_team(self):
        team = {u["role"] for u in self.c.get("/specialists", headers=H("lead-rivera")).json()}
        self.assertNotIn("pcp", team)
        self.assertEqual(self.c.post("/cards/x1/assign", json={"user_id": "pcp-nguyen"},
                                     headers=H("lead-rivera")).status_code, 422)
        self.assertEqual(self.c.post("/cards/x2/tags", json={"user_id": "pcp-nguyen"},
                                     headers=H("dr-okafor")).status_code, 422)


# --- every route test above, again on PostgresStore ---------------------------------------------------
import pg  # noqa: E402  (tests/pg.py)


class PostgresMixin:
    @classmethod
    def setUpClass(cls):
        cls.engine = pg.engine_or_skip()
        super().setUpClass()

    def new_store(self):
        from lantern.db.store import PostgresStore
        pg.wipe(self.engine)
        return PostgresStore(engine=self.engine)

    def set_record(self, case_id, **fields):
        from lantern.db.models import Referral
        with api.store.Session.begin() as s:
            ref = s.get(Referral, case_id)
            for k, v in fields.items():
                setattr(ref, k, v)


for _cls in (Api, GetCard, Queue, AssignAndTags, CommentsAndSuggestions, EditAndSend, Events, Referrals):
    globals()[_cls.__name__ + "OnPostgres"] = type(_cls.__name__ + "OnPostgres", (PostgresMixin, _cls), {})
del _cls


if __name__ == "__main__":
    unittest.main()
