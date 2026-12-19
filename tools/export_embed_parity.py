"""Export what the embedder parity checks need: the pilot's token ids for every message and the pilot's
float32 embeddings for a fixed sample of messages. Reads the pilot's data folder, never writes there.

Usage (from the project root):
  /opt/homebrew/bin/uv run --no-project --with numpy --with tokenizers python -I tools/export_embed_parity.py

Writes tests/fixtures/embed_parity.json + .bin:
  rows      int32 [200]        dataset rows in the sample (seeded; includes the longest and the shortest message)
  emb       float32 [200*384]  the pilot's embeddings of those rows (python onnxruntime, as used for the whole pilot)
  tokLens   int32 [N]          number of token ids per message, python `tokenizers`, no padding, truncation at 128
  tokIds    int32 [sum]        the ids, concatenated

Author: Angad Sankhla
"""
import json
import os
import sys

import numpy as np
import tokenizers
from tokenizers import Tokenizer

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = "../takeover-pilot/takeover-data"
OUT = os.path.join(HERE, "..", "tests", "fixtures")

d = np.load(os.path.join(SRC, "takeover_banking77_emb.npz"))
emb = d["emb"]
with open(os.path.join(SRC, "takeover_banking77_texts.json")) as f:
    texts = json.load(f)
# the same calls as the pilot's takeover_embed.py: no padding, the file's truncation at 128 tokens kept
tok = Tokenizer.from_file(os.path.join(SRC, "minilm_onnx", "tokenizer.json")).compile()
encs = [list(e.ids) for e in tok.encode_batch(texts, padding=None)]
lens = np.array([len(e) for e in encs], np.int32)

rng = np.random.default_rng(20261218)
rows = set(int(x) for x in rng.choice(len(texts), 196, replace=False))
by_len = np.argsort(lens, kind="stable")
rows |= {int(by_len[0]), int(by_len[-1]), int(by_len[-2])}
non_ascii = [i for i, t in enumerate(texts) if any(ord(c) > 127 for c in t)]
rows |= set(non_ascii[:8])
rows = sorted(rows)[:200] if len(rows) > 200 else sorted(rows)
while len(rows) < 200:
    r = int(rng.integers(len(texts)))
    if r not in rows:
        rows.append(r)
rows = sorted(rows)

parts, index, off = [], {}, 0
for name, arr, dt in [("rows", rows, np.int32), ("emb", emb[rows], np.float32), ("tokLens", lens, np.int32),
                      ("tokIds", np.concatenate([np.array(e, np.int32) for e in encs]), np.int32)]:
    a = np.ascontiguousarray(arr, dtype=dt)
    index[name] = {"dtype": np.dtype(dt).name, "offset": off, "length": int(a.size)}
    parts.append(a.tobytes())
    off += a.nbytes
with open(os.path.join(OUT, "embed_parity.bin"), "wb") as f:
    f.write(b"".join(parts))
with open(os.path.join(OUT, "embed_parity.json"), "w") as f:
    json.dump({"arrays": index, "n": len(texts), "sample": len(rows), "tokenizers_version": tokenizers.__version__,
               "messages_with_non_ascii": len(non_ascii),
               "note": "embeddings are the pilot's own (python onnxruntime 1.32.0, model_quantized.onnx)"}, f, indent=1)
print(f"tokenizers {tokenizers.__version__}; {len(texts)} messages, token length max {lens.max()}; sample {len(rows)} rows; "
      f"non-ascii messages {len(non_ascii)}")
