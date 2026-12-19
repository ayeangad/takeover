# vendor/

Third-party files the typed-message box needs, copied unchanged from their npm packages so that nothing is
fetched from a CDN. Only `src/embedder.js` uses them.

| file | from | licence | sha256 |
|---|---|---|---|
| `ort/ort.wasm.min.mjs` | `onnxruntime-web` 1.31.1, `dist/` | MIT (Microsoft Corporation) | `c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234` |
| `ort/ort-wasm-simd-threaded.mjs` | same | MIT | `30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3` |
| `ort/parts/*.bin` | `ort-wasm-simd-threaded.wasm` (14.8 MB) from the same package, cut into byte ranges of at most 8 MB by `tools/split_files.py`. The whole file is not kept here: no file in the site may be over 10 MB | MIT | joined in order: `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` |
| `tokenizers/tokenizers.min.mjs` | `@huggingface/tokenizers` 0.2.0, `dist/` | Apache-2.0 (`tokenizers/LICENSE`) | `258e46332101335ce8d95aed7745b19ac3b46d37f3e159a89cf894c2ea9b1d3a` |

onnxruntime-web's npm package carries no licence file; its licence is MIT, see
https://github.com/microsoft/onnxruntime/blob/main/LICENSE.

How they are used: the wasm backend only, one thread (`numThreads = 1`), no proxy worker, so no
SharedArrayBuffer and no cross-origin isolation headers are needed. The runtime binary is fetched by
`src/embedder.js` itself (as the parts listed in `model/manifest.json`, joined and checked against its SHA-256)
and handed to the library, so the library never looks for it anywhere else. The model file
(`model/parts/*.bin`) is handled the same way. `ort.wasm.min.mjs` ends with a `sourceMappingURL` comment for a
`.map` file that is not shipped; browsers only ask for it when developer tools are open.

To update: `npm pack onnxruntime-web@<version> @huggingface/tokenizers@<version>`, copy the same files
(the `.wasm` to `vendor/ort/ort-wasm-simd-threaded.wasm`), run `python3 -I tools/split_files.py`, delete the
whole `.wasm` again, then run `node tests/embedder_node.mjs` and `node tests/browser.mjs`.

To get a whole file back from its parts (they are plain byte ranges, in order):

```sh
cat vendor/ort/parts/ort-wasm-simd-threaded.wasm.part{0,1}.bin > vendor/ort/ort-wasm-simd-threaded.wasm
cat model/parts/model_quantized.onnx.part{0,1,2}.bin > model/model_quantized.onnx
```
