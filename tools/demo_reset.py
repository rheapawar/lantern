"""Reset the app database to the demo starting state. DESTRUCTIVE: wipes every referral, card, tag, comment,
suggestion, send, event and job, then re-imports one run and sets up the scene below.

    .venv/bin/python tools/demo_reset.py runs/baseline-v4 --yes

The scene (synthetic patients only; every written text is demo text typed "as" a persona, never Lantern output):
  - days waiting look real: urgent/emergent arrived in the last few days, routine ones spread over ~5 weeks
  - each referral belongs to one of the two demo PCPs, so "My referrals" has a list
  - a few cards assigned; one half-worked (tests ticked, plan started, a colleague tagged and a comment)
  - one already answered by eConsult and one waiting on the PCP, so the PCP side has replies to show
  - the emergent cases stay new and unassigned: they sit pinned at the top of the queue

Writes go through PostgresStore (the same methods the API uses), and every send is checked against the same
rules the API's send route applies, so the demo never shows a state the real app couldn't reach.
"""
import argparse
import datetime as dt
import glob
import json
import os
import sys

from sqlalchemy import delete

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lantern.api import auth  # noqa: E402
from lantern.api.store import now  # noqa: E402
from lantern.card import Card, SpecialistInput  # noqa: E402
from lantern.db.models import TIERS, CardRow, EventRow, JobRow, Referral  # noqa: E402

TIER_RANK = {t: i for i, t in enumerate(TIERS)}      # same order as the API's TIER_RANK

PCPS = ("pcp-nguyen", "pcp-adeyemi")
MAIN_PCP = "pcp-nguyen"                       # the PCP you sign in as during the demo

# days waiting by suggested tier: (smallest, largest); the case id picks a spot inside the range
DAYS_BY_TIER = {"emergent": (0, 1), "urgent": (1, 6), "soon": (4, 14), "routine": (3, 38)}

SCENE = {
    "assign": {"c012": "dr-lindqvist", "c023": "dr-haddad", "c031": "dr-okafor", "c001": "dr-moreau"},
    "in_progress": {
        "c012": {"by": "dr-lindqvist",
                 "input": {"selected_options": ["anticoag_decision"], "urgency_confirmed": "urgent",
                           "interim_plan_text": "Monitor and echo before the visit. Discuss blood thinner at"},
                 "tag": ("dr-okafor", "lead-rivera", "Second opinion on the ECG?"),
                 "comment": ("dr-lindqvist", "Booked monitor; waiting on TSH before deciding on rate control.")},
    },
    "sent": {
        "c038": {"by": "dr-chen", "outcome": "econsult_answer", "fit": "econsult_enough",
                 "tests": ["electrolytes", "tsh", "cbc", "urinalysis", "ecg", "out_of_office_bp"],
                 "options": ["home_bp_log", "adherence_check"], "urgency": "routine",
                 "plan": "No visit needed for now. Please order the labs ticked above and ask the patient to keep "
                         "a home BP log for two weeks; check how they take their current medicines. Send me the "
                         "log and results by eConsult and I'll advise on next steps.",
                 "message": "Thanks for the clear referral - see plan."},
        "c014": {"by": "dr-lindqvist", "outcome": "request_info", "fit": None, "urgency": "routine",
                 "question": "Before I decide on monitoring: has the patient had a thyroid test in the last year, "
                             "and how often do the palpitations happen (daily, weekly)?"},
    },
}


def _spot(case_id, lo, hi):
    """A fixed spot in [lo, hi] for this case (same every reset)."""
    return lo + sum(map(ord, case_id)) % (hi - lo + 1)


def wipe(store):
    """Referrals cascade to cards, tags, comments, suggestions and sends; events and jobs have no foreign key."""
    with store.Session.begin() as s:
        for table in (EventRow, JobRow, CardRow, Referral):
            s.execute(delete(table))


def load(store, run_dir, users, sent=()):
    with open(os.path.join(run_dir, "manifest.json")) as fh:
        if json.load(fh).get("final"):
            raise SystemExit("refused: held-out (--final) runs never go into the app database")
    cards = []
    for f in sorted(glob.glob(os.path.join(run_dir, "c*.json"))):
        with open(f) as fh:
            card = Card.model_validate(json.load(fh)["card"])
        if card.requested_specialist and card.requested_specialist not in users:
            card = card.model_copy(update={"requested_specialist": None})
        cards.append(card)
    for i, card in enumerate(cards):
        lo, hi = DAYS_BY_TIER[card.urgency.final]
        received = now() - dt.timedelta(days=_spot(card.case_id, lo, hi), hours=_spot(card.case_id, 1, 9))
        pcp = MAIN_PCP if card.case_id in sent else PCPS[i % len(PCPS)]
        store.add_card(card, received_at=received, referred_by=pcp)
    return {c.case_id: c for c in cards}


def check_send(card, si, outcome, redirect_to=None):
    """The send route's rules (lantern/api/app.py send); a scene that breaks them is a bug in this file."""
    problems = []
    if si.urgency_confirmed is None:
        problems.append("no confirmed urgency")
    elif TIER_RANK[si.urgency_confirmed] > TIER_RANK[card.urgency.floor] and not si.urgency_note.strip():
        problems.append("below the floor without an urgency note")
    if outcome == "econsult_answer" and not si.interim_plan_text.strip():
        problems.append("eConsult answer without plan text")
    if outcome == "redirect" and redirect_to not in card.fit.choices:
        problems.append("redirect target is not a fit choice")
    if problems:
        raise SystemExit(f"{card.case_id}: scene breaks the send rules: {'; '.join(problems)}")


def _ids(card, kind, ids):
    known = {x.id for x in getattr(card, kind)}
    missing = [i for i in ids if i not in known]
    if missing:
        raise SystemExit(f"{card.case_id}: {kind} not on this card: {missing}")
    return list(ids)


def stage(store, cards, users, scene):
    def need(case_id, user_id):
        if case_id not in cards:
            raise SystemExit(f"{case_id} is not in this run")
        if user_id not in users:
            raise SystemExit(f"user {user_id} is not in the user list ({auth.users_file()})")

    for cid, uid in scene["assign"].items():
        need(cid, uid)
        store.assign(cid, uid)
    for cid, x in scene["in_progress"].items():
        need(cid, x["by"])
        card, base = cards[cid], store.get(cid).specialist.model_dump()
        _ids(card, "options", x["input"].get("selected_options", []))
        store.save_input(cid, SpecialistInput(**(base | x["input"])))
        if x.get("tag"):
            store.add_tag(cid, *x["tag"])
        if x.get("comment"):
            store.add_comment(cid, *x["comment"])
    for cid, x in scene["sent"].items():
        need(cid, x["by"])
        card = cards[cid]
        store.assign(cid, x["by"])
        si = store.get(cid).specialist.model_dump()
        if "tests" in x:
            si["selected_tests"] = _ids(card, "tests", x["tests"])
        si.update(selected_options=_ids(card, "options", x.get("options", [])), urgency_confirmed=x["urgency"],
                  interim_plan_text=x.get("plan", ""), chosen_fit=x.get("fit"))
        si = SpecialistInput(**si)
        check_send(card, si, x["outcome"])
        store.save_input(cid, si)
        store.send(cid, {"outcome": x["outcome"], "by": x["by"], "at": now() - dt.timedelta(hours=3),
                         "question": x.get("question"), "message": x.get("message"), "specialist": si})


def reset(store, run_dir, scene=SCENE, users=None):
    users = set(auth.users()) if users is None else set(users)
    wipe(store)
    cards = load(store, run_dir, users, sent=scene["sent"])
    stage(store, cards, users, scene)
    recs = store.all()
    return {"cards": len(recs), "by_state": {s: sum(r.state == s for r in recs) for s in
                                              ("new", "in_progress", "waiting_on_pcp", "sent")},
            "emergent": sorted(r.card.case_id for r in recs if r.card.urgency.final == "emergent")}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run_dir")
    ap.add_argument("--yes", action="store_true", help="really wipe the database and reset it")
    ap.add_argument("--if-empty", action="store_true",
                    help="only when the database has no referrals yet (first start of a deployment); never wipes")
    a = ap.parse_args()
    from lantern.db.store import PostgresStore
    store = PostgresStore()
    if a.if_empty:
        if store.all():
            print("demo data already loaded - left as it is")
            return
        print(reset(store, a.run_dir))
        return
    if not a.yes:
        raise SystemExit(f"this wipes every referral and workflow row in {store.engine.url.database!r} "
                         "and resets the demo; run again with --yes")
    print(reset(store, a.run_dir))


if __name__ == "__main__":
    main()
