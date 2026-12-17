"""
Download the InsightFace model packs and prepare the files the web app expects in ./models:

  det_500m.onnx        SCRFD-500MF detector (2.5 MB, from buffalo_s)   -> used on the search page
  det_10g.onnx         SCRFD-10GF detector  (16 MB,  from buffalo_l)   -> used when indexing event photos
  w600k_r50_int8.onnx  ArcFace ResNet-50 trained on WebFace600K, int8-quantized (~44 MB, from buffalo_l)

  pip install onnx numpy
  python tools/get_models.py

LICENSE NOTE: InsightFace pretrained models are released for NON-COMMERCIAL research use only.
For commercial use you need a license from InsightFace, or another recognition model.
"""
import io, os, sys, urllib.request, zipfile

BASE = "https://github.com/deepinsight/insightface/releases/download/v0.7/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models")
os.makedirs(OUT, exist_ok=True)

def fetch_zip(name):
    print("downloading", name, "...")
    with urllib.request.urlopen(BASE + name) as r:
        return zipfile.ZipFile(io.BytesIO(r.read()))

def extract(z, member, dest):
    path = os.path.join(OUT, dest)
    if os.path.exists(path):
        print("  exists:", dest); return path
    src = next(n for n in z.namelist() if n.endswith(member))
    with open(path, "wb") as f:
        f.write(z.read(src))
    print("  wrote", dest)
    return path

zl = fetch_zip("buffalo_l.zip")
extract(zl, "det_10g.onnx", "det_10g.onnx")
r50 = extract(zl, "w600k_r50.onnx", "w600k_r50.onnx")
zs = fetch_zip("buffalo_s.zip")
extract(zs, "det_500m.onnx", "det_500m.onnx")

q = os.path.join(OUT, "w600k_r50_int8.onnx")
if not os.path.exists(q):
    # NOT onnxruntime's quantize_dynamic: it emits ConvInteger, which onnxruntime-web cannot run.
    import subprocess
    print("quantizing ArcFace R50 to int8 (weight-only, browser compatible) ...")
    subprocess.check_call([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "quantize_web.py"), r50, q])
print("done ->", os.path.abspath(OUT))
