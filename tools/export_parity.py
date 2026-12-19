"""Export what the JS parity tests need from the Python pilot. Reads the pilot folder, never writes there.

Usage (from the project root, after tools/build_data.py):
  /opt/homebrew/bin/uv run --no-project --with numpy python -I tools/export_parity.py [--seed 0]

Writes to tests/fixtures/:
  fixed_<config>_seed<S>.json + .bin   the pilot's exact stream order, audit draws and minibatch shuffles for
                                       one stream order, and the pilot's per-request outcomes for that order,
                                       computed by the pilot's own run() on the int8 embeddings the demo ships
  pilot_reference.json                 per-order numbers from the pilot's saved runs (takeover_runs.npz),
                                       20 orders, for the statistical comparison

It also re-runs the same order on the pilot's float32 embeddings and checks that this reproduces the saved
pilot run exactly, then prints how much the int8 embeddings move the trajectory.

Author: Angad Sankhla
"""
import argparse
import importlib.util
import json
import os
import sys

import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
CHECK = [500, 1000, 2000, 3000, 5000, 10000]


def load_sim(pilot_dir):
    spec = importlib.util.spec_from_file_location("takeover_sim", os.path.join(pilot_dir, "takeover_sim.py"))
    sim = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sim)
    return sim


class RecordingRng:
    def __init__(self, rng, log):
        self.rng, self.log = rng, log

    def permutation(self, n):
        p = self.rng.permutation(n)
        self.log.append(np.asarray(p, np.int32))
        return p


def run_recorded(sim, emb, labels, name, seed):
    """The pilot's run(), unchanged, with the student's shuffles recorded."""
    perms, confs, preds = [], [], []
    base = sim.Student

    class Recording(base):
        def __init__(self, lr, epochs, bs, rng):
            super().__init__(lr, epochs, bs, RecordingRng(rng, perms))

        def predict(self, X):
            p, c = super().predict(X)
            preds.append(np.asarray(p, np.int16).copy())
            confs.append(np.asarray(c, np.float32).copy())   # run() keeps only float16
            return p, c

    sim.Student = Recording
    try:
        res = sim.run(emb, labels, sim.CONFIGS[name], seed, 0.03, 2)
    finally:
        sim.Student = base
    # the stream order and audit draws, drawn exactly as run() draws them
    rng_stream = np.random.default_rng([seed, 1])
    idx, is_new = sim.make_stream(labels, sim.CONFIGS[name][0], rng_stream)
    u_audit = rng_stream.random(sim.T)
    assert (is_new == res["is_new"]).all()
    res["conf32"] = np.concatenate(confs)
    res["pred"] = np.concatenate(preds)
    assert len(res["conf32"]) == sim.T
    return res, idx, is_new, u_audit, perms


def traj(res):
    sv, ag, aud = res["served"], res["agree_t"], res["audited"]
    out = []
    for c in CHECK:
        lo = max(0, c - 500)
        s = sv[lo:c]
        out.append({
            "n": c, "share": float(s.mean()),
            "agreement": float((s & ag[lo:c]).sum() / s.sum()) if s.sum() else None,
            "tau": (lambda x: None if not np.isfinite(x) else float(x))(res["tau"][c // 100 - 1]),
            "bigCalls": int((~sv[:c]).sum() + aud[:c].sum()),
            "servedTotal": int(sv[:c].sum()),
        })
    return out


class Blob:
    def __init__(self):
        self.parts, self.index, self.off = [], {}, 0

    def add(self, name, arr, dtype):
        a = np.ascontiguousarray(arr, dtype=dtype)
        pad = (-self.off) % a.itemsize
        if pad:
            self.parts.append(b"\0" * pad)
            self.off += pad
        self.index[name] = {"dtype": np.dtype(dtype).name, "offset": self.off, "length": int(a.size)}
        self.parts.append(a.tobytes())
        self.off += a.nbytes


def export_fixed(sim, deq, emb, labels, runs, name, seed, out_dir):
    res, idx, is_new, u_audit, perms = run_recorded(sim, deq, labels, name, seed)
    res32, *_ = run_recorded(sim, emb, labels, name, seed)
    saved_ok = None
    si = list(runs["seeds"]).index(seed) if seed in list(runs["seeds"]) else None
    if si is not None:
        saved_ok = bool((runs[f"{name}/served"][si] == res32["served"]).all()
                        and (runs[f"{name}/agree_t"][si] == res32["agree_t"]).all()
                        and (runs[f"{name}/audited"][si] == res32["audited"]).all())
    b = Blob()
    b.add("idx", idx, np.int32)
    b.add("isNew", is_new, np.uint8)
    b.add("uAudit", u_audit, np.float64)
    b.add("permLens", [len(p) for p in perms], np.int32)
    b.add("perms", np.concatenate(perms), np.int32)
    b.add("served", res["served"], np.uint8)
    b.add("audited", res["audited"], np.uint8)
    b.add("agree", res["agree_t"], np.uint8)
    b.add("conf", res["conf32"], np.float32)
    b.add("pred", res["pred"], np.int16)
    b.add("est", res["est"], np.float32)
    b.add("tau", res["tau"], np.float32)
    b.add("alarms", res["alarms"], np.int32)
    base = f"fixed_{name}_seed{seed}"
    with open(os.path.join(out_dir, base + ".bin"), "wb") as f:
        f.write(b"".join(b.parts))
    man = {"config": name, "seed": seed, "embeddings": "int8 as shipped in data/emb.i8", "arrays": b.index,
           "checkpoints": traj(res), "checkpoints_float32": traj(res32),
           "float32_rerun_equals_saved_pilot_run": saved_ok,
           "requests_routed_differently_int8_vs_float32": int((res["served"] != res32["served"]).sum()),
           "alarms": [int(x) for x in res["alarms"]], "alarms_float32": [int(x) for x in res32["alarms"]]}
    with open(os.path.join(out_dir, base + ".json"), "w") as f:
        json.dump(man, f, indent=1)
    print(f"{name} seed {seed}: float32 re-run equals saved pilot run: {saved_ok}; "
          f"requests routed differently with int8: {man['requests_routed_differently_int8_vs_float32']} of {len(idx)}")
    for a, c in zip(man["checkpoints"], man["checkpoints_float32"]):
        print(f"  at {a['n']:>6}: int8 share {a['share'] * 100:5.1f}% calls {a['bigCalls']:5d} tau {a['tau']}   "
              f"float32 share {c['share'] * 100:5.1f}% calls {c['bigCalls']:5d} tau {c['tau']}")


def reference(runs, out_dir):
    seeds = [int(s) for s in runs["seeds"]]
    D = 5000

    def g(n, k):
        return runs[f"{n}/{k}"]

    def per_seed_checkpoints(name):
        sv, ag, aud, est = g(name, "served"), g(name, "agree_t"), g(name, "audited"), g(name, "est").astype(float)
        out = {}
        for c in CHECK:
            lo = max(0, c - 500)
            s = sv[:, lo:c]
            ns = s.sum(1)
            has = s & ~np.isnan(est[:, lo:c])
            out[str(c)] = {
                "share": s.mean(1).tolist(),
                "agreement": [float(a / n) if n else None for a, n in zip((s & ag[:, lo:c]).sum(1), ns)],
                "claimed": [float(e / n) if n else None for e, n in zip((np.nan_to_num(est[:, lo:c]) * has).sum(1), has.sum(1))],
                "bigCalls": ((~sv[:, :c]).sum(1) + aud[:, :c].sum(1)).tolist(),
            }
        return out

    ref = {"seeds": seeds, "checkpoints": CHECK, "driftAt": D, "configs": {}}
    for name in ["main_lcb_a05_mon", "drift_lcb_a05_mon", "drift_lcb_a05_nomon"]:
        ref["configs"][name] = {"checkpoints": per_seed_checkpoints(name)}
    for name in ["drift_lcb_a05_mon", "drift_lcb_a05_nomon"]:
        sv, ag, new = g(name, "served"), g(name, "agree_t"), g(name, "is_new")
        wrong = sv & ~ag
        c = ref["configs"][name]
        c["wrongNewFirst1000"] = (wrong & new)[:, D:D + 1000].sum(1).tolist()
        c["wrongAllFirst1000"] = wrong[:, D:D + 1000].sum(1).tolist()
        c["share_5000_5500"] = sv[:, D:D + 500].mean(1).tolist()
        c["agreement_5500_6000"] = [float(1 - w / s) if s else None
                                    for w, s in zip(wrong[:, D + 500:D + 1000].sum(1), sv[:, D + 500:D + 1000].sum(1))]
        c["newRequestsAfterDrift"] = new[:, D:].sum(1).tolist()
    al = g("drift_lcb_a05_mon", "alarms")
    react, false_before = [], []
    for row in al:
        row = row[row >= 0]
        after = row[row >= D]
        react.append(int(after[0] - D) if len(after) else None)
        false_before.append(int((row < D).sum()))
    ref["configs"]["drift_lcb_a05_mon"]["reaction"] = react
    ref["configs"]["drift_lcb_a05_mon"]["falseAlarmsBeforeDrift"] = false_before
    al = g("main_lcb_a05_mon", "alarms")
    ref["configs"]["main_lcb_a05_mon"]["alarms"] = [int((r >= 0).sum()) for r in al]
    with open(os.path.join(out_dir, "pilot_reference.json"), "w") as f:
        json.dump(ref, f)
    m = ref["configs"]["drift_lcb_a05_mon"]
    print("pilot reference: reaction mean", np.mean([x for x in m["reaction"] if x is not None]),
          "wrong new first 1000 (mon)", np.mean(m["wrongNewFirst1000"]),
          "(no mon)", np.mean(ref["configs"]["drift_lcb_a05_nomon"]["wrongNewFirst1000"]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="../takeover-pilot/takeover-data")
    ap.add_argument("--pilot", default="../takeover-pilot/pilot")
    ap.add_argument("--data", default=os.path.join(HERE, "..", "data"))
    ap.add_argument("--out", default=os.path.join(HERE, "..", "tests", "fixtures"))
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    sim = load_sim(a.pilot)
    d = np.load(os.path.join(a.src, "takeover_banking77_emb.npz"))
    emb, labels = d["emb"], d["label"].astype(np.int64)
    with open(os.path.join(a.data, "meta.json")) as f:
        meta = json.load(f)
    q = np.fromfile(os.path.join(a.data, "emb.i8"), dtype=np.int8).reshape(len(labels), -1)
    deq = q.astype(np.float32) * np.float32(meta["embScale"])
    runs = np.load(os.path.join(a.src, "takeover_runs.npz"))
    reference(runs, a.out)
    for name in ["main_lcb_a05_mon", "drift_lcb_a05_mon"]:
        export_fixed(sim, deq, emb, labels, runs, name, a.seed, a.out)


if __name__ == "__main__":
    main()
