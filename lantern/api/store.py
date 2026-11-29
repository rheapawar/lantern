"""Workflow store: cards from a pipeline run + who owns them, tags, comments, suggestions, sends, events.

InMemoryStore is for the frontend and tests; Postgres store implements the same methods.
It holds no permission logic (that's in app.py) and no clinical logic.
"""
import datetime as dt
import glob
import json
import os
import threading
import uuid

from lantern.card import Card, SpecialistInput


def now():
    return dt.datetime.now(dt.timezone.utc)


def starting_input(card: Card) -> SpecialistInput:
    """A new card's specialist input: the pathway's pre-ticked tests start ticked (contract request 2), so an
    untouched card and 'specialist unticked everything' are different saved states. Nothing else is pre-filled."""
    return SpecialistInput(selected_tests=[t.id for t in card.tests if t.prechecked])


class Record:
    def __init__(self, card: Card, received_at):
        self.card = card
        self.received_at = received_at
        self.state = "new"
        self.owner = None
        self.requested = card.requested_specialist
        self.referred_by = None   # PCP user id, for referrals submitted through POST /referrals
        self.tags = []            # dicts: user, by, at, note
        self.specialist = starting_input(card)
        self.comments = []
        self.suggestions = []
        self.sent = None


class InMemoryStore:
    def __init__(self):
        self.records = {}
        self.events = []
        self.jobs = {}
        self.lock = threading.RLock()

    # --- loading --------------------------------------------------------------------------------------
    def add_card(self, card: Card, received_at=None, owner=None, referred_by=None):
        with self.lock:
            r = Record(card, received_at or now())
            r.owner = owner or card.requested_specialist      # PCP named someone -> theirs straight away
            r.referred_by = referred_by
            self.records[card.case_id] = r
            return r

    def load_run(self, run_dir, known_users=(), spread_days=21):
        """Cards from runs/<run_id>/*.json. received_at is spread over the last `spread_days` so the
        queue has realistic waits (the synthetic referral dates are years old)."""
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
    def get(self, case_id):
        return self.records.get(case_id)

    def all(self):
        return list(self.records.values())

    # --- writes ---------------------------------------------------------------------------------------
    def assign(self, case_id, user_id):
        with self.lock:
            r = self.records[case_id]
            r.owner = user_id
            r.tags = [t for t in r.tags if t["user"] != user_id]

    def save_input(self, case_id, si: SpecialistInput):
        with self.lock:
            r = self.records[case_id]
            r.specialist = si
            if r.state == "new":
                r.state = "in_progress"

    def add_tag(self, case_id, user_id, by, note):
        with self.lock:
            r = self.records[case_id]
            if not any(t["user"] == user_id for t in r.tags):
                r.tags.append({"user": user_id, "by": by, "at": now(), "note": note})

    def remove_tag(self, case_id, user_id):
        with self.lock:
            r = self.records[case_id]
            r.tags = [t for t in r.tags if t["user"] != user_id]

    def add_comment(self, case_id, author, text):
        with self.lock:
            c = {"id": uuid.uuid4().hex[:12], "author": author, "at": now(), "text": text}
            self.records[case_id].comments.append(c)
            return c

    def add_suggestion(self, case_id, author, changes, note):
        with self.lock:
            s = {"id": uuid.uuid4().hex[:12], "author": author, "at": now(), "changes": changes, "note": note,
                 "status": "pending", "decided_by": None, "decided_at": None}
            self.records[case_id].suggestions.append(s)
            return s

    def decide_suggestion(self, case_id, sid, accept, by):
        with self.lock:
            r = self.records[case_id]
            s = next((x for x in r.suggestions if x["id"] == sid), None)
            if s is None:
                return None
            s.update(status="accepted" if accept else "rejected", decided_by=by, decided_at=now())
            if accept:
                merged = r.specialist.model_dump()
                merged.update({k: v for k, v in s["changes"].items() if v is not None})
                r.specialist = SpecialistInput(**merged)
                if r.state == "new":
                    r.state = "in_progress"
            return s

    def send(self, case_id, sent: dict):
        with self.lock:
            r = self.records[case_id]
            r.sent = sent
            r.state = "waiting_on_pcp" if sent["outcome"] == "request_info" else "sent"

    def referrals_by(self, user_id):
        return [r for r in self.records.values() if r.referred_by == user_id]

    # --- jobs (PCP referrals being turned into cards) -------------------------------------------------
    def create_job(self, job: dict):
        with self.lock:
            self.jobs[job["job_id"]] = {"status": "queued", "case_id": None, "error": None, "started_at": None,
                                        "finished_at": None, **job}
            return dict(self.jobs[job["job_id"]])

    def get_job(self, job_id):
        j = self.jobs.get(job_id)
        return dict(j) if j else None

    def update_job(self, job_id, **fields):
        with self.lock:
            self.jobs[job_id].update(fields)

    def jobs_for(self, user_id):
        return [dict(j) for j in self.jobs.values() if j["submitted_by"] == user_id]

    def count_jobs(self, *statuses):
        return sum(1 for j in self.jobs.values() if j["status"] in statuses)

    def fail_unfinished_jobs(self, why):
        """At startup: a job still queued/running belonged to a process that is gone."""
        with self.lock:
            n = 0
            for j in self.jobs.values():
                if j["status"] in ("queued", "running"):
                    j.update(status="failed", error=why, finished_at=now())
                    n += 1
            return n

    def log_event(self, user_id, event: dict):
        with self.lock:
            self.events.append({**event, "user": user_id, "server_at": now()})
