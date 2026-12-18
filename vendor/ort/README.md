# ONNX Runtime Web (vendored)

`ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm`: ONNX Runtime Web 1.22.0-dev
(Microsoft, MIT licence), from npm `onnxruntime-web` (`dist/`), the CPU (WebAssembly) build. Runs the BioCLIP fish model
(`models/bioclip-vision-q8.onnx`) in `js/fishai-worker.js`. Served by the app so nothing loads from a CDN.
