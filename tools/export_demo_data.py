"""Write demo_data/: the minimum a deployed Lantern needs, and nothing it must not have.

    .venv/bin/python tools/export_demo_data.py runs/baseline-v4

demo_data/ mirrors the repo layout the app already reads (the Docker image copies it to cases/ and runs/):
  demo_data/cases/plan.csv               case_id, reason, heldout=False - training cases only (the full plan.csv
                                         also has planned tiers and note instructions, which are label-like)
  demo_data/cases/<id>/meta.json         patient id + referral date
  demo_data/cases/<id>/bundle.json       the synthetic Synthea chart, already cut at the referral date
  demo_data/cases/<id>/referral.txt      the referral note
  demo_data/runs/<run>/<id>.json         {"card": ...} only (no raw model requests/answers)
  demo_data/runs/<run>/manifest.json     run id, final=false

Never copied: label.json (the answer key), any held-out case, selection/, output/, raw run records.
tests/test_demo_data.py checks all of this on what is committed. Synthetic patients only.
"""
import argparse
import csv
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lantern.cases import CASES, ROOT, heldout_ids, plan_rows, training_ids  # noqa: E402

OUT = os.path.join(ROOT, "demo_data")
CASE_FILES = ("meta.json", "bundle.json", "referral.txt")      # never label.json


def export(run_dir, out=OUT):
    with open(os.path.join(run_dir, "manifest.json")) as fh:
        manifest = json.load(fh)
    if manifest.get("final"):
        raise SystemExit("refused: held-out (--final) runs are never exported")
    ids = sorted(f[:-5] for f in os.listdir(run_dir) if f.endswith(".json") and f != "manifest.json")
    training, held = set(training_ids()), heldout_ids()
    bad = [c for c in ids if c not in training or c in held]
    if bad:
        raise SystemExit(f"refused: not training cases: {bad}")
    reasons = {r["case_id"]: r["reason"] for r in plan_rows()}

    run_id = manifest.get("run_id") or os.path.basename(os.path.normpath(run_dir))
    if os.path.isdir(out):
        shutil.rmtree(out)                                   # rebuilt from scratch: nothing stale survives
    os.makedirs(os.path.join(out, "runs", run_id))
    os.makedirs(os.path.join(out, "cases"))
    with open(os.path.join(out, "cases", "plan.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["case_id", "reason", "heldout"])
        for c in ids:
            w.writerow([c, reasons[c], "False"])
    for c in ids:
        os.makedirs(os.path.join(out, "cases", c))
        for f in CASE_FILES:
            shutil.copyfile(os.path.join(CASES, c, f), os.path.join(out, "cases", c, f))
        with open(os.path.join(run_dir, c + ".json")) as fh:
            card = json.load(fh)["card"]
        with open(os.path.join(out, "runs", run_id, c + ".json"), "w") as fh:
            json.dump({"card": card}, fh, indent=1)
    with open(os.path.join(out, "runs", run_id, "manifest.json"), "w") as fh:
        json.dump({"run_id": run_id, "final": False, "exported_from": manifest.get("git_commit"),
                   "contract_version": manifest.get("contract_version")}, fh, indent=1)
    with open(os.path.join(out, "README.md"), "w") as fh:
        fh.write(f"# demo_data\n\nWhat the deployed demo loads: {len(ids)} training cases (synthetic Synthea "
                 f"charts cut at the referral date, and their referral notes) and the `{run_id}` cards.\n"
                 "No labels, nothing held out. Rebuild with `tools/export_demo_data.py`; never edit by hand.\n")
    return {"run_id": run_id, "cases": len(ids)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run_dir")
    print(export(ap.parse_args().run_dir))


if __name__ == "__main__":
    main()
