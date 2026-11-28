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
import os
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from lantern.api import auth
from lantern.api.auth import current_user
from lantern.api.models import (API_VERSION, AssignIn, CardView, Comment, CommentIn, EventIn, Job, QueueRow,
                                ReferralIn, Sent, SendIn, Suggestion, SuggestionIn, Tag, TagIn, TagSuggestion,
                                User, UserRef)
from lantern.api.store import InMemoryStore, now
from lantern.card import SpecialistInput


@asynccontextmanager
async def lifespan(_app):
    auth.mode()                                   # refuses dev sign-in in production
    run = os.environ.get("LANTERN_RUN")
    if run:
        store.load_run(run, known_users=set(auth.users()))
    yield


app = FastAPI(title="Lantern API", version=API_VERSION, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=os.environ.get("LANTERN_CORS", "http://localhost:5173").split(","),
                   allow_methods=["*"], allow_headers=["*"])
store = InMemoryStore()


def todo(what):
    raise HTTPException(501, f"not built yet: {what}")


# --- who am I / who's on the team (done: use these as the pattern) ---------------------------------

@app.get("/me", response_model=User)
def me(user: User = Depends(current_user)):
    return user


@app.get("/specialists", response_model=list[User])
def specialists(user: User = Depends(current_user)):
    return list(auth.users().values())


# --- queue -------------------------------------------------------------------------------------------

@app.get("/queue", response_model=list[QueueRow])
def queue(view: Literal["mine", "tagged", "unassigned", "all"] = "mine",
          state: Literal["open", "sent", "any"] = "open", user: User = Depends(current_user)):
    """Rows sorted by tier (emergent first), then longest wait. 'unassigned' is for triage leads only."""
    todo("queue")


# --- one card ----------------------------------------------------------------------------------------

@app.get("/cards/{case_id}", response_model=CardView)
def get_card(case_id: str, user: User = Depends(current_user)):
    """Owner, tagged specialists and triage leads only."""
    todo("get card")


@app.put("/cards/{case_id}/specialist", response_model=CardView)
def save_input(case_id: str, body: SpecialistInput, user: User = Depends(current_user)):
    """Owner only, not after sending. Ids must be on this card."""
    todo("save specialist input")


@app.post("/cards/{case_id}/send", response_model=CardView)
def send(case_id: str, body: SendIn, user: User = Depends(current_user)):
    """Owner only. Needs confirmed urgency; econsult_answer needs plan text; redirect_to must be a fit choice.
    request_info keeps the card editable; the other outcomes lock it."""
    todo("send")


# --- allocation and tagging --------------------------------------------------------------------------

@app.post("/cards/{case_id}/assign", response_model=CardView)
def assign(case_id: str, body: AssignIn, user: User = Depends(current_user)):
    """Triage lead only."""
    todo("assign")


@app.post("/cards/{case_id}/tags", response_model=CardView)
def add_tag(case_id: str, body: TagIn, user: User = Depends(current_user)):
    """Owner or triage lead."""
    todo("tag")


@app.delete("/cards/{case_id}/tags/{user_id}", response_model=CardView)
def remove_tag(case_id: str, user_id: str, user: User = Depends(current_user)):
    """Owner, triage lead, or the tagged person themselves."""
    todo("untag")


# --- comments and suggestions ------------------------------------------------------------------------

@app.post("/cards/{case_id}/comments", response_model=CardView)
def comment(case_id: str, body: CommentIn, user: User = Depends(current_user)):
    """Anyone who can open the card."""
    todo("comment")


@app.post("/cards/{case_id}/suggestions", response_model=CardView)
def suggest(case_id: str, body: SuggestionIn, user: User = Depends(current_user)):
    """Tagged specialists only; the owner edits directly."""
    todo("suggest")


@app.post("/cards/{case_id}/suggestions/{sid}/{decision}", response_model=CardView)
def decide(case_id: str, sid: str, decision: Literal["accept", "reject"], user: User = Depends(current_user)):
    """Owner only; a suggestion is decided once."""
    todo("accept/reject suggestion")


# --- events and live demo ----------------------------------------------------------------------------

@app.post("/events", status_code=204)
def event(body: EventIn, user: User = Depends(current_user)):
    """Anyone signed in; an event about a card needs permission to open that card."""
    todo("events")


@app.post("/referrals", response_model=Job, status_code=202)
def new_referral(body: ReferralIn, user: User = Depends(current_user)):
    todo("live demo")


@app.get("/referrals/{job_id}", response_model=Job)
def referral_job(job_id: str, user: User = Depends(current_user)):
    todo("live demo")
