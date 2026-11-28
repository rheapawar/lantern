"""Workflow store on its own (no HTTP, no permissions): what each write does to a card's record."""
import json
import os
import unittest

from lantern.api.store import InMemoryStore
from lantern.card import SpecialistInput, build_card
from lantern.cases import ROOT
from lantern.chart import load_map
from lantern.llm import load_config, prepare
from tests import fixtures

P = json.load(open(os.path.join(ROOT, "pathways", "cardiology.json")))
F = load_map(os.path.join(ROOT, "config", "fhir_map.yaml"))


class Store(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        case = fixtures.case()
        cls.card = build_card(case, prepare(P, F, case, load_config()), {"status": "error", "attempts": []}, P,
                              {"run_id": "t", "created_at": "2026-11-28T00:00:00", "pathway_version": P["version"]})

    def setUp(self):
        self.s = InMemoryStore()
        self.s.add_card(self.card.model_copy(update={"case_id": "a"}))
        self.s.add_card(self.card.model_copy(update={"case_id": "b", "requested_specialist": "dr-okafor"}))

    def test_named_specialist_owns_card(self):
        self.assertIsNone(self.s.get("a").owner)
        self.assertEqual(self.s.get("b").owner, "dr-okafor")

    def test_assign_drops_owner_from_tags(self):
        self.s.add_tag("a", "dr-chen", "lead-rivera", None)
        self.s.assign("a", "dr-chen")
        self.assertEqual((self.s.get("a").owner, self.s.get("a").tags), ("dr-chen", []))

    def test_save_moves_new_to_in_progress(self):
        self.s.save_input("a", SpecialistInput(interim_plan_text="x"))
        self.assertEqual(self.s.get("a").state, "in_progress")

    def test_tag_once(self):
        self.s.add_tag("a", "dr-chen", "lead-rivera", None)
        self.s.add_tag("a", "dr-chen", "lead-rivera", None)
        self.assertEqual(len(self.s.get("a").tags), 1)

    def test_accepted_suggestion_merges_only_given_fields(self):
        self.s.save_input("a", SpecialistInput(interim_plan_text="mine", selected_tests=["t1"]))
        sid = self.s.add_suggestion("a", "dr-haddad", {"selected_tests": ["t2"], "interim_plan_text": None}, None)["id"]
        self.s.decide_suggestion("a", sid, True, "dr-okafor")
        si = self.s.get("a").specialist
        self.assertEqual((si.selected_tests, si.interim_plan_text), (["t2"], "mine"))

    def test_rejected_suggestion_changes_nothing(self):
        sid = self.s.add_suggestion("a", "dr-haddad", {"interim_plan_text": "theirs"}, None)["id"]
        self.s.decide_suggestion("a", sid, False, "dr-okafor")
        self.assertEqual(self.s.get("a").specialist.interim_plan_text, "")

    def test_send_states(self):
        self.s.send("a", {"outcome": "request_info"})
        self.assertEqual(self.s.get("a").state, "waiting_on_pcp")
        self.s.send("b", {"outcome": "book_visit"})
        self.assertEqual(self.s.get("b").state, "sent")


if __name__ == "__main__":
    unittest.main()
