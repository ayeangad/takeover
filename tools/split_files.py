"""Cut the two large files the typed-message box needs into parts of at most 8 MB, for hosts that limit
the size of a single file, and write model/manifest.json, which src/embedder.js reads.

Usage (from the project root):  python3 -I tools/split_files.py [--whole] [--part-mb 8]

  default   writes <dir>/parts/<name>.partN.bin next to each large file and sets "use": "parts"
  --whole   sets "use": "whole" (the embedder then fetches the two original files; parts are left in place)

The parts are plain byte ranges: joined in order they are the original file, byte for byte (the sha256 of
the joined parts is checked here, and again in the browser when it can). Nothing about the model changes.

The site ships the parts only ("use": "parts"); the two whole files are over 10 MB and are not kept in the
project. This script needs them as input, so put them back first (see vendor/README.md: `cat` the parts in
order, or copy fresh files from upstream) and delete them again afterwards.

Author: Angad Sankhla
"""
import argparse
import hashlib
import json
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
FILES = {
    "model": "model/model_quantized.onnx",
    "wasm": "vendor/ort/ort-wasm-simd-threaded.wasm",
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--whole", action="store_true")
    ap.add_argument("--part-mb", type=float, default=8.0)
    a = ap.parse_args()
    size = int(a.part_mb * 1024 * 1024)
    man = {"use": "whole" if a.whole else "parts", "partBytes": size, "files": {}}
    for key, rel in FILES.items():
        if not os.path.exists(os.path.join(ROOT, rel)):
            raise SystemExit(f"{rel} is not here (the site ships only its parts). Put the whole file back first: see vendor/README.md")
        with open(os.path.join(ROOT, rel), "rb") as f:
            blob = f.read()
        d, name = os.path.split(rel)
        os.makedirs(os.path.join(ROOT, d, "parts"), exist_ok=True)
        parts = []
        for i in range(0, len(blob), size):
            pr = f"{d}/parts/{name}.part{i // size}.bin"
            with open(os.path.join(ROOT, pr), "wb") as f:
                f.write(blob[i:i + size])
            parts.append(pr)
        joined = b"".join(open(os.path.join(ROOT, p), "rb").read() for p in parts)
        assert joined == blob, rel
        man["files"][key] = {"path": rel, "bytes": len(blob), "sha256": hashlib.sha256(joined).hexdigest(), "parts": parts}
        print(f"{rel}: {len(blob) / 1e6:.2f} MB -> {len(parts)} parts, sha256 {man['files'][key]['sha256'][:16]}... (joined parts identical)")
    with open(os.path.join(ROOT, "model", "manifest.json"), "w") as f:
        json.dump(man, f, indent=1)
    print(f"model/manifest.json written, use = {man['use']}")


if __name__ == "__main__":
    main()
