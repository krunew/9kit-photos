---
license: other
license_name: insightface-non-commercial
license_link: https://github.com/deepinsight/insightface#license
library_name: onnx
pipeline_tag: image-feature-extraction
tags:
  - face-recognition
  - face-detection
  - insightface
  - arcface
  - scrfd
  - onnxruntime-web
---

# 9KIT Studio · Face models for the event photo search site

ONNX models used by the 9KIT Studio photo site: visitors take a selfie and the browser finds the event photos
they appear in. Everything runs **in the visitor's browser** with onnxruntime-web; selfies never leave the device.

| File | What it is | Size | Used for |
|---|---|---|---|
| `det_500m.onnx` | SCRFD-500MF face detector (InsightFace `buffalo_s`) | 2.4 MB | detecting the face in a selfie (fast, mobile) |
| `det_10g.onnx` | SCRFD-10GF face detector (InsightFace `buffalo_l`) | 16 MB | detecting every face in event photos (small faces) |
| `w600k_r50_int8.onnx` | ArcFace ResNet-50 (WebFace600K, InsightFace `buffalo_l`), weight-only int8 | 42 MB | 512-d face embeddings |

## About the int8 recognizer
`w600k_r50_int8.onnx` stores Conv/Gemm weights as per-channel int8 followed by `DequantizeLinear`
(opset 13), so it is 4× smaller than the original 166 MB file and runs in onnxruntime-web (WASM).
onnxruntime's `quantize_dynamic` is not used because its `ConvInteger` op is not available in the browser.

Measured against the original fp32 model: same-face embedding agreement 0.9998; every pairwise
cosine similarity in our test set within 0.002 of fp32.

## Pre-processing (same as the insightface Python package)
- **Detector:** RGB, keep aspect ratio and pad to 640×640 at the top-left, `(x − 127.5) / 128`, strides 8/16/32 with 2 anchors, score 0.5, NMS 0.4
- **Recognizer:** 5-point similarity alignment to the 112×112 ArcFace template, RGB, `(x − 127.5) / 127.5`, L2-normalize the output; compare with cosine similarity (≈0.40 is a good match threshold)

## License
These are redistributions of models from [InsightFace](https://github.com/deepinsight/insightface).
The pretrained models are available for **non-commercial research purposes only** — see the
[InsightFace license](https://github.com/deepinsight/insightface#license). Commercial use requires a license from InsightFace.
