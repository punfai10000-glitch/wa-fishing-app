# On-phone fish AI library (vendored)

- `transformers.min.js` — Transformers.js 3.8.1 (Hugging Face), Apache-2.0 (LICENSE-transformers.txt). From npm `@huggingface/transformers@3.8.1`, `dist/`.
- `ort-wasm-simd-threaded.jsep.mjs` / `.wasm` — ONNX Runtime Web 1.22.0-dev (Microsoft), MIT licence. From the same npm package.

Served from the app itself so nothing loads from a CDN. Only the model weights
(`Xenova/clip-vit-base-patch32`, MIT) are downloaded from huggingface.co, on the phone, the first time someone uses
the camera ID. Used by `js/fishai-worker.js`.
