# PaddleOCR, used only when the first reader finds no PNR

- `index.mjs`, `assets/`: @paddleocr/paddleocr-js 0.4.2 from npm (Apache-2.0).
  In `index.mjs`, the `js-yaml` import points at `js-yaml.mjs` (MIT) and the other two static
  imports are replaced with `null`, because the worker carries its own copies.
- `ort-wasm-simd-threaded.*`: onnxruntime-web from npm (MIT, Microsoft).
- `models/`: PP-OCRv6_small_det and _rec ONNX models from huggingface.co/PaddlePaddle (Apache-2.0),
  packed as tar files with their `inference.yml`.
- OpenCV.js is inside the worker bundle (Apache-2.0, `LICENSE-opencv`).
