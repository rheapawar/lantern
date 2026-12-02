"""Lantern API - route SIGNATURES (the contract the frontend builds against). Bodies marked TODO are yours.

Run locally against a pipeline run, with dev sign-in:

    LANTERN_AUTH=dev LANTERN_RUN=runs/<run_id> .venv/bin/uvicorn lantern.api.app:app --reload
    curl -H "Authorization: Bearer dev:lead-rivera" localhost:8000/queue?view=all

OpenAPI spec (frontend types): GET /openapi.json. When you fill in the bodies, permissions (who may do what)
live here, in one place - the table in lantern/api/README.md is the spec:
  triage lead: everything read; assign; tag
  owner:       edit specialist input, send, tag, accept/reject suggestions
  tagged:      read, comment, suggest
  anyone else: queue rows only (no card detail)
"""
import functools
import os
import re
import uuid
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from lantern.api import auth, worker
from lantern.api.auth import current_user
from lantern.api.models import (API_VERSION, AssignIn, CardView, Comment, CommentIn, DemoPatient, EventIn, Job,
                                PcpReferral, PcpReply, QueueRow, ReasonOption,
                                ReferralIn, Sent, SendIn, Suggestion, SuggestionIn, Tag, TagIn, TagSuggestion,
                                User, UserRef)
from lantern.api.store import InMemoryStore, now
from lantern.card import SpecialistInput
from lantern.cases import ROOT


@asynccontextmanager
async def lifespan(_app):
    auth.check_config()                           # refuses dev sign-in in production; stops on bad OIDC config
    run = os.environ.get("LANTERN_RUN")
    if run:
        store.load_run(run, known_users=set(auth.users()))
    store.fail_unfinished_jobs(worker.RESTARTED)
    yield


app = FastAPI(title="Lantern API", version=API_VERSION, lifespan=lifespan)
# Browsers may call the API from: LANTERN_CORS (comma-separated origins) when set; otherwise only a frontend dev
# server on this machine, any port (Vite moves to 5174+ when 5173 is taken).
_cors = os.environ.get("LANTERN_CORS", "").strip()
app.add_middleware(CORSMiddleware,
                   allow_origins=[o.strip() for o in _cors.split(",") if o.strip()] if _cors else [],
                   allow_origin_regex=None if _cors else r"http://(localhost|127\.0\.0\.1)(:\d+)?",
                   allow_methods=["*"], allow_headers=["*"])


def make_store():
    """LANTERN_STORE=postgres -> PostgresStore (DATABASE_URL in .env); otherwise in memory (tests, frontend work)."""
    if os.environ.get("LANTERN_STORE", "memory") == "postgres":
        from lantern.db.store import PostgresStore
        return PostgresStore()
    return InMemoryStore()


store = make_store()
runner = worker.Runner(lambda: store)        # turns PCP referrals into cards in the background


def todo(what):
    raise HTTPException(501, f"not built yet: {what}")


# --- permission helpers (the README table is the spec; all permission logic lives here) ---------------

def forbid_unless(ok, message):
    if not ok:
        raise HTTPException(403, message)


def record(case_id):
    """The case's store record, or 404. Runs before any permission check."""
    rec = store.get(case_id)
    if rec is None:
        raise HTTPException(404, f"no such card: {case_id}")
    return rec


def relation(rec, user):
    """'owner', 'tagged' or 'none'. A triage lead who is neither is 'none' (lead rights show as can_assign)."""
    if rec.owner == user.id:
        return "owner"
    if any(t["user"] == user.id for t in rec.tags):
        return "tagged"
    return "none"


def is_lead(user):
    return user.role == "triage_lead"


def is_pcp(user):
    return user.role == "pcp"


def known_clinician(user_id):
    """422 unless the id is a specialist or triage lead (PCPs can't own, be tagged on, or be requested)."""
    u = auth.users().get(known_user(user_id))
    if u.role == "pcp":
        raise HTTPException(422, f"{user_id} is a PCP, not a specialist")
    return user_id


def can_view(rec, user):
    """Owner, tagged specialists and triage leads open cards; anyone else (PCPs included) gets 403."""
    return not is_pcp(user) and (relation(rec, user) != "none" or is_lead(user))


def can_edit(rec, user):
    """Owner, and not sent. 'waiting_on_pcp' (request_info) stays editable."""
    return relation(rec, user) == "owner" and rec.state != "sent"


def can_see_tag_suggestions(rec, user):
    return relation(rec, user) in ("owner", "tagged") or is_lead(user)


def known_user(user_id):
    """422 unless the id is in config/users.yaml."""
    if user_id not in auth.users():
        raise HTTPException(422, f"unknown user: {user_id}")
    return user_id


def not_locked(rec, what):
    """409 once the card is sent ('waiting_on_pcp' is not locked)."""
    if rec.state == "sent":
        raise HTTPException(409, f"this card has been sent; {what} is locked")


def check_ids(card, changes: dict):
    """422 unless every ticked test/option and the chosen fit belong to THIS card (used by edit and suggest)."""
    bad = []
    tests, options = {t.id for t in card.tests}, {o.id for o in card.options}
    bad += [f"test '{t}'" for t in (changes.get("selected_tests") or []) if t not in tests]
    bad += [f"option '{o}'" for o in (changes.get("selected_options") or []) if o not in options]
    if changes.get("chosen_fit") and changes["chosen_fit"] not in card.fit.choices:
        bad.append(f"fit '{changes['chosen_fit']}'")
    if bad:
        raise HTTPException(422, "not on this card: " + ", ".join(bad))


def ref(user_id):
    """UserRef for a user id; an id missing from config/users.yaml shows as itself instead of crashing."""
    if user_id is None:
        return None
    u = auth.users().get(user_id)
    return UserRef(id=u.id, name=u.name, subspecialty=u.subspecialty) if u else UserRef(id=user_id, name=user_id)


def days_waiting(rec):
    """Whole days from received to now - or to the send time, once sent."""
    end = rec.sent["at"] if rec.sent and rec.state == "sent" else now()
    return max(0, (end - rec.received_at).days)


TIER_RANK = {"emergent": 0, "urgent": 1, "soon": 2, "routine": 3}
SUMMARY_MAX = 200


def row_summary(card):
    """The model's one-line summary, or - when the model failed - the referral note's first sentence."""
    if card.summary:
        return card.summary
    text = " ".join(card.note.split())
    m = re.search(r"(?<=[.!?])\s", text)
    first = text[:m.start()] if m else text
    return first if len(first) <= SUMMARY_MAX else first[:SUMMARY_MAX - 1].rstrip() + "…"


def queue_row(rec, user):
    c = rec.card
    return QueueRow(case_id=c.case_id, tier=c.urgency.final, advise_er=c.urgency.advise_er, age=c.age, sex=c.sex,
                    reason_label=c.reason_label, summary=row_summary(c), status=c.status, state=rec.state,
                    days_waiting=days_waiting(rec), owner=ref(rec.owner), requested_specialist=ref(rec.requested),
                    referred_by=ref(rec.referred_by),
                    tagged=[ref(t["user"]) for t in rec.tags], my_relation=relation(rec, user))


def in_view(rec, view_name, user):
    if view_name == "mine":
        return rec.owner == user.id
    if view_name == "tagged":
        return any(t["user"] == user.id for t in rec.tags)
    if view_name == "unassigned":
        return rec.owner is None
    return True                                     # 'all'


def in_state(rec, state):
    if state == "open":
        return rec.state != "sent"                  # waiting_on_pcp is still open
    if state == "sent":
        return rec.state == "sent"
    return True                                     # 'any'


@functools.lru_cache(maxsize=1)
def profile_facts() -> list[str]:
    """The 'general profile' fact ids from config/fhir_map.yaml (display only)."""
    from lantern.chart import load_map
    m = load_map(os.path.join(ROOT, "config", "fhir_map.yaml"))
    return [f for f in m.get("profile_facts", []) if f in m["facts"]]


def view(rec, user):
    """The CardView the screen gets. Copies and converts only (ids -> UserRefs); no decisions."""
    return CardView(
        profile_facts=profile_facts(),
        card=rec.card, state=rec.state, received_at=rec.received_at, days_waiting=days_waiting(rec),
        owner=ref(rec.owner), requested_specialist=ref(rec.requested), referred_by=ref(rec.referred_by),
        tags=[Tag(user=ref(t["user"]), by=ref(t["by"]), at=t["at"], note=t.get("note")) for t in rec.tags],
        tag_suggestions=[] if can_see_tag_suggestions(rec, user) else [],      # built in a later step
        specialist=rec.specialist,
        comments=[Comment(id=c["id"], author=ref(c["author"]), at=c["at"], text=c["text"]) for c in rec.comments],
        suggestions=[Suggestion(id=s["id"], author=ref(s["author"]), at=s["at"], changes=s["changes"],
                                note=s.get("note"), status=s["status"], decided_by=ref(s.get("decided_by")),
                                decided_at=s.get("decided_at")) for s in rec.suggestions],
        sent=Sent(**{**rec.sent, "by": ref(rec.sent["by"])}) if rec.sent else None,
        my_relation=relation(rec, user), can_edit=can_edit(rec, user), can_assign=is_lead(user))


# --- who am I / who's on the team (done: use these as the pattern) ---------------------------------

@app.get("/health", include_in_schema=False)
def health():
    """For the host's health check: no sign-in, no data. 'db' is checked when the store is Postgres."""
    out = {"ok": True, "api_version": API_VERSION}
    engine = getattr(store, "engine", None)
    if engine is not None:
        from sqlalchemy import text
        try:
            with engine.connect() as c:
                c.execute(text("SELECT 1"))
            out["db"] = "ok"
        except Exception as e:                        # report, don't crash: the host restarts us on failure
            out.update(ok=False, db=type(e).__name__)
            raise HTTPException(503, out)
    return out


@app.get("/me", response_model=User)
def me(user: User = Depends(current_user)):
    return user


@app.get("/specialists", response_model=list[User])
def specialists(user: User = Depends(current_user)):
    return [u for u in auth.users().values() if u.role != "pcp"]      # the clinical team (pickers for assign/tag)


# --- queue -------------------------------------------------------------------------------------------

@app.get("/queue", response_model=list[QueueRow])
def queue(view: Literal["mine", "tagged", "unassigned", "all"] = "mine",
          state: Literal["open", "sent", "any"] = "open", user: User = Depends(current_user)):
    """Rows sorted by tier (emergent first), then longest wait. 'unassigned' and 'all' are for triage leads only."""
    forbid_unless(not is_pcp(user), "PCPs see their referrals at /referrals/mine")
    forbid_unless(view not in ("unassigned", "all") or is_lead(user),
                  f"the '{view}' queue is for triage leads only")
    recs = [r for r in store.all() if in_view(r, view, user) and in_state(r, state)]
    recs.sort(key=lambda r: (TIER_RANK[r.card.urgency.final], -days_waiting(r), r.received_at))
    return [queue_row(r, user) for r in recs]


# --- one card ----------------------------------------------------------------------------------------

@app.get("/cards/{case_id}", response_model=CardView)
def get_card(case_id: str, user: User = Depends(current_user)):
    """Owner, tagged specialists and triage leads only."""
    rec = record(case_id)
    forbid_unless(can_view(rec, user), "you can't open this card: only its owner, tagged specialists and "
                                       "triage leads can")
    return view(rec, user)


@app.put("/cards/{case_id}/specialist", response_model=CardView)
def save_input(case_id: str, body: SpecialistInput, user: User = Depends(current_user)):
    """Owner only, not after sending. Ids must be on this card. A draft may lack the urgency note; send checks it."""
    rec = record(case_id)
    forbid_unless(relation(rec, user) == "owner", "only the owner edits the card; tagged specialists can suggest")
    not_locked(rec, "editing")
    check_ids(rec.card, body.model_dump())
    store.save_input(case_id, body)
    return view(record(case_id), user)     # re-read: the response shows the saved state


@app.post("/cards/{case_id}/send", response_model=CardView)
def send(case_id: str, body: SendIn, user: User = Depends(current_user)):
    """Owner only. Needs confirmed urgency (and an urgency note if it is below the red-flag floor);
    econsult_answer needs plan text; redirect_to must be a fit choice.
    request_info keeps the card editable; the other outcomes lock it."""
    rec = record(case_id)
    forbid_unless(relation(rec, user) == "owner", "only the owner can send the card")
    not_locked(rec, "sending")
    si, floor = rec.specialist, rec.card.urgency.floor
    problems = []
    if si.urgency_confirmed is None:
        problems.append("confirm the urgency before sending")
    elif TIER_RANK[si.urgency_confirmed] > TIER_RANK[floor] and not si.urgency_note.strip():
        problems.append(f"urgency '{si.urgency_confirmed}' is below the red-flag floor '{floor}': "
                        "add an urgency note saying why")
    if body.outcome == "econsult_answer" and not si.interim_plan_text.strip():
        problems.append("an eConsult answer needs the plan text")
    if body.outcome == "redirect" and body.redirect_to not in rec.card.fit.choices:
        problems.append(f"redirect_to '{body.redirect_to}' is not one of this card's fit choices")
    if problems:
        raise HTTPException(422, "; ".join(problems))
    store.send(case_id, {"outcome": body.outcome, "by": user.id, "at": now(), "redirect_to": body.redirect_to,
                         "question": body.question, "message": body.message,
                         "specialist": si.model_copy(deep=True)})
    return view(record(case_id), user)     # re-read: the response shows the saved state


# --- allocation and tagging --------------------------------------------------------------------------

@app.post("/cards/{case_id}/assign", response_model=CardView)
def assign(case_id: str, body: AssignIn, user: User = Depends(current_user)):
    """Triage lead only; not after sending. The new owner is dropped from the tags."""
    rec = record(case_id)
    forbid_unless(is_lead(user), "only a triage lead can assign cards")
    not_locked(rec, "assignment")
    store.assign(case_id, known_clinician(body.user_id))
    return view(record(case_id), user)     # re-read: the response shows the saved state


@app.post("/cards/{case_id}/tags", response_model=CardView)
def add_tag(case_id: str, body: TagIn, user: User = Depends(current_user)):
    """Owner or triage lead; still allowed after sending. Tagging the owner is refused; re-tagging is a no-op."""
    rec = record(case_id)
    forbid_unless(relation(rec, user) == "owner" or is_lead(user), "only the owner or a triage lead can tag")
    if known_clinician(body.user_id) == rec.owner:
        raise HTTPException(422, f"{body.user_id} already owns this card")
    store.add_tag(case_id, body.user_id, user.id, body.note)
    return view(record(case_id), user)     # re-read: the response shows the saved state


@app.delete("/cards/{case_id}/tags/{user_id}", response_model=CardView)
def remove_tag(case_id: str, user_id: str, user: User = Depends(current_user)):
    """Owner, triage lead, or the tagged person themselves; still allowed after sending."""
    rec = record(case_id)
    forbid_unless(relation(rec, user) == "owner" or is_lead(user) or user_id == user.id,
                  "only the owner, a triage lead or the tagged person can remove a tag")
    if not any(t["user"] == user_id for t in rec.tags):
        raise HTTPException(404, f"{user_id} is not tagged on this card")
    store.remove_tag(case_id, user_id)
    return view(record(case_id), user)     # re-read: the response shows the saved state


# --- comments and suggestions ------------------------------------------------------------------------

@app.post("/cards/{case_id}/comments", response_model=CardView)
def comment(case_id: str, body: CommentIn, user: User = Depends(current_user)):
    """Anyone who can open the card; still allowed after sending."""
    rec = record(case_id)
    forbid_unless(can_view(rec, user), "you can't open this card, so you can't comment on it")
    store.add_comment(case_id, user.id, body.text)
    return view(record(case_id), user)     # re-read: the response shows the saved state


@app.post("/cards/{case_id}/suggestions", response_model=CardView)
def suggest(case_id: str, body: SuggestionIn, user: User = Depends(current_user)):
    """Tagged specialists only (the owner edits directly); not after sending. Ids must be on this card."""
    rec = record(case_id)
    rel = relation(rec, user)
    forbid_unless(rel == "tagged", "the owner edits the card directly" if rel == "owner"
                  else "only tagged specialists can suggest changes")
    not_locked(rec, "suggesting")
    changes = body.changes.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(422, "a suggestion needs at least one change")
    check_ids(rec.card, changes)
    store.add_suggestion(case_id, user.id, changes, body.note)
    return view(record(case_id), user)     # re-read: the response shows the saved state


@app.post("/cards/{case_id}/suggestions/{sid}/{decision}", response_model=CardView)
def decide(case_id: str, sid: str, decision: Literal["accept", "reject"], user: User = Depends(current_user)):
    """Owner only; not after sending; a suggestion is decided once. Accepting merges it into the owner's input."""
    rec = record(case_id)
    forbid_unless(relation(rec, user) == "owner", "only the owner can accept or reject suggestions")
    not_locked(rec, "deciding suggestions")
    s = next((x for x in rec.suggestions if x["id"] == sid), None)
    if s is None:
        raise HTTPException(404, f"no such suggestion: {sid}")
    if s["status"] != "pending":
        raise HTTPException(409, f"this suggestion was already {s['status']}")
    store.decide_suggestion(case_id, sid, decision == "accept", user.id)
    return view(record(case_id), user)     # re-read: the response shows the saved state


# --- events and live demo ----------------------------------------------------------------------------

@app.post("/events", status_code=204)
def event(body: EventIn, user: User = Depends(current_user)):
    """Anyone signed in; an event about a card needs permission to open that card. Server time is stored too."""
    if body.case_id is not None:
        forbid_unless(can_view(record(body.case_id), user), "you can't open this card, so you can't log events on it")
    store.log_event(user.id, body.model_dump())


_demo_patients = {}


def demo_patient_list():
    """Built once per process from the training cases' charts (runner.patients / runner.source)."""
    key = id(runner)
    if key not in _demo_patients:
        _demo_patients.clear()
        _demo_patients[key] = sorted((worker.describe_patient(runner.source(cid)) | {"patient_id": pid}
                                      for pid, cid in runner.patients().items()),
                                     key=lambda p: (p["age"] or 0, p["patient_id"]))
    return _demo_patients[key]


def job_view(job):
    return Job(job_id=job["job_id"], status=job["status"], case_id=job["case_id"], error=job["error"],
               reason=job["reason"], submitted_by=ref(job["submitted_by"]), submitted_at=job["submitted_at"])


def pcp_referral(rec):
    """What a PCP sees: status and the reply - never the specialist card itself."""
    reply = None
    if rec.sent:
        si = rec.sent["specialist"]
        si = si if hasattr(si, "selected_tests") else SpecialistInput.model_validate(si)
        tests = {t.id: t.name for t in rec.card.tests}
        options = {o.id: o.text for o in rec.card.options}
        # request_info is a question, not a decision: the card's ticks and plan are still a draft (and start as
        # the pathway pre-ticks), so the PCP gets only the question - never tests, options or plan text
        decided = rec.sent["outcome"] != "request_info"
        reply = PcpReply(outcome=rec.sent["outcome"], at=rec.sent["at"], by=ref(rec.sent["by"]),
                         urgency=si.urgency_confirmed, question=rec.sent.get("question"),
                         message=rec.sent.get("message"), redirect_to=rec.sent.get("redirect_to"),
                         plan_text=si.interim_plan_text if decided else "",
                         tests_requested=[tests.get(t, t) for t in si.selected_tests] if decided else [],
                         options_chosen=[options.get(o, o) for o in si.selected_options] if decided else [])
    return PcpReferral(case_id=rec.card.case_id, reason_label=rec.card.reason_label, submitted_at=rec.received_at,
                       state=rec.state, requested_specialist=ref(rec.requested), handled_by=ref(rec.owner),
                       reply=reply)


# --- referrals: the thin PCP side (stands in for the EHR sending a referral order) ---------------------
# Static paths are declared before /referrals/{job_id} so they aren't read as a job id.

@app.get("/referrals/patients", response_model=list[DemoPatient])
def demo_patients(user: User = Depends(current_user)):
    """PCPs (and triage leads): the synthetic patients a referral can be written for."""
    forbid_unless(is_pcp(user) or is_lead(user), "only PCPs and triage leads submit referrals")
    return [DemoPatient(**p) for p in demo_patient_list()]


@app.get("/referrals/reasons", response_model=list[ReasonOption])
def referral_reasons(user: User = Depends(current_user)):
    """PCPs (and triage leads): the referral reasons to choose from, in pathway order."""
    forbid_unless(is_pcp(user) or is_lead(user), "only PCPs and triage leads submit referrals")
    return [ReasonOption(id=rid, label=r["label"]) for rid, r in worker._pathway()["reasons"].items()]


@app.get("/referrals/mine", response_model=list[PcpReferral])
def my_referrals(user: User = Depends(current_user)):
    """PCPs: the referrals they submitted - where each is, and the specialist's reply once sent."""
    forbid_unless(is_pcp(user), "this list is for PCPs")
    recs = sorted(store.referrals_by(user.id), key=lambda r: r.received_at, reverse=True)
    return [pcp_referral(r) for r in recs]


@app.post("/referrals", response_model=Job, status_code=202)
def new_referral(body: ReferralIn, user: User = Depends(current_user)):
    """PCPs only. Queues a background job: retriever -> red-flag floor -> LLM -> verifier -> card in the queue."""
    forbid_unless(is_pcp(user), "only PCPs submit referrals")
    if body.reason not in worker._pathway()["reasons"]:
        raise HTTPException(422, f"unknown referral reason: {body.reason}")
    if body.patient_id not in runner.patients():
        raise HTTPException(422, f"not a demo patient: {body.patient_id} (see GET /referrals/patients)")
    if body.requested_specialist:
        known_clinician(body.requested_specialist)
    if store.count_jobs("queued", "running") >= worker.MAX_QUEUED:
        raise HTTPException(429, "too many referrals are being processed - try again in a minute")
    job = store.create_job({"job_id": uuid.uuid4().hex[:12], "patient_id": body.patient_id, "reason": body.reason,
                            "note": body.note, "requested_specialist": body.requested_specialist,
                            "submitted_by": user.id, "submitted_at": now()})
    runner.submit(job["job_id"])
    return job_view(store.get_job(job["job_id"]))


@app.get("/referrals/{job_id}", response_model=Job)
def referral_job(job_id: str, user: User = Depends(current_user)):
    """The PCP who submitted it (or a triage lead): queued / running / done (with the case id) / failed."""
    job = store.get_job(job_id)
    if job is None:
        raise HTTPException(404, f"no such referral job: {job_id}")
    forbid_unless(job["submitted_by"] == user.id or is_lead(user), "this referral was submitted by someone else")
    return job_view(job)


# --- the built frontend (deployed image only) ----------------------------------------------------------
# LANTERN_STATIC = the React build (frontend/dist). Mounted last, so every API route above wins; the app uses
# hash routes (#/card/...), so only / and /assets/* are ever asked for. Unset locally: Vite serves the frontend.
_static = os.environ.get("LANTERN_STATIC")
if _static:
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=_static, html=True), name="frontend")
