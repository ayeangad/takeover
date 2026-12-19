"""Build the compact data files the takeover demo downloads.

Usage (from the project root):
  /opt/homebrew/bin/uv run --no-project --with numpy python -I tools/build_data.py \
      [--src ../takeover-pilot/takeover-data] \
      [--pilot ../takeover-pilot/pilot] \
      [--out data] [--skip-check] [--reset-teacher]
      [--teacher <answers.json> --prompt-examples <examples.json>]

Reads the pilot's embedding file and texts (never writes there) and writes to data/:
  texts.json     ["message", ...]            13,083 customer messages, row order = every other file
  emb.i8         int8 [N * 384], row-major   embedding = int8 value * meta.embScale
  gold.u8        uint8 [N]                   Banking77 label (intent id)
  teacher.json   {kind, name, note, answers} the big model's answer for every message (intent id per row)
  meta.json      sizes, intent names, embScale, the held-out intents, sources and licences

The big model's answers live in one file, data/teacher.json:
  {"kind": "model" | "stand-in", "name": "<model id>", "note": "<how it was asked>",
   "answers": [<N intent ids, row order>],
   "promptExampleIds": [<rows the model was shown with their labels; they never appear in a stream>]}
Nothing else holds the big model's answers; the page reads kind, name and note from that file, so replacing
it is the whole swap. --teacher imports such a file (with --prompt-examples: a JSON file whose "ids" are the
rows to keep out). Without --teacher an existing data/teacher.json is kept as it is; --reset-teacher writes
the stand-in (the dataset's own labels) instead. meta.json repeats kind, name and note for reference and
records how many messages each stream rule removes.

Unless --skip-check is given it also checks that int8 embeddings do not change the small model:
the pilot's student is trained on the original train split (100 labels at a time, as in
takeover_student_check.py) from float32 and from int8 embeddings with the same shuffles, and test
accuracy is compared with the spread across shuffles.

Author: Angad Sankhla
"""
import argparse
import importlib.util
import json
import os
import sys
import time

import numpy as np

sys.dont_write_bytecode = True

HELD_OUT_RULE = "the 15 intents drawn for the pilot's stream order 0: numpy default_rng([0, 1]).choice(77, 15, replace=False)"


def quantise(emb):
    scale = np.float32(np.abs(emb).max() / 127.0)
    q = np.clip(np.rint(emb / scale), -127, 127).astype(np.int8)
    return q, scale


def dequantise(q, scale):
    return q.astype(np.float32) * np.float32(scale)


def student_check(pilot_dir, emb, deq, labels, split, n_shuffles=5):
    spec = importlib.util.spec_from_file_location("takeover_sim", os.path.join(pilot_dir, "takeover_sim.py"))
    sim = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sim)
    marks = [500, 1000, 2000, 5000, 10000]
    tr, te = split == 0, split == 1
    yte = labels[te]
    acc = {"float32": [], "int8": []}
    conf = {"float32": [], "int8": []}
    same_answer = []
    for s in range(n_shuffles):
        order = np.random.default_rng([12345, s]).permutation(int(tr.sum()))[:10000]
        preds = {}
        for name, E in (("float32", emb), ("int8", deq)):
            Xtr, ytr, Xte = E[tr][order], labels[tr][order], E[te]
            st = sim.Student(0.03, 2, 64, np.random.default_rng([777, s]))
            row, crow = [], []
            for b in range(0, 10000, 100):
                st.add(Xtr[b:b + 100], ytr[b:b + 100])
                st.fit()
                if b + 100 in marks:
                    p, c = st.predict(Xte)
                    row.append(float(np.mean(p == yte)))
                    crow.append(float(c.mean()))
            acc[name].append(row)
            conf[name].append(crow)
            preds[name] = p
        same_answer.append(float(np.mean(preds["float32"] == preds["int8"])))
    a32, a8 = np.array(acc["float32"]), np.array(acc["int8"])
    out = {"labels": marks, "shuffles": n_shuffles,
           "float32_mean": a32.mean(0).tolist(), "float32_sd": a32.std(0, ddof=1).tolist(),
           "int8_mean": a8.mean(0).tolist(), "int8_sd": a8.std(0, ddof=1).tolist(),
           "paired_diff_mean": (a8 - a32).mean(0).tolist(), "paired_diff_sd": (a8 - a32).std(0, ddof=1).tolist(),
           "mean_conf_float32": np.array(conf["float32"]).mean(0).tolist(),
           "mean_conf_int8": np.array(conf["int8"]).mean(0).tolist(),
           "same_test_answer_at_10000_labels": same_answer}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="../takeover-pilot/takeover-data")
    ap.add_argument("--pilot", default="../takeover-pilot/pilot")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data"))
    ap.add_argument("--skip-check", action="store_true")
    ap.add_argument("--reset-teacher", action="store_true")
    ap.add_argument("--teacher")
    ap.add_argument("--prompt-examples")
    a = ap.parse_args()
    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)
    t0 = time.time()

    d = np.load(os.path.join(a.src, "takeover_banking77_emb.npz"))
    emb, labels, split = d["emb"], d["label"].astype(np.int64), d["split"]
    names = [str(x) for x in d["names"]]
    with open(os.path.join(a.src, "takeover_banking77_texts.json")) as f:
        texts = json.load(f)
    N, D = emb.shape
    assert N == len(texts) == len(labels) and D == 384 and len(names) == 77 and labels.max() == 76

    q, scale = quantise(emb)
    deq = dequantise(q, scale)
    cos = (deq * emb).sum(1) / (np.linalg.norm(deq, axis=1) * np.linalg.norm(emb, axis=1))
    held = sorted(int(x) for x in np.random.default_rng([0, 1]).choice(77, 15, replace=False))
    cnt = np.bincount(labels, minlength=77)

    with open(os.path.join(out, "texts.json"), "w") as f:
        json.dump(texts, f, ensure_ascii=False, separators=(",", ":"))
    q.tofile(os.path.join(out, "emb.i8"))
    labels.astype(np.uint8).tofile(os.path.join(out, "gold.u8"))

    tpath = os.path.join(out, "teacher.json")
    if a.teacher:
        with open(a.teacher) as f:
            teacher = json.load(f)
        if a.prompt_examples:
            with open(a.prompt_examples) as f:
                teacher["promptExampleIds"] = sorted(int(x) for x in json.load(f)["ids"])
        teacher.setdefault("promptExampleIds", [])
    elif os.path.exists(tpath) and not a.reset_teacher:
        with open(tpath) as f:
            teacher = json.load(f)
        teacher.setdefault("promptExampleIds", [])
    else:
        teacher = {
            "kind": "stand-in",
            "name": "Banking77 labels",
            "note": "No model was called. The big model's answers are the dataset's own labels, saved in this file.",
            "answers": [int(x) for x in labels],
            "promptExampleIds": [],
        }
    assert teacher.get("kind") in ("model", "stand-in"), "teacher kind must be 'model' or 'stand-in'"
    assert all(isinstance(x, int) and not isinstance(x, bool) and 0 <= x < 77 for x in teacher["answers"]), \
        "every big-model answer must be an integer intent id 0-76"
    ans = np.array(teacher["answers"], dtype=np.int64)
    assert ans.shape == (N,), f"expected {N} big-model answers, got {ans.shape}"
    ex = np.zeros(N, bool)
    if teacher["promptExampleIds"]:
        ex[np.array(teacher["promptExampleIds"], dtype=np.int64)] = True
    with open(tpath, "w") as f:
        json.dump(teacher, f, separators=(",", ":"))
    print(f"big model: kind={teacher['kind']!r}, name={teacher['name']!r}, prompt examples kept out: {int(ex.sum())}; "
          f"agrees with the dataset's labels on {(ans == labels)[~ex].mean() * 100:.1f}% of the other {int((~ex).sum())}")

    # which messages a stream may use (the same rule as pools() in src/engine.js)
    gh, th = np.isin(labels, held), np.isin(ans, held)
    old_pool = int((~gh & ~th & ~ex).sum())
    new_pool = int((gh & ~ex).sum())
    prev = {}
    if os.path.exists(os.path.join(out, "meta.json")):
        with open(os.path.join(out, "meta.json")) as f:
            prev = json.load(f)

    meta = {
        "n": N, "dim": D, "nStream": min(10000, old_pool),
        "intents": names,
        "embScale": float(scale),
        "embNote": "emb.i8 is int8, row-major [n, dim]; embedding = value * embScale (float32)",
        "heldOut": held,
        "heldOutRule": HELD_OUT_RULE,
        "pools": {
            "rule": "before the drift button: messages whose dataset label and big-model answer are both outside the "
                    "held-out intents; after it, 30% of traffic comes from messages whose dataset label is held out; "
                    "prompt examples appear in neither",
            "beforeDrift": old_pool, "heldOut": new_pool,
            "removed": {
                "promptExamples": int(ex.sum()),
                "promptExamplesWithHeldOutLabel": int((ex & gh).sum()),
                "notHeldOutByLabelButBigModelAnswersHeldOut": int((~gh & th & ~ex).sum()),
            },
            "heldOutByLabelButBigModelAnswersOtherwise": int((gh & ~th & ~ex).sum()),
            "byDatasetLabelOnly": {"beforeDrift": int(N - cnt[held].sum()), "heldOut": int(cnt[held].sum())},
        },
        "files": {"texts": "texts.json", "emb": "emb.i8", "gold": "gold.u8", "teacher": "teacher.json"},
        "teacher": {"file": "teacher.json", "kind": teacher["kind"], "name": teacher["name"], "note": teacher["note"],
                    "promptExamples": int(ex.sum()),
                    "agreesWithDatasetLabels": float((ans == labels)[~ex].mean()),
                    "about": "copied from teacher.json for reference; the page reads that file, so replacing it is the whole swap"},
        "sources": {
            "dataset": {"name": "PolyAI/banking77", "revision": "1846984189f2bc0ac51c6fc3a600fa9e1714e0c6",
                        "licence": "CC BY 4.0", "rows": "train (10,003) + test (3,080) pooled"},
            "embedder": {"name": "Xenova/all-MiniLM-L6-v2", "revision": "751bff37182d3f1213fa05d7196b954e230abad9",
                         "file": "onnx/model_quantized.onnx", "licence": "Apache-2.0",
                         "pooling": "mean over tokens, L2 normalised, 384 dimensions"},
        },
        "int8": {"cosine_to_float32_min": float(cos.min()), "cosine_to_float32_mean": float(cos.mean())},
    }

    print(f"rows {N}, dim {D}, scale {float(scale):.9g}")
    print(f"int8 vs float32 cosine: min {cos.min():.6f}, mean {cos.mean():.6f}")
    print(f"held-out intents ({len(held)}): {held}")
    print(f"stream before drift: {old_pool} messages; held-out pool: {new_pool}; removed: {meta['pools']['removed']}; nStream {meta['nStream']}")

    if not a.skip_check:
        chk = student_check(a.pilot, emb, deq, labels, split)
        meta["int8"]["student_check"] = chk
        print("student test accuracy (pilot student, lr 0.03, 2 epochs per 100 labels), mean ± sd over "
              f"{chk['shuffles']} shuffles")
        for i, m in enumerate(chk["labels"]):
            print(f"  {m:>6} labels: float32 {chk['float32_mean'][i] * 100:.2f} ± {chk['float32_sd'][i] * 100:.2f}   "
                  f"int8 {chk['int8_mean'][i] * 100:.2f} ± {chk['int8_sd'][i] * 100:.2f}   "
                  f"paired int8 - float32 {chk['paired_diff_mean'][i] * 100:+.3f} ± {chk['paired_diff_sd'][i] * 100:.3f}")
        print(f"  same test answer from both at 10,000 labels: "
              f"{np.mean(chk['same_test_answer_at_10000_labels']) * 100:.2f}% of 3,080 test messages")
    elif "student_check" in prev.get("int8", {}):
        meta["int8"]["student_check"] = prev["int8"]["student_check"]      # keep the last measured check

    with open(os.path.join(out, "meta.json"), "w") as f:
        json.dump(meta, f, indent=1)

    total = 0
    for fn in ["texts.json", "emb.i8", "gold.u8", "teacher.json", "meta.json"]:
        sz = os.path.getsize(os.path.join(out, fn))
        total += sz
        print(f"  {fn:14s} {sz / 1e6:.3f} MB")
    print(f"  total          {total / 1e6:.3f} MB   ({time.time() - t0:.1f}s)")


if __name__ == "__main__":
    main()
