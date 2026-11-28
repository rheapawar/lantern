"""API shapes (contract for the frontend). The card itself is lantern/card.py; this file adds the workflow
around it: who owns a card, who is tagged, comments, suggestions, what was sent, and the queue rows.

Frontend types come from the OpenAPI spec FastAPI generates from these models (GET /openapi.json).
No decision logic here.
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from lantern.card import Card, SpecialistInput, Tier

API_VERSION = "0.1"

Role = Literal["triage_lead", "specialist"]
CardState = Literal["new", "in_progress", "waiting_on_pcp", "sent"]
Outcome = Literal["book_visit", "econsult_answer", "redirect", "request_info"]
EventType = Literal["queue_viewed", "card_opened", "card_closed", "source_viewed"]


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid")


class User(_M):
    id: str = Field(description="stable id, e.g. 'dr-patel'")
    name: str
    email: str
    role: Role
    subspecialty: Optional[str] = Field(None, description="a pathway fit id, e.g. 'electrophysiology'")


class UserRef(_M):
    id: str
    name: str
    subspecialty: Optional[str] = None


# --- queue -----------------------------------------------------------------------------------------

class QueueRow(_M):
    case_id: str
    tier: Tier
    advise_er: bool
    age: Optional[int] = None
    sex: Optional[str] = None
    reason_label: str
    summary: str = Field(description="model summary, or the note's first sentence when the model failed")
    status: str = Field(description="engine status: verified / needs_manual_review / error")
    state: CardState
    days_waiting: int
    owner: Optional[UserRef] = None
    requested_specialist: Optional[UserRef] = None
    tagged: list[UserRef] = Field(default_factory=list)
    my_relation: Literal["owner", "tagged", "none"] = "none"


# --- collaboration ---------------------------------------------------------------------------------

class TagSuggestion(_M):
    """Code-derived (routing rules / fit point at a subspecialty other than the owner's). Owner confirms."""
    subspecialty: str
    reason: str
    candidates: list[UserRef]


class Tag(_M):
    user: UserRef
    by: UserRef
    at: datetime
    note: Optional[str] = None


class TagIn(_M):
    user_id: str
    note: Optional[str] = None


class CommentIn(_M):
    text: str = Field(min_length=1, max_length=4000)


class Comment(_M):
    id: str
    author: UserRef
    at: datetime
    text: str


class InputPatch(_M):
    """Partial SpecialistInput: only the fields given are proposed."""
    selected_tests: Optional[list[str]] = None
    selected_options: Optional[list[str]] = None
    interim_plan_text: Optional[str] = None
    chosen_fit: Optional[str] = None
    urgency_confirmed: Optional[Tier] = None
    urgency_note: Optional[str] = None


class SuggestionIn(_M):
    changes: InputPatch
    note: Optional[str] = None


class Suggestion(_M):
    id: str
    author: UserRef
    at: datetime
    changes: InputPatch
    note: Optional[str] = None
    status: Literal["pending", "accepted", "rejected"] = "pending"
    decided_by: Optional[UserRef] = None
    decided_at: Optional[datetime] = None


# --- send ------------------------------------------------------------------------------------------

class SendIn(_M):
    outcome: Outcome
    redirect_to: Optional[str] = Field(None, description="a pathway fit id, required for 'redirect'")
    question: Optional[str] = Field(None, description="required for 'request_info'")
    message: Optional[str] = Field(None, description="optional cover note to the PCP")

    @model_validator(mode="after")
    def _needs(self):
        if self.outcome == "redirect" and not self.redirect_to:
            raise ValueError("redirect needs redirect_to")
        if self.outcome == "request_info" and not (self.question or "").strip():
            raise ValueError("request_info needs a question")
        return self


class Sent(_M):
    outcome: Outcome
    by: UserRef
    at: datetime
    redirect_to: Optional[str] = None
    question: Optional[str] = None
    message: Optional[str] = None
    specialist: SpecialistInput = Field(description="frozen copy of what was sent")


class AssignIn(_M):
    user_id: str


# --- the card as the screen gets it ----------------------------------------------------------------

class CardView(_M):
    card: Card
    state: CardState
    received_at: datetime
    days_waiting: int
    owner: Optional[UserRef] = None
    requested_specialist: Optional[UserRef] = None
    tags: list[Tag] = Field(default_factory=list)
    tag_suggestions: list[TagSuggestion] = Field(default_factory=list)
    specialist: SpecialistInput
    comments: list[Comment] = Field(default_factory=list)
    suggestions: list[Suggestion] = Field(default_factory=list)
    sent: Optional[Sent] = None
    my_relation: Literal["owner", "tagged", "none"]
    can_edit: bool = Field(description="owner, and not sent")
    can_assign: bool = Field(description="triage lead")


class EventIn(_M):
    type: EventType
    case_id: Optional[str] = None
    ref: Optional[str] = Field(None, description="source ref for source_viewed")
    at: Optional[datetime] = Field(None, description="client time; server time is also stored")


class ReferralIn(_M):
    """Live demo (not built yet): a note + a synthetic patient in, a card out."""
    patient_id: str
    note: str
    reason: Optional[str] = None
    requested_specialist: Optional[str] = Field(None, description="user id")


class Job(_M):
    job_id: str
    status: Literal["queued", "running", "done", "failed"]
    case_id: Optional[str] = None
