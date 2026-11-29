"""PostgresStore: the same methods as lantern/api/store.py's InMemoryStore, backed by Postgres.

app.py picks it with LANTERN_STORE=postgres. Like InMemoryStore it holds no permission or clinical logic.
Reads return the same Record shape app.py already uses (a snapshot: app.py re-reads after each write).
Cards are validated against lantern/card.py on the way in and on the way out.
"""
import datetime as dt
import glob
import json
import os
import uuid

from sqlalchemy import delete, select

from lantern.api.store import Record, now, starting_input
from lantern.card import Card, SpecialistInput
from lantern.db.engine import make_engine, make_sessionmaker
from lantern.db.models import (CardRow, CommentRow, EventRow, JobRow, Referral, SendRow, SuggestionRow, TagRow)


def _jsonable(d):
    """SpecialistInput / pydantic values -> plain JSON for JSONB columns."""
    return json.loads(json.dumps(d, default=lambda o: o.model_dump(mode="json") if hasattr(o, "model_dump") else str(o)))


class PostgresStore:
    def __init__(self, url=None, engine=None):
        self.engine = engine or make_engine(url)
        self.Session = make_sessionmaker(self.engine)

    # --- loading --------------------------------------------------------------------------------------
    def add_card(self, card: Card, received_at=None, owner=None, referred_by=None):
        """Add a referral + its card, or - if the case already exists - replace only the card (re-import of a
        run): the referral's workflow (owner, state, input, tags, comments, sends) is kept."""
        card = Card.model_validate(card.model_dump(mode="json"))
        with self.Session.begin() as s:
            ref = s.get(Referral, card.case_id)
            if ref is None:
                ref = Referral(case_id=card.case_id, specialty=card.specialty, reason=card.reason_id,
                               referral_date=card.referral_date, note=card.note,
                               requested_specialist=card.requested_specialist,
                               received_at=received_at or now(), state="new",
                               owner=owner or card.requested_specialist, referred_by=referred_by,
                               specialist=starting_input(card).model_dump(mode="json"))
                s.add(ref)
                s.flush()
            else:                                      # re-import: keep the workflow, sync the referral's request
                ref.requested_specialist = card.requested_specialist
                if ref.owner is None and card.requested_specialist:
                    ref.owner = card.requested_specialist     # never overrides someone already assigned
            row = s.get(CardRow, card.case_id) or CardRow(case_id=card.case_id)
            row.run_id, row.contract_version, row.status = card.provenance.run_id, card.contract_version, card.status
            row.tier, row.floor, row.card = card.urgency.final, card.urgency.floor, card.model_dump(mode="json")
            s.add(row)
        return self.get(card.case_id)

    def load_run(self, run_dir, known_users=(), spread_days=21):
        """Same as InMemoryStore.load_run. Re-importing the same run updates cards, never duplicates them."""
        files = sorted(f for f in glob.glob(os.path.join(run_dir, "*.json")) if not f.endswith("manifest.json"))
        for i, f in enumerate(files):
            with open(f) as fh:
                rec = json.load(fh)
            card = Card.model_validate(rec["card"])
            if card.requested_specialist and card.requested_specialist not in known_users:
                card = card.model_copy(update={"requested_specialist": None})
            self.add_card(card, now() - dt.timedelta(days=(i * 7) % (spread_days + 1), hours=i))
        return len(files)

    # --- reads ----------------------------------------------------------------------------------------
    def _record(self, s, ref):
        cardrow = s.get(CardRow, ref.case_id)
        r = Record(Card.model_validate(cardrow.card), ref.received_at)
        r.state, r.owner, r.requested, r.referred_by = ref.state, ref.owner, ref.requested_specialist, ref.referred_by
        r.specialist = SpecialistInput.model_validate(ref.specialist or {})
        r.tags = [{"user": t.user_id, "by": t.by, "at": t.at, "note": t.note}
                  for t in s.scalars(select(TagRow).where(TagRow.case_id == ref.case_id).order_by(TagRow.id))]
        r.comments = [{"id": c.id, "author": c.author, "at": c.at, "text": c.text}
                      for c in s.scalars(select(CommentRow).where(CommentRow.case_id == ref.case_id)
                                         .order_by(CommentRow.at, CommentRow.id))]
        r.suggestions = [{"id": x.id, "author": x.author, "at": x.at, "changes": x.changes, "note": x.note,
                          "status": x.status, "decided_by": x.decided_by, "decided_at": x.decided_at}
                         for x in s.scalars(select(SuggestionRow).where(SuggestionRow.case_id == ref.case_id)
                                            .order_by(SuggestionRow.at, SuggestionRow.id))]
        last = s.scalars(select(SendRow).where(SendRow.case_id == ref.case_id).order_by(SendRow.id.desc())).first()
        r.sent = None if last is None else {
            "outcome": last.outcome, "by": last.by, "at": last.at, "redirect_to": last.redirect_to,
            "question": last.question, "message": last.message,
            "specialist": SpecialistInput.model_validate(last.specialist)}
        return r

    def get(self, case_id):
        with self.Session() as s:
            ref = s.get(Referral, case_id)
            return self._record(s, ref) if ref is not None and s.get(CardRow, case_id) is not None else None

    def all(self):
        with self.Session() as s:
            refs = s.scalars(select(Referral).join(CardRow, CardRow.case_id == Referral.case_id)).all()
            return [self._record(s, ref) for ref in refs]

    def referrals_by(self, user_id):
        with self.Session() as s:
            refs = s.scalars(select(Referral).join(CardRow, CardRow.case_id == Referral.case_id)
                             .where(Referral.referred_by == user_id)).all()
            return [self._record(s, ref) for ref in refs]

    # --- jobs (PCP referrals being turned into cards) -------------------------------------------------
    JOB_FIELDS = ("job_id", "status", "patient_id", "reason", "note", "requested_specialist", "submitted_by",
                  "submitted_at", "started_at", "finished_at", "case_id", "error")

    def _job(self, row):
        return {k: getattr(row, k) for k in self.JOB_FIELDS}

    def create_job(self, job: dict):
        with self.Session.begin() as s:
            row = JobRow(status="queued", **job)
            s.add(row)
            s.flush()
            return self._job(row)

    def get_job(self, job_id):
        with self.Session() as s:
            row = s.get(JobRow, job_id)
            return self._job(row) if row else None

    def update_job(self, job_id, **fields):
        with self.Session.begin() as s:
            row = s.get(JobRow, job_id, with_for_update=True)
            for k, v in fields.items():
                setattr(row, k, v)

    def jobs_for(self, user_id):
        with self.Session() as s:
            return [self._job(r) for r in s.scalars(select(JobRow).where(JobRow.submitted_by == user_id)
                                                     .order_by(JobRow.submitted_at))]

    def count_jobs(self, *statuses):
        with self.Session() as s:
            return len(s.scalars(select(JobRow.job_id).where(JobRow.status.in_(statuses))).all())

    def fail_unfinished_jobs(self, why):
        """At startup: a job still queued/running belonged to a process that is gone."""
        with self.Session.begin() as s:
            rows = s.scalars(select(JobRow).where(JobRow.status.in_(("queued", "running")))).all()
            for r in rows:
                r.status, r.error, r.finished_at = "failed", why, now()
            return len(rows)

    def sends(self, case_id):
        """Every send for a case, oldest first (the in-memory store only keeps the latest)."""
        with self.Session() as s:
            return [{"outcome": x.outcome, "by": x.by, "at": x.at, "question": x.question}
                    for x in s.scalars(select(SendRow).where(SendRow.case_id == case_id).order_by(SendRow.id))]

    @property
    def events(self):
        with self.Session() as s:
            return [{"user": e.user_id, "type": e.type, "case_id": e.case_id, "ref": e.ref, "at": e.client_at,
                     "server_at": e.server_at} for e in s.scalars(select(EventRow).order_by(EventRow.id))]

    # --- writes ---------------------------------------------------------------------------------------
    def _ref(self, s, case_id):
        ref = s.get(Referral, case_id, with_for_update=True)
        if ref is None:
            raise KeyError(case_id)
        return ref

    def assign(self, case_id, user_id):
        with self.Session.begin() as s:
            self._ref(s, case_id).owner = user_id
            s.execute(delete(TagRow).where(TagRow.case_id == case_id, TagRow.user_id == user_id))

    def save_input(self, case_id, si: SpecialistInput):
        with self.Session.begin() as s:
            ref = self._ref(s, case_id)
            ref.specialist = si.model_dump(mode="json")
            if ref.state == "new":
                ref.state = "in_progress"

    def add_tag(self, case_id, user_id, by, note):
        with self.Session.begin() as s:
            self._ref(s, case_id)
            exists = s.scalars(select(TagRow).where(TagRow.case_id == case_id, TagRow.user_id == user_id)).first()
            if exists is None:
                s.add(TagRow(case_id=case_id, user_id=user_id, by=by, at=now(), note=note))

    def remove_tag(self, case_id, user_id):
        with self.Session.begin() as s:
            s.execute(delete(TagRow).where(TagRow.case_id == case_id, TagRow.user_id == user_id))

    def add_comment(self, case_id, author, text):
        c = {"id": uuid.uuid4().hex[:12], "author": author, "at": now(), "text": text}
        with self.Session.begin() as s:
            self._ref(s, case_id)
            s.add(CommentRow(case_id=case_id, **c))
        return c

    def add_suggestion(self, case_id, author, changes, note):
        x = {"id": uuid.uuid4().hex[:12], "author": author, "at": now(), "changes": _jsonable(changes), "note": note,
             "status": "pending", "decided_by": None, "decided_at": None}
        with self.Session.begin() as s:
            self._ref(s, case_id)
            s.add(SuggestionRow(case_id=case_id, **x))
        return x

    def decide_suggestion(self, case_id, sid, accept, by):
        with self.Session.begin() as s:
            ref = self._ref(s, case_id)
            x = s.get(SuggestionRow, sid, with_for_update=True)
            if x is None or x.case_id != case_id:
                return None
            x.status, x.decided_by, x.decided_at = ("accepted" if accept else "rejected"), by, now()
            if accept:
                merged = SpecialistInput.model_validate(ref.specialist or {}).model_dump()
                merged.update({k: v for k, v in x.changes.items() if v is not None})
                ref.specialist = SpecialistInput(**merged).model_dump(mode="json")
                if ref.state == "new":
                    ref.state = "in_progress"
            return {"id": x.id, "status": x.status}

    def send(self, case_id, sent: dict):
        with self.Session.begin() as s:
            ref = self._ref(s, case_id)
            s.add(SendRow(case_id=case_id, outcome=sent["outcome"], by=sent["by"], at=sent["at"],
                          redirect_to=sent.get("redirect_to"), question=sent.get("question"),
                          message=sent.get("message"), specialist=_jsonable(sent["specialist"])))
            ref.state = "waiting_on_pcp" if sent["outcome"] == "request_info" else "sent"

    def log_event(self, user_id, event: dict):
        with self.Session.begin() as s:
            s.add(EventRow(user_id=user_id, type=event["type"], case_id=event.get("case_id"), ref=event.get("ref"),
                           client_at=event.get("at"), server_at=now()))
