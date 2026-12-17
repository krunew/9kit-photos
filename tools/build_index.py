"""
Index a folder of event photos on a PC/server (much faster than the browser for thousands of photos,
especially with a GPU) and write index.json that the web page imports ("นำเข้า index.json").

  pip install insightface onnxruntime opencv-python      # onnxruntime-gpu if you have CUDA
  python tools/build_index.py photos/ index.json

Put the photos under ./photos next to index.html so the page can show them (url = photos/<file>).
Embeddings come from the same ArcFace R50 (buffalo_l) as the browser, so they are comparable.
"""
import base64, json, os, sys
import cv2, numpy as np
from insightface.app import FaceAnalysis

src, out = sys.argv[1], sys.argv[2]
app = FaceAnalysis(name="buffalo_l", allowed_modules=["detection", "recognition"])
app.prepare(ctx_id=0, det_size=(640, 640))   # ctx_id=-1 forces CPU

MAX_SIDE, MIN_FACE = 1600, 24
photos = []
files = sorted(f for f in os.listdir(src) if f.lower().endswith((".jpg", ".jpeg", ".png", ".webp")))
for i, name in enumerate(files, 1):
    img = cv2.imread(os.path.join(src, name))
    if img is None: continue
    s = min(1.0, MAX_SIDE / max(img.shape[:2]))
    if s < 1: img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    faces = []
    for f in app.get(img):
        box = (f.bbox / s).round().astype(int).tolist()
        if box[2] - box[0] < MIN_FACE: continue
        emb = f.normed_embedding.astype(np.float32)
        q = np.round(emb / (np.abs(emb).max() or 1) * 127).astype(np.int8)   # int8: 4x smaller, same ranking
        faces.append({"box": box, "e8": base64.b64encode(q.tobytes()).decode()})
    photos.append({"name": name, "url": "photos/" + name, "faces": faces})
    print(f"[{i}/{len(files)}] {name}: {len(faces)} faces")

with open(out, "w", encoding="utf-8") as fp:
    json.dump({"format": "face-index/2", "model": "w600k_r50", "photos": photos}, fp)
print("wrote", out)
