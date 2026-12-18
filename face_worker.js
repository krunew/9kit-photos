/*
 * face_worker.js — InsightFace pipeline (SCRFD detector + ArcFace recognizer) on onnxruntime-web.
 * Runs in a Web Worker so the UI never freezes.
 *
 * in : {type:'init', det:url, rec:url, gpu:bool}
 *      {type:'embed', id, w, h, buf:ArrayBuffer(RGBA), maxFaces?}
 * out: {type:'progress', label, loaded, total} | {type:'ready', ms, ep}
 *      {type:'result', id, faces:[{box, kps, score, emb:Float32Array(512)}]} | {type:'error', id?, message}
 *
 * Pre/post-processing follows the reference Python package (insightface) so embeddings
 * computed here are comparable with ones made by `insightface` in Python.
 */
const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const CACHE_NAME = 'face-models-v1';
const INPUT = 640;            // detector input size
const SCORE_MIN = 0.5;        // detector confidence
const IOU_MAX = 0.4;          // NMS
// ArcFace 112x112 reference landmarks (left eye, right eye, nose, mouth L, mouth R)
const REF = [38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041];

let det = null, rec = null;

async function getModel(url, label) {
  let cache = null;
  try { cache = await caches.open(CACHE_NAME); const hit = await cache.match(url); if (hit) return await hit.arrayBuffer(); } catch (_) {}
  // no Referer: Hugging Face rejects (no CORS headers) requests referred from *.workers.dev sites
  const res = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!res.ok) throw new Error(`โหลดโมเดลไม่ได้ ${url} (HTTP ${res.status})`);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader(), parts = []; let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    parts.push(value); loaded += value.length;
    postMessage({ type: 'progress', label, loaded, total: total || loaded });
  }
  const buf = new Uint8Array(loaded); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  try { if (cache) await cache.put(url, new Response(buf.slice(0))); } catch (_) {}
  return buf.buffer;
}

async function init({ det: detUrl, rec: recUrl, gpu }) {
  const t0 = performance.now();
  importScripts(ORT_URL + (gpu ? 'ort.webgpu.min.js' : 'ort.min.js'));
  ort.env.wasm.wasmPaths = ORT_URL;
  ort.env.wasm.numThreads = 1;   // no cross-origin-isolation headers needed
  ort.env.logLevel = 'error';    // hide harmless "nodes not assigned to preferred EP" warnings
  // recUrl may be a list: first file that exists wins (e.g. int8 first, full fp32 as fallback)
  const recList = [].concat(recUrl);
  const d = await getModel(detUrl, 'detector');
  let r = null, lastErr = null;
  for (const u of recList) { try { r = await getModel(u, 'recognizer'); break; } catch (e) { lastErr = e; } }
  if (!r) throw lastErr;
  // The stock InsightFace detectors use ops WebGPU can't handle (e.g. AveragePool ceil_mode), so try
  // WebGPU with a warm-up run and fall back to WASM if it fails. (A WebGPU-friendly re-export of the
  // detector, as the reference site uses, would make the GPU path work.)
  const quiet = { logSeverityLevel: 3 };   // errors only in the console
  const warm = (s, n) => s.run({ [s.inputNames[0]]: new ort.Tensor('float32', new Float32Array(3 * n * n), [1, 3, n, n]) });
  let usedGpu = false;
  if (gpu) {
    try { det = await ort.InferenceSession.create(d, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all', ...quiet }); await warm(det, INPUT); usedGpu = true; }
    catch (e) { det = null; }
  }
  if (!det) { det = await ort.InferenceSession.create(d, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', ...quiet }); await warm(det, INPUT); }
  rec = await ort.InferenceSession.create(r, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', ...quiet });
  await warm(rec, 112);
  postMessage({ type: 'ready', ms: Math.round(performance.now() - t0), ep: usedGpu ? 'det:webgpu rec:wasm' : 'wasm' });
}

// ---------- detection ----------
function bilinear(src, sw, sh, dw, dh) {               // RGBA resize, cv2.INTER_LINEAR-style sampling
  const out = new Uint8ClampedArray(dw * dh * 4), rx = sw / dw, ry = sh / dh;
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(Math.max((y + 0.5) * ry - 0.5, 0), sh - 1), y0 = fy | 0, y1 = Math.min(y0 + 1, sh - 1), ay = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(Math.max((x + 0.5) * rx - 0.5, 0), sw - 1), x0 = fx | 0, x1 = Math.min(x0 + 1, sw - 1), ax = fx - x0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, e = (y1 * sw + x1) * 4, o = (y * dw + x) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = (src[a + k] * (1 - ax) + src[b + k] * ax) * (1 - ay) + (src[c + k] * (1 - ax) + src[e + k] * ax) * ay + 0.5;
    }
  }
  return out;
}

function detBlob(rgba, w, h) {
  // keep aspect ratio, paste at top-left of a 640x640 canvas (padding = black pixel)
  const s = Math.min(INPUT / w, INPUT / h), nw = Math.floor(w * s), nh = Math.floor(h * s);
  const img = bilinear(rgba, w, h, nw, nh), P = INPUT * INPUT, blob = new Float32Array(3 * P).fill(-127.5 / 128);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const i = (y * nw + x) * 4, p = y * INPUT + x;
    blob[p] = (img[i] - 127.5) / 128; blob[P + p] = (img[i + 1] - 127.5) / 128; blob[2 * P + p] = (img[i + 2] - 127.5) / 128;
  }
  return { blob, scale: nh / h };
}

function iou(a, b) {
  const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + 1), ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + 1);
  const i = iw * ih; return i / ((a[2] - a[0] + 1) * (a[3] - a[1] + 1) + (b[2] - b[0] + 1) * (b[3] - b[1] + 1) - i);
}

function decode(outputs, scale) {
  // SCRFD emits 9 tensors: score/bbox/kps for strides 8,16,32 (2 anchors per cell). Group by last dim.
  const groups = { 1: [], 4: [], 10: [] };
  for (const t of Object.values(outputs)) { const d = t.dims[t.dims.length - 1]; groups[d].push(t); }
  for (const k in groups) groups[k].sort((a, b) => b.data.length - a.data.length);
  const found = [];
  [8, 16, 32].forEach((stride, s) => {
    const sc = groups[1][s].data, bb = groups[4][s].data, kp = groups[10][s].data, cols = INPUT / stride;
    for (let i = 0; i < sc.length; i++) {
      if (sc[i] < SCORE_MIN) continue;
      const cell = i >> 1, cx = (cell % cols) * stride, cy = Math.floor(cell / cols) * stride;
      const box = [cx - bb[i * 4] * stride, cy - bb[i * 4 + 1] * stride, cx + bb[i * 4 + 2] * stride, cy + bb[i * 4 + 3] * stride].map(v => v / scale);
      const kps = []; for (let j = 0; j < 5; j++) kps.push((cx + kp[i * 10 + 2 * j] * stride) / scale, (cy + kp[i * 10 + 2 * j + 1] * stride) / scale);
      found.push({ box, kps, score: sc[i] });
    }
  });
  found.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const f of found) if (keep.every(k => iou(f.box, k.box) <= IOU_MAX)) keep.push(f);
  return keep;
}

// ---------- alignment + recognition ----------
function align(rgba, w, h, kps) {
  // least-squares similarity transform landmarks -> REF, then inverse-warp to 112x112
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < 5; i++) { sx += kps[2 * i]; sy += kps[2 * i + 1]; dx += REF[2 * i]; dy += REF[2 * i + 1]; }
  sx /= 5; sy /= 5; dx /= 5; dy /= 5;
  let n1 = 0, n2 = 0, d = 0;
  for (let i = 0; i < 5; i++) {
    const px = kps[2 * i] - sx, py = kps[2 * i + 1] - sy, qx = REF[2 * i] - dx, qy = REF[2 * i + 1] - dy;
    n1 += px * qx + py * qy; n2 += px * qy - py * qx; d += px * px + py * py;
  }
  const a = n1 / d, b = n2 / d, tx = dx - (a * sx - b * sy), ty = dy - (b * sx + a * sy), k = a * a + b * b;
  const P = 112 * 112, out = new Float32Array(3 * P);
  const at = (x, y, c) => (x < 0 || y < 0 || x >= w || y >= h) ? 0 : rgba[(y * w + x) * 4 + c];
  for (let y = 0; y < 112; y++) for (let x = 0; x < 112; x++) {
    const u = (a * (x - tx) + b * (y - ty)) / k, v = (-b * (x - tx) + a * (y - ty)) / k;
    const x0 = Math.floor(u), y0 = Math.floor(v), ax = u - x0, ay = v - y0;
    for (let c = 0; c < 3; c++) {
      const val = (at(x0, y0, c) * (1 - ax) + at(x0 + 1, y0, c) * ax) * (1 - ay) + (at(x0, y0 + 1, c) * (1 - ax) + at(x0 + 1, y0 + 1, c) * ax) * ay;
      out[c * P + y * 112 + x] = (val - 127.5) / 127.5;
    }
  }
  return out;
}

async function embed({ id, w, h, buf, maxFaces, detOnly }) {
  const rgba = new Uint8ClampedArray(buf);
  const { blob, scale } = detBlob(rgba, w, h);
  let faces = decode(await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', blob, [1, 3, INPUT, INPUT]) }), scale);
  if (maxFaces) faces = faces.slice(0, maxFaces);
  // detOnly: boxes + landmarks only (cheap) — used by the live camera to judge head pose every frame
  if (detOnly) { postMessage({ type: 'result', id, faces }); return; }
  for (const f of faces) {
    const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', align(rgba, w, h, f.kps), [1, 3, 112, 112]) });
    const e = Float32Array.from(r[rec.outputNames[0]].data);
    let n = 0; for (const v of e) n += v * v; n = Math.sqrt(n) || 1;
    for (let i = 0; i < e.length; i++) e[i] /= n;          // L2-normalize -> dot product = cosine similarity
    f.emb = e;
  }
  postMessage({ type: 'result', id, faces }, faces.map(f => f.emb.buffer));
}

onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'init') await init(m);
    else if (m.type === 'embed') await embed(m);
  } catch (e) {
    postMessage({ type: 'error', id: m.id, message: typeof e === 'number' ? 'onnxruntime error ' + e : String(e && e.message || e) });
  }
};
