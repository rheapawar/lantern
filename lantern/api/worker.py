"""Turns a PCP referral (POST /referrals) into a card, in the background. Stands in for what would happen when an
EHR sends a referral order: same pipeline as lantern/pipeline.py (retriever -> red-flag floor -> one LLM call ->
verifier -> card), one case at a time.

Demo patients are the TRAINING cases' patients: their chart is that case's bundle, already cut at its referral
date (so the date cutoff holds), and held-out patients can never be picked. The PCP's new note replaces the
case's written one, and the card gets a fresh case id (live-xxxxxx) so the training case is never touched.

Job outcomes: the pipeline ran -> 'done' with a card, even if the model failed the checks or the API errored
(the card then works from its plain-code parts, like pipeline cards). Out of quota -> 'failed', no card.
"""
import copy
import json
import logging
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

from lantern.api.store import now
from lantern.card import Card
from lantern.cases import ROOT, load_case, training_ids
from lantern.chart import add_service_request, condition_records, load_map

MAX_RUNNING = 2        # referrals processed at once
MAX_QUEUED = 10        # beyond this, POST /referrals answers 429 (stops runaway clicking from running up a bill)
log = logging.getLogger("uvicorn.error")      # shows in the host log
RESTARTED = "the server restarted before this referral finished - please submit it again"


def _pathway():
    with open(os.path.join(ROOT, "pathways", "cardiology.json")) as fh:
        return json.load(fh)


# --- demo patients (training cases only) --------------------------------------------------------------

def training_patients():
    """{patient_id: training case id} - the first training case for each patient."""
    out = {}
    for cid in training_ids():
        with open(os.path.join(ROOT, "cases", cid, "meta.json")) as fh:
            out.setdefault(json.load(fh)["patient_id"], cid)
    return out


def describe_patient(case):
    """age / sex / a few active conditions, for the PCP's picker."""
    bundle, cutoff = case["bundle"], case["meta"]["referral_date"]
    patient = next((e["resource"] for e in bundle["entry"] if e["resource"]["resourceType"] == "Patient"), {})
    age = None
    if patient.get("birthDate"):
        b, c = patient["birthDate"], cutoff
        age = int(c[:4]) - int(b[:4]) - (1 if c[5:] < b[5:] else 0)     # not yet had this year's birthday
    conds = sorted({c["name"].replace(" (disorder)", "") for c in condition_records(bundle, cutoff)
                    if "(disorder)" in c["name"]})
    return {"patient_id": case["meta"].get("patient_id") or patient.get("id"), "age": age, "sex": patient.get("gender"),
            "conditions": conds[:8], "referral_date": cutoff}


def live_case(source, new_id, note, reason, requested_specialist, pathway):
    """A new case for the PCP's note: the source case's cut chart, its ServiceRequest replaced by the new note."""
    meta = {**source["meta"], "case_id": new_id, "reason": reason, "referral_note_written": True}
    meta.pop("requested_specialist", None)
    if requested_specialist:
        meta["requested_specialist"] = requested_specialist
    bundle = copy.deepcopy(source["bundle"])
    bundle["entry"] = [e for e in bundle["entry"] if e["resource"]["resourceType"] != "ServiceRequest"]
    add_service_request(bundle, new_id, pathway["specialty"], meta["referral_date"], meta.get("referral_visit_id"),
                        note, pathway["reasons"][reason]["label"])
    return {"id": new_id, "meta": meta, "bundle": bundle, "note": note}


# --- the runner ---------------------------------------------------------------------------------------

class Runner:
    """Runs jobs on a small thread pool. `provider`, `source` and `patients` are replaceable for tests."""

    def __init__(self, store_fn, provider=None, source=None, patients=None, workers=MAX_RUNNING):
        self.store_fn = store_fn                       # callable -> the app's current store
        self._provider, self._state, self._lock = provider, None, threading.Lock()
        self.source = source or (lambda case_id: load_case(case_id))
        self.patients = patients or training_patients
        self.pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="referral")

    def provider(self, cfg):
        with self._lock:
            if self._provider is None:
                from lantern.llm import make_provider
                from lantern.pipeline import PacedProvider
                self._provider = PacedProvider(make_provider(cfg), cfg.get("min_seconds_between_calls", 0))
            return self._provider

    def submit(self, job_id):
        return self.pool.submit(self.run, job_id)

    def run(self, job_id):
        """Process one job start to finish (also callable directly, without the thread pool)."""
        from lantern.llm import load_config
        from lantern.pipeline import code_state, run_case
        store = self.store_fn()
        job = store.get_job(job_id)
        store.update_job(job_id, status="running", started_at=now())
        try:
            cfg, pathway = load_config(), _pathway()
            fmap = load_map(os.path.join(ROOT, "config", "fhir_map.yaml"))
            with self._lock:
                if self._state is None:
                    self._state = code_state(cfg, pathway)
            source = self.source(self.patients()[job["patient_id"]])
            case = live_case(source, "live-" + uuid.uuid4().hex[:6], job["note"], job["reason"],
                             job["requested_specialist"], pathway)
            rec = run_case(case, pathway, fmap, cfg, self.provider(cfg), "live", self._state)
            last_error = (rec["outcome"]["attempts"] or [{}])[-1].get("error") or ""
            if last_error.startswith("QuotaExhausted"):
                store.update_job(job_id, status="failed", finished_at=now(),
                                 error="Lantern's AI service is out of quota - try again later")
                return
            if rec["card"]["status"] != "verified":    # visible in the host log, not only on the card
                log.warning("referral %s -> card %s: %s %s", job_id, case["id"], rec["card"]["status"],
                            "; ".join(rec["card"].get("problems") or [])[:500])
            store.add_card(Card.model_validate(rec["card"]), received_at=now(),
                           owner=job["requested_specialist"], referred_by=job["submitted_by"])
            store.update_job(job_id, status="done", case_id=case["id"], finished_at=now())
        except Exception as e:                         # anything unexpected: the job fails visibly, never hangs
            log.warning("referral %s failed: %s: %s", job_id, type(e).__name__, str(e)[:300])
            store.update_job(job_id, status="failed", finished_at=now(), error=f"{type(e).__name__}: {e}"[:500])
