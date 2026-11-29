"""Import a pipeline run's cards into Postgres (what the API serves with LANTERN_STORE=postgres).

    docker compose up -d
    .venv/bin/alembic upgrade head
    .venv/bin/python -m lantern.db.import_run runs/<run_id>

Safe to repeat: an existing case keeps its workflow (owner, state, input, tags, comments, sends) and only its
card is replaced. Held-out (--final) runs are refused, so held-out cards never reach the app database.
"""
import argparse
import json
import os

from lantern.api import auth


def import_run(run_dir, store=None, known_users=None):
    with open(os.path.join(run_dir, "manifest.json")) as fh:
        manifest = json.load(fh)
    if manifest.get("final"):
        raise SystemExit("refused: this is a held-out (--final) run; held-out cards never go into the app database")
    if store is None:
        from lantern.db.store import PostgresStore
        store = PostgresStore()
    import glob
    in_run = {os.path.basename(f)[:-5] for f in glob.glob(os.path.join(run_dir, "*.json"))
              if not f.endswith("manifest.json")}
    before = {r.card.case_id for r in store.all()} & in_run          # only this run's cases count
    n = store.load_run(run_dir, known_users=set(auth.users()) if known_users is None else known_users)
    return {"run_id": manifest.get("run_id"), "cards": n, "new": len(in_run - before), "updated": len(before)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run_dir")
    r = import_run(ap.parse_args().run_dir)
    print(f"imported run {r['run_id']}: {r['cards']} cards ({r['new']} new, {r['updated']} updated)")


if __name__ == "__main__":
    main()
