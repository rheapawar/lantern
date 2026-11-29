"""samples/ (what the frontend builds against) must match the current contract and API shapes.
If this fails after a contract change: .venv/bin/python tools/make_samples.py"""
import glob
import json
import os
import unittest

from lantern.api.models import CardView, DemoPatient, Job, PcpReferral, QueueRow
from lantern.card import CONTRACT_VERSION, Card
from lantern.cases import ROOT

S = os.path.join(ROOT, "samples")
FIX = "samples are stale - run: .venv/bin/python tools/make_samples.py"


def load(p):
    with open(p) as fh:
        return json.load(fh)


class Samples(unittest.TestCase):
    def files(self, sub):
        fs = sorted(glob.glob(os.path.join(S, sub, "*.json")))
        self.assertTrue(fs, f"no samples/{sub}/*.json - {FIX}")
        return fs

    def test_cards(self):
        for p in self.files("cards"):
            c = Card.model_validate(load(p))
            self.assertEqual(c.contract_version, CONTRACT_VERSION, f"{os.path.basename(p)}: {FIX}")

    def test_views(self):
        for p in self.files("views"):
            v = CardView.model_validate(load(p))
            self.assertEqual(v.card.contract_version, CONTRACT_VERSION, f"{os.path.basename(p)}: {FIX}")

    def test_queues_and_pcp(self):
        for p in self.files("queue"):
            [QueueRow.model_validate(r) for r in load(p)]
        [DemoPatient.model_validate(x) for x in load(os.path.join(S, "pcp", "patients.json"))]
        Job.model_validate(load(os.path.join(S, "pcp", "job_done.json")))
        for name in ("my_referrals_before_reply.json", "my_referrals_with_reply.json"):
            [PcpReferral.model_validate(x) for x in load(os.path.join(S, "pcp", name))]

    def test_no_heldout_or_real_people(self):
        from lantern.cases import heldout_ids
        text = " ".join(json.dumps(load(p)) for p in glob.glob(os.path.join(S, "**", "*.json"), recursive=True))
        self.assertFalse([h for h in heldout_ids() if f'"{h}"' in text], "held-out case in samples")
        self.assertNotIn("@gmail", text)
