"""Walk the demo's click path through a RUNNING API, the way the frontend will. Prints one line per step and
stops at the first thing that breaks.

    # terminal 1 (local, dev sign-in, Postgres):
    LANTERN_STORE=postgres LANTERN_AUTH=dev .venv/bin/uvicorn lantern.api.app:app
    # terminal 2:
    .venv/bin/python tools/smoke_live.py                    # everything, including one real model call (~30-90 s)
    .venv/bin/python tools/smoke_live.py --no-llm           # skip the PCP submission (no model call, no cost)

It CHANGES the data (assigns, edits and sends a card; adds a PCP referral), so run tools/demo_reset.py afterwards.
Dev sign-in only (tokens "dev:<user id>"): a deployed site with real sign-in refuses these on purpose.
"""
import argparse
import sys
import time

import httpx

LEAD, SPEC, EP, PCP = "lead-rivera", "dr-okafor", "dr-lindqvist", "pcp-nguyen"
NOTE = ("62 year old with 3 weeks of intermittent fast irregular heartbeat, worse with coffee, no fainting or chest "
        "pain. Pulse irregular at 96 today. Please advise on work-up and whether a blood thinner is needed.")


class Smoke:
    def __init__(self, base):
        self.c = httpx.Client(base_url=base.rstrip("/"), timeout=30)
        self.n = 0

    def call(self, user, method, path, want=200, **kw):
        r = self.c.request(method, path, headers={"Authorization": f"Bearer dev:{user}"}, **kw)
        if r.status_code != want:
            sys.exit(f"FAIL {method} {path} as {user}: {r.status_code} (wanted {want}) {r.text[:300]}")
        return r.json() if r.content else None

    def ok(self, what):
        self.n += 1
        print(f"  ok {self.n:2d}  {what}")


def specialist_flow(s):
    for u, role in [(LEAD, "triage_lead"), (SPEC, "specialist"), (PCP, "pcp")]:
        me = s.call(u, "GET", "/me")
        assert me["role"] == role, me
    s.ok("sign-in: lead, specialist and PCP resolve to the right roles")

    q = s.call(LEAD, "GET", "/queue", params={"view": "all"})
    assert q, "queue is empty - run tools/demo_reset.py first"
    tiers = [r["tier"] for r in q]
    order = ["emergent", "urgent", "soon", "routine"]
    assert tiers == sorted(tiers, key=order.index), "queue not sorted by tier"
    s.ok(f"queue: {len(q)} open referrals, sorted by tier ({tiers.count('emergent')} emergent pinned at the top)")

    s.call(PCP, "GET", "/queue", want=403)
    s.ok("PCP is kept out of the queue (403)")

    row = next((r for r in s.call(LEAD, "GET", "/queue", params={"view": "unassigned"}) if r["tier"] != "emergent"),
               None)
    assert row, "no unassigned non-emergent card to work on"
    cid = row["case_id"]
    s.call(LEAD, "POST", f"/cards/{cid}/assign", json={"user_id": SPEC})
    assert cid in {r["case_id"] for r in s.call(SPEC, "GET", "/queue")}
    s.ok(f"lead assigns {cid} to {SPEC}; it shows in their queue")

    v = s.call(SPEC, "GET", f"/cards/{cid}")
    card = v["card"]
    assert v["can_edit"] and card["status"] == "verified", (v["can_edit"], card["status"])
    found = [f for f in card["chart"] if f["found"]]
    assert found and all(i["ref"] for f in found for i in f["items"]), "chart facts without a source record"
    assert all(c["ref"] for c in card["cited_facts"])
    assert v["specialist"]["selected_options"] == [], "options must start unticked"
    s.ok(f"card opens: {len(found)} chart facts and {len(card['cited_facts'])} cited facts, all with sources; "
         f"{len(card['tests'])} tests, {len(card['options'])} options (none ticked)")

    body = {"selected_tests": [t["id"] for t in card["tests"] if t["prechecked"]][:3],
            "selected_options": [card["options"][0]["id"]], "urgency_confirmed": card["urgency"]["floor"],
            "interim_plan_text": "Smoke test plan text.", "chosen_fit": "econsult_enough"}
    saved = s.call(SPEC, "PUT", f"/cards/{cid}/specialist", json=body)["specialist"]
    assert saved["interim_plan_text"] == body["interim_plan_text"]
    s.ok("specialist ticks tests, picks an option, confirms urgency, writes the plan - saved")

    s.call(SPEC, "POST", "/events", want=204, json={"type": "card_opened", "case_id": cid})
    s.ok("click events are accepted")

    sent = s.call(SPEC, "POST", f"/cards/{cid}/send", json={"outcome": "econsult_answer", "message": "Smoke test"})
    assert sent["state"] == "sent" and not sent["can_edit"]
    s.call(SPEC, "PUT", f"/cards/{cid}/specialist", want=409, json=body)
    s.ok("send to PCP: card is locked afterwards (edits get 409)")


def pcp_flow(s, timeout):
    pts, reasons = s.call(PCP, "GET", "/referrals/patients"), s.call(PCP, "GET", "/referrals/reasons")
    assert pts and reasons
    s.ok(f"PCP form: {len(pts)} demo patients, {len(reasons)} referral reasons")

    reason = next((r["id"] for r in reasons if r["id"].startswith("palpitations")), reasons[0]["id"])
    job = s.call(PCP, "POST", "/referrals", want=202,
                 json={"patient_id": pts[0]["patient_id"], "reason": reason, "note": NOTE, "requested_specialist": EP})
    t0 = time.time()
    while job["status"] in ("queued", "running"):
        if time.time() - t0 > timeout:
            sys.exit(f"FAIL job {job['job_id']} still {job['status']} after {timeout}s")
        time.sleep(2)
        job = s.call(PCP, "GET", f"/referrals/{job['job_id']}")
    if job["status"] != "done":
        sys.exit(f"FAIL job {job['job_id']} {job['status']}: {job.get('error')}")
    cid = job["case_id"]
    s.ok(f"PCP submits a referral -> card {cid} built in {time.time() - t0:.0f}s (one real model call)")

    v = s.call(EP, "GET", f"/cards/{cid}")
    assert v["owner"] and v["owner"]["id"] == EP, v["owner"]
    assert cid in {r["case_id"] for r in s.call(EP, "GET", "/queue")}
    s.ok(f"it lands in {EP}'s queue (requested by the PCP), status {v['card']['status']}, "
         f"tier {v['card']['urgency']['final']} (floor {v['card']['urgency']['floor']})")

    s.call(EP, "PUT", f"/cards/{cid}/specialist", json={**v["specialist"],
                                                          "urgency_confirmed": v["card"]["urgency"]["floor"]})
    s.call(EP, "POST", f"/cards/{cid}/send", json={"outcome": "request_info", "question": "Any prior ECG?"})
    mine = {m["case_id"]: m for m in s.call(PCP, "GET", "/referrals/mine")}
    reply = mine[cid]["reply"]
    assert reply["question"] == "Any prior ECG?" and reply["tests_requested"] == [] and reply["plan_text"] == ""
    s.call(PCP, "GET", f"/cards/{cid}", want=403)
    s.ok("specialist asks a question -> PCP sees only the question; PCP can't open the card (403)")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://localhost:8000")
    ap.add_argument("--no-llm", action="store_true", help="skip the PCP submission (no model call)")
    ap.add_argument("--timeout", type=int, default=240, help="seconds to wait for the PCP job")
    a = ap.parse_args()
    s = Smoke(a.base)
    try:
        s.c.get("/me")
    except httpx.ConnectError:
        sys.exit(f"FAIL nothing is listening at {a.base} - start the API first (see the top of this file)")
    print(f"smoke test against {a.base}")
    specialist_flow(s)
    if not a.no_llm:
        pcp_flow(s, a.timeout)
    print(f"PASS: {s.n} steps. Now reset the demo: .venv/bin/python tools/demo_reset.py runs/baseline-v4 --yes")


if __name__ == "__main__":
    main()
