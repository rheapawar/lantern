"""Database tables. These are STORAGE, not the API contract: lantern/card.py and lantern/api/models.py stay the
contract, and PostgresStore converts between the two. Change a table here, then:
    .venv/bin/alembic revision --autogenerate -m "what changed"   (review the file it writes)
    .venv/bin/alembic upgrade head

What lives where:
  referrals    one row per referral: the note, who owns it, its workflow state, the owner's working input
  cards        the pipeline's card for that referral, whole, as JSONB (validated by lantern/card.py on the way
               in and out); a few fields copied into columns for filtering. Written by the importer, never
               edited by the API.
  tags, comments, suggestions, sends, events   the workflow around a card (sends keep their full history)
  jobs         PCP referrals being turned into cards in the background (queued -> running -> done / failed)
  card_items   a VIEW, not a table: the card's facts / cited facts / tests / options unpacked one per row,
               derived from cards.card whenever it is read (migrations/versions/*_initial_tables.py)
Never stored here: label.json (the answer key stays with eval.py) or anything held out.
"""
from datetime import date, datetime
from typing import Optional

from sqlalchemy import (BigInteger, CheckConstraint, Date, DateTime, ForeignKey, Index, String, Text,
                        UniqueConstraint, func)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

STATES = ("new", "in_progress", "waiting_on_pcp", "sent")
TIERS = ("emergent", "urgent", "soon", "routine")
OUTCOMES = ("book_visit", "econsult_answer", "redirect", "request_info")


def _in(col, values):
    return f"{col} IN ({', '.join(repr(v) for v in values)})"


class Base(DeclarativeBase):
    pass


class Referral(Base):
    __tablename__ = "referrals"
    case_id: Mapped[str] = mapped_column(String, primary_key=True)
    specialty: Mapped[str] = mapped_column(String)
    reason: Mapped[str] = mapped_column(String)
    referral_date: Mapped[date] = mapped_column(Date)
    note: Mapped[str] = mapped_column(Text)
    requested_specialist: Mapped[Optional[str]] = mapped_column(String)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    state: Mapped[str] = mapped_column(String, default="new")
    owner: Mapped[Optional[str]] = mapped_column(String, index=True)
    referred_by: Mapped[Optional[str]] = mapped_column(String, index=True, doc="PCP user id; None for imported cases")
    specialist: Mapped[dict] = mapped_column(JSONB, default=dict, doc="the owner's working SpecialistInput")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (CheckConstraint(_in("state", STATES), name="referral_state"),
                      Index("ix_referrals_state", "state"))


class CardRow(Base):
    __tablename__ = "cards"
    case_id: Mapped[str] = mapped_column(ForeignKey("referrals.case_id", ondelete="CASCADE"), primary_key=True)
    run_id: Mapped[str] = mapped_column(String)
    contract_version: Mapped[str] = mapped_column(String)
    status: Mapped[str] = mapped_column(String)
    tier: Mapped[str] = mapped_column(String, doc="card.urgency.final")
    floor: Mapped[str] = mapped_column(String, doc="card.urgency.floor")
    card: Mapped[dict] = mapped_column(JSONB)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (CheckConstraint(_in("tier", TIERS), name="card_tier"),
                      CheckConstraint(_in("floor", TIERS), name="card_floor"),
                      Index("ix_cards_tier", "tier"))


class TagRow(Base):
    __tablename__ = "tags"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("referrals.case_id", ondelete="CASCADE"))
    user_id: Mapped[str] = mapped_column(String, index=True)
    by: Mapped[str] = mapped_column(String)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    note: Mapped[Optional[str]] = mapped_column(Text)
    __table_args__ = (UniqueConstraint("case_id", "user_id", name="tag_once"),)


class CommentRow(Base):
    __tablename__ = "comments"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("referrals.case_id", ondelete="CASCADE"), index=True)
    author: Mapped[str] = mapped_column(String)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    text: Mapped[str] = mapped_column(Text)


class SuggestionRow(Base):
    __tablename__ = "suggestions"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("referrals.case_id", ondelete="CASCADE"), index=True)
    author: Mapped[str] = mapped_column(String)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    changes: Mapped[dict] = mapped_column(JSONB)
    note: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String, default="pending")
    decided_by: Mapped[Optional[str]] = mapped_column(String)
    decided_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    __table_args__ = (CheckConstraint(_in("status", ("pending", "accepted", "rejected")), name="suggestion_status"),)


class SendRow(Base):
    """Every send is kept (request_info, then the final one); the latest is the card's `sent`."""
    __tablename__ = "sends"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("referrals.case_id", ondelete="CASCADE"), index=True)
    outcome: Mapped[str] = mapped_column(String)
    by: Mapped[str] = mapped_column(String)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    redirect_to: Mapped[Optional[str]] = mapped_column(String)
    question: Mapped[Optional[str]] = mapped_column(Text)
    message: Mapped[Optional[str]] = mapped_column(Text)
    specialist: Mapped[dict] = mapped_column(JSONB, doc="frozen SpecialistInput at send time")
    __table_args__ = (CheckConstraint(_in("outcome", OUTCOMES), name="send_outcome"),)


class EventRow(Base):
    __tablename__ = "events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String)
    type: Mapped[str] = mapped_column(String)
    case_id: Mapped[Optional[str]] = mapped_column(String, index=True)
    ref: Mapped[Optional[str]] = mapped_column(String)
    client_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    server_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


JOB_STATUSES = ("queued", "running", "done", "failed")


class JobRow(Base):
    """A PCP referral being turned into a card. The note and patient are kept so a failed job can be inspected."""
    __tablename__ = "jobs"
    job_id: Mapped[str] = mapped_column(String, primary_key=True)
    status: Mapped[str] = mapped_column(String, default="queued")
    patient_id: Mapped[str] = mapped_column(String)
    reason: Mapped[str] = mapped_column(String)
    note: Mapped[str] = mapped_column(Text)
    requested_specialist: Mapped[Optional[str]] = mapped_column(String)
    submitted_by: Mapped[str] = mapped_column(String, index=True)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    case_id: Mapped[Optional[str]] = mapped_column(String)
    error: Mapped[Optional[str]] = mapped_column(Text)
    __table_args__ = (CheckConstraint(_in("status", JOB_STATUSES), name="job_status"),
                      Index("ix_jobs_status", "status"))
