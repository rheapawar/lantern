"""Regenerate samples/ for the frontend from saved pipeline answers - no API calls.

    .venv/bin/python tools/make_samples.py

Saved model answers (runs/<run>/<case>.json) go back through today's code (retriever, red-flag floor,
build_card) so cards match the CURRENT contract; workflow states are then made through the REAL API routes
(in-memory store, dev sign-in), so every view/queue/PCP sample is exactly what the live API returns.
tests/test_samples.py fails when samples no longer match the contract - rerun this script then.

Training cases only (load_case refuses held-out). Writes:
  samples/cards/<case>.json     Card (what samples/cards always held)
  samples/views/<case>__<user>.json   GET /cards/{id} as that user
  samples/queue/<view>__<user>.json   GET /queue
  samples/pcp/*.json             the PCP side: patients, a job, my referrals with a reply
  samples/README.md              which sample shows which state
"""
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["LANTERN_AUTH"] = "dev"
os.environ["LANTERN_USERS"] = os.path.join(ROOT, "config", "users.yaml")     # example users, never the local list
os.environ.pop("LANTERN_STORE", None)

import yaml  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from lantern.api import app as api  # noqa: E402
from lantern.api.store import InMemoryStore  # noqa: E402
from lantern.card import build_card  # noqa: E402
from lantern.cases import load_case  # noqa: E402
from lantern.chart import load_map  # noqa: E402
from lantern.llm import load_config, prepare  # noqa: E402

OUT = os.path.join(ROOT, "samples")
PATHWAY = json.load(open(os.path.join(ROOT, "pathways", "cardiology.json")))
FMAP = load_map(os.path.join(ROOT, "config", "fhir_map.yaml"))
REQUESTED = yaml.safe_load(open(os.path.join(ROOT, "cases", "requested_specialists.yaml"))) or {}

# case -> (run the saved answer comes from, status to build it as, what it shows)
PLAN = {
    "c001": ("baseline-openai-v1", "verified", "chest pain, urgent; assigned, tagged, comment + pending suggestion"),
    "c002": ("baseline-openai-v1", "verified", "chest pain, routine; sent as request_info -> waiting_on_pcp"),
    "c004": ("why-not-what-v1", "verified", "chest pain; the model RAISED urgency above the floor (urgent -> emergent)"),
    "c005": ("why-not-what-v1", "needs_manual_review", "model failed the checks twice: code parts only"),
    "c009": ("why-not-what-v1", "verified", "palpitations; PCP requested dr-lindqvist, who owns it; edits in progress"),
    "c017": ("baseline-openai-v1", "verified", "heart failure, soon; unassigned"),
    "c023": ("why-not-what-v1", "error", "the API failed: code parts only, rerun"),
    "c028": ("why-not-what-v1", "verified", "abnormal ECG, emergent floor; advise ER; sent book_visit"),
}


def rebuilt_card(cid, run, status):
    case = load_case(cid)
    if cid in REQUESTED:
        case["meta"]["requested_specialist"] = REQUESTED[cid]
    rec = json.load(open(os.path.join(ROOT, "runs", run, f"{cid}.json")))
    prep = prepare(PATHWAY, FMAP, case, load_config())
    attempts = rec["outcome"]["attempts"]
    answer = (attempts[-1].get("parsed") if attempts else None) if status == "verified" else None
    outcome = {"status": status, "answer": answer, "warnings": rec["outcome"].get("warnings", []),
               "urgency": rec["outcome"]["urgency"] if status == "verified" else prep["floor"],
               "attempts": attempts if status == "verified" else []}
    prov = {**rec["card"]["provenance"], "run_id": run}
    prov.pop("attempts", None)
    return build_card(case, prep, outcome, PATHWAY, prov)


def H(uid):
    return {"Authorization": f"Bearer dev:{uid}"}


def ok(r):
    assert r.status_code < 300, (r.request.url, r.status_code, r.text[:300])
    return r.json() if r.content else None


def write(rel, obj):
    p = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as fh:
        json.dump(obj, fh, indent=1, ensure_ascii=False)
        fh.write("\n")


def main():
    for sub in ("cards", "views", "queue", "pcp"):
        shutil.rmtree(os.path.join(OUT, sub), ignore_errors=True)
    api.store = store = InMemoryStore()
    c = TestClient(api.app)
    import datetime as dt
    from lantern.api.store import now
    for i, (cid, (run, status, _)) in enumerate(PLAN.items()):
        card = rebuilt_card(cid, run, status)
        write(f"cards/{cid}.json", card.model_dump(mode="json"))
        store.add_card(card, now() - dt.timedelta(days=3 + 4 * i))

    lead = H("lead-rivera")
    # c001: assigned, tagged, comment, pending suggestion
    ok(c.post("/cards/c001/assign", json={"user_id": "dr-okafor"}, headers=lead))
    ok(c.post("/cards/c001/tags", json={"user_id": "dr-haddad", "note": "Any HF angle?"}, headers=H("dr-okafor")))
    ok(c.post("/cards/c001/comments", json={"text": "Agree with urgent; ECG first."}, headers=H("dr-haddad")))
    t = [x["id"] for x in ok(c.get("/cards/c001", headers=lead))["card"]["tests"] if not x["prechecked"]][:1]
    ok(c.post("/cards/c001/suggestions", json={"changes": {"selected_tests": t + ["ecg"]}, "note": "Add stress test?"},
              headers=H("dr-haddad")))
    # c009: requested specialist owns it; draft edits
    ok(c.put("/cards/c009/specialist", headers=H("dr-lindqvist"),
             json={"selected_tests": ["ecg", "tsh"], "selected_options": [], "interim_plan_text": "Holter first.",
                   "urgency_confirmed": "urgent"}))
    # c002: request_info -> waiting_on_pcp
    ok(c.post("/cards/c002/assign", json={"user_id": "dr-chen"}, headers=lead))
    floor = ok(c.get("/cards/c002", headers=lead))["card"]["urgency"]["floor"]
    ok(c.put("/cards/c002/specialist", headers=H("dr-chen"), json={"urgency_confirmed": floor}))
    ok(c.post("/cards/c002/send", headers=H("dr-chen"), json={"outcome": "request_info",
                                                             "question": "Any prior ECG or stress test?"}))
    # c028: emergent, sent
    ok(c.post("/cards/c028/assign", json={"user_id": "dr-lindqvist"}, headers=lead))
    ok(c.put("/cards/c028/specialist", headers=H("dr-lindqvist"),
             json={"urgency_confirmed": "emergent", "interim_plan_text": "Spoke to PCP; patient to ED."}))
    ok(c.post("/cards/c028/send", headers=H("dr-lindqvist"), json={"outcome": "book_visit"}))

    views = {"c001": ["dr-okafor", "dr-haddad", "lead-rivera"], "c002": ["dr-chen"], "c004": ["lead-rivera"],
             "c005": ["lead-rivera"], "c009": ["dr-lindqvist"], "c017": ["lead-rivera"], "c023": ["lead-rivera"],
             "c028": ["dr-lindqvist"]}
    for cid, us in views.items():
        for u in us:
            write(f"views/{cid}__{u}.json", ok(c.get(f"/cards/{cid}", headers=H(u))))
    for v, u in (("all", "lead-rivera"), ("unassigned", "lead-rivera"), ("mine", "dr-okafor"),
                 ("tagged", "dr-haddad"), ("mine", "dr-lindqvist")):
        write(f"queue/{v}__{u}.json", ok(c.get(f"/queue?view={v}&state=any", headers=H(u))))

    # PCP side: a referral through the worker with a canned answer (no API call), then a reply
    from lantern.api import worker
    canned = {"text": json.dumps(json.load(open(os.path.join(ROOT, "runs", "baseline-openai-v1", "c017.json")))
                                 ["outcome"]["attempts"][-1]["parsed"]), "model_version": "canned", "seconds": 0,
              "usage": None}
    r = worker.Runner(lambda: api.store, provider=type("P", (), {"call": lambda self, req, feedback=None: canned})())
    r.submit = r.run
    api.runner = r
    pcp = H("pcp-nguyen")
    pats = ok(c.get("/referrals/patients", headers=pcp))
    write("pcp/patients.json", pats)
    p017 = load_case("c017")["meta"]["patient_id"]
    job = ok(c.post("/referrals", headers=pcp, json={
        "patient_id": p017, "reason": "heart_failure_symptoms", "requested_specialist": "dr-haddad",
        "note": "Ankle swelling for 3 weeks, now up to the knees, more breathless on stairs. Please advise."}))
    job = ok(c.get(f"/referrals/{job['job_id']}", headers=pcp))
    write("pcp/job_done.json", job)
    write("pcp/my_referrals_before_reply.json", ok(c.get("/referrals/mine", headers=pcp)))
    live = job["case_id"]
    v = ok(c.get(f"/cards/{live}", headers=H("dr-haddad")))
    ok(c.put(f"/cards/{live}/specialist", headers=H("dr-haddad"), json={
        "selected_tests": [x["id"] for x in v["card"]["tests"] if x["prechecked"]][:3],
        "interim_plan_text": "Likely fluid overload; check NT-proBNP and kidney panel this week, clinic in 2 weeks.",
        "urgency_confirmed": v["card"]["urgency"]["floor"]}))
    ok(c.post(f"/cards/{live}/send", headers=H("dr-haddad"), json={"outcome": "econsult_answer",
                                                                  "message": "Happy to see her after the labs."}))
    write(f"views/live__dr-haddad.json", ok(c.get(f"/cards/{live}", headers=H("dr-haddad"))))
    write("pcp/my_referrals_with_reply.json", ok(c.get("/referrals/mine", headers=pcp)))

    lines = ["# Samples (generated - do not edit by hand)", "",
             "Rebuild: `.venv/bin/python tools/make_samples.py` (no API calls). `tests/test_samples.py` fails when "
             "these no longer match the contract.", "",
             "Real API responses from the in-memory store, dev sign-in, example users (`config/users.yaml`). "
             "Training cases only. `days_waiting` / dates are relative to when they were generated.", "",
             "| Case | Status | Shows | Views |", "|---|---|---|---|"]
    for cid, (run, status, what) in PLAN.items():
        lines.append(f"| {cid} | {status} | {what} | {', '.join(views[cid])} |")
    lines += ["", "Also: `queue/` (mine / tagged / unassigned / all, state=any), `pcp/` (patients, a finished job, "
              "my referrals before and after the specialist's eConsult reply), `views/live__dr-haddad.json` "
              "(the PCP-submitted card, referred_by set, sent)."]
    with open(os.path.join(OUT, "README.md"), "w") as fh:
        fh.write("\n".join(lines) + "\n")
    print(f"wrote samples: {len(PLAN)} cards, {sum(len(v) for v in views.values()) + 1} views, 5 queues, 4 pcp files")


if __name__ == "__main__":
    main()
