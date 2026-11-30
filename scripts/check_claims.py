"""Recompute every number listed in docs/results/claims.csv and fail if one is off.

Each claim names a CSV under docs/results, a filter (key=value;key=value) that must match
exactly one row, and a column. A column starting with @ is computed by a function below from
the raw files instead. A claim passes if |value - expected| <= tolerance; tolerances are the
rounding used in the text (0.005 for whole percent, 0.05 for one decimal, and so on).
"""

import csv
import os
import statistics
import sys

RES = os.path.join(os.path.dirname(__file__), "..", "docs", "results")


def load(name):
    with open(os.path.join(RES, name), newline="") as f:
        return list(csv.DictReader(f))


def pick(rows, flt):
    want = dict(kv.split("=", 1) for kv in flt.split(";") if kv)
    hit = [r for r in rows if all(r.get(k) == v for k, v in want.items())]
    if len(hit) != 1:
        raise ValueError(f"filter {flt!r} matched {len(hit)} rows")
    return hit[0]


def trace(rows, flt):
    want = dict(kv.split("=", 1) for kv in flt.split(";") if kv)
    return [r for r in rows if all(r.get(k) == v for k, v in want.items())]


def episodes_by_run():
    out = {}
    for e in load("raw/trust-episodes.csv"):
        out.setdefault((e["detector"], e["scenario"], e["seed"]), []).append(e)
    return out


def _runs(flt):
    return trace(load("raw/trust-runs.csv"), flt)


def _episodes(flt):
    eps = episodes_by_run()
    return [e for r in _runs(flt) for e in eps.get((r["detector"], r["scenario"], r["seed"]), [])]


def _gaps(flt):
    eps = episodes_by_run()
    out = []
    for r in _runs(flt):
        es = eps.get((r["detector"], r["scenario"], r["seed"]), [])
        out += [(a, b) for a, b in zip(es, es[1:]) if a["droneId"] == b["droneId"]]
    return out


FUNCS = {
    "@count": lambda src, flt: len(trace(load(src), flt)),
    "@minEpisodes": lambda src, flt: min(int(r["episodes"]) for r in _runs(flt)),
    "@maxEpisodes": lambda src, flt: max(int(r["episodes"]) for r in _runs(flt)),
    "@medianEpisodeS": lambda src, flt: statistics.median(
        float(e["endS"]) - float(e["startS"]) for e in _episodes(flt)
    ),
    "@medianGapS": lambda src, flt: statistics.median(
        float(b["startS"]) - float(a["endS"]) for a, b in _gaps(flt)
    ),
    "@meanRecoveredPerGap": lambda src, flt: statistics.mean(
        float(a["recoveredAfter"]) for a, _ in _gaps(flt)
    ),
    "@medianNoActToQuarantineS": lambda src, flt: statistics.median(_to_q(flt)),
    "@minNoActToQuarantineS": lambda src, flt: min(_to_q(flt)),
    "@maxNoActToQuarantineS": lambda src, flt: max(_to_q(flt)),
    "@jumpInQuarantineEpisode": lambda src, flt: sum(
        1
        for r in _runs(flt)
        if "JUMP"
        in [
            e
            for e in episodes_by_run()[(r["detector"], r["scenario"], r["seed"])]
            if float(e["startS"]) <= float(r["firstQuarantineS"]) + 1e-6
        ][-1]["kinds"]
    ),
    "@preAttackAlarms": lambda src, flt: sum(
        1 for r in trace(load(src), flt) if r["latencyS"] not in ("", "NaN") and float(r["latencyS"]) < 0
    ),
    "@missed": lambda src, flt: sum(
        1 for r in trace(load(src), flt) if r["driftMps"] != "0" and r["latencyS"] in ("", "NaN")
    ),
    "@attackedResolvedRate": lambda src, flt: statistics.mean(
        int(r["resolved"]) for r in trace(load(src), flt) if r["driftMps"] != "0"
    ),
}


def _to_q(flt):
    return [
        float(r["firstQuarantineS"]) - float(r["firstNoActuationS"])
        for r in _runs(flt)
        if r["firstQuarantineS"] and r["firstNoActuationS"]
    ]


def main():
    failed = 0
    claims = load("claims.csv")
    for c in claims:
        try:
            if c["column"].startswith("@"):
                got = float(FUNCS[c["column"]](c["source"], c["filter"]))
            else:
                got = float(pick(load(c["source"]), c["filter"])[c["column"]])
            ok = abs(got - float(c["expected"])) <= float(c["tolerance"]) + 1e-9
        except Exception as e:  # noqa: BLE001
            got, ok = str(e), False
        if not ok:
            failed += 1
            print(f"FAIL {c['id']}: expected {c['expected']} +/- {c['tolerance']}, got {got}")
    print(f"{len(claims) - failed}/{len(claims)} claims match")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
