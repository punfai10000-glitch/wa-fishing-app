// On-phone fish AI (Chloe, 17 Dec: "no sign-in"). Runs in a background worker so the page doesn't freeze.
// CLIP (OpenAI, MIT licence; ONNX copy Xenova/clip-vit-base-patch32) compares the photo with a short description of
// every species in the app's library. The library code is served by the app (vendor/tf); only the model weights come
// from huggingface.co, once, and are then kept on the phone (Cache Storage 'transformers-cache').
// BioCLIP (format v3, from 18 Dec) runs on ONNX Runtime directly; the old CLIP path (Transformers.js) stays only as a
// fallback for the older reference file and is loaded only then.
let tf = null;
const MODEL = 'Xenova/clip-vit-base-patch32';
const DTYPE = 'q8';
async function TF(host) {
  if (!tf) {
    tf = await import('../vendor/tf/transformers.min.js');
    tf.env.allowLocalModels = false;
    tf.env.useBrowserCache = true;
    tf.env.backends.onnx.wasm.wasmPaths = new URL('../vendor/tf/', import.meta.url).href;
    tf.env.backends.onnx.wasm.numThreads = 1;   // the page isn't cross-origin isolated, so threads aren't available anyway
  }
  if (host) tf.env.remoteHost = host;   // developer testing only (localStorage 'wafi.aiHost'); normally huggingface.co
  return tf;
}

const post = (type, x = {}) => self.postMessage({ type, ...x });
const files = new Map();
const progress = p => {
  if (p.status !== 'progress' || !p.total) return;
  files.set(p.file, [p.loaded, p.total]);
  let loaded = 0, total = 0;
  for (const [a, b] of files.values()) { loaded += a; total += b; }
  post('progress', { stage: 'download', loaded, total });
};

let vision = null, processor = null, text = null;   // text = { key, emb: Float32Array (rows × dim), dim }

const normRows = (data, rows, dim) => {
  const out = new Float32Array(rows * dim);
  for (let r = 0; r < rows; r++) {
    let s = 0;
    for (let k = 0; k < dim; k++) s += data[r * dim + k] ** 2;
    s = Math.sqrt(s) || 1;
    for (let k = 0; k < dim; k++) out[r * dim + k] = data[r * dim + k] / s;
  }
  return out;
};

// one embedding per description; worked out once and saved, so later photos only need the image half of the model
async function textEmbeddings(prompts, key) {
  if (text?.key === key) return text;
  let cache = null;
  try { cache = await caches.open('wafi-ai'); } catch {}
  const hit = cache && await cache.match(`/__ai/${key}`);
  if (hit) {
    const dim = Number(hit.headers.get('x-dim'));
    const emb = new Float32Array(await hit.arrayBuffer());
    if (dim && emb.length === dim * prompts.length) return (text = { key, emb, dim });
  }
  const tf = await TF();
  const tok = await tf.AutoTokenizer.from_pretrained(MODEL, { progress_callback: progress });
  const model = await tf.CLIPTextModelWithProjection.from_pretrained(MODEL, { dtype: DTYPE, progress_callback: progress });
  const parts = [];
  let dim = 0;
  for (let i = 0; i < prompts.length; i += 32) {
    const batch = prompts.slice(i, i + 32);
    const { text_embeds } = await model(tok(batch, { padding: true, truncation: true }));
    dim = text_embeds.dims.at(-1);
    parts.push(normRows(text_embeds.data, batch.length, dim));
    post('progress', { stage: 'learn', done: Math.min(i + 32, prompts.length), total: prompts.length });
  }
  const emb = new Float32Array(prompts.length * dim);
  let o = 0;
  for (const p of parts) { emb.set(p, o); o += p.length; }
  try { await model.dispose(); } catch {}
  try { await cache?.put(`/__ai/${key}`, new Response(emb.buffer.slice(0), { headers: { 'x-dim': String(dim) } })); } catch {}
  return (text = { key, emb, dim });
}

// The model looks at a 224 px square from the middle of the photo, which cuts the head or tail off a long fish.
// So it looks twice: the photo padded out to a square (whole fish), and the middle square (more detail).
async function squared(blob) {
  const bmp = await createImageBitmap(blob);
  const n = Math.max(bmp.width, bmp.height);
  const c = new OffscreenCanvas(n, n), g = c.getContext('2d');
  g.fillStyle = '#7f7f7f'; g.fillRect(0, 0, n, n);
  g.drawImage(bmp, (n - bmp.width) / 2, (n - bmp.height) / 2);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

async function mirrored(blob) {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
  g.translate(bmp.width, 0); g.scale(-1, 1); g.drawImage(bmp, 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

async function imageEmbedding(blob) {
  const tf = await TF();
  processor ||= await tf.AutoProcessor.from_pretrained(MODEL, { progress_callback: progress });
  vision ||= await tf.CLIPVisionModelWithProjection.from_pretrained(MODEL, { dtype: DTYPE, progress_callback: progress });
  post('progress', { stage: 'look' });
  let sum = null, dim = 0;
  const sq = await squared(blob);
  for (const b of [sq, blob, await mirrored(sq)]) {   // + the padded square mirrored (fish face either way), as in the reference build
    const { image_embeds } = await vision(await processor(await tf.RawImage.fromBlob(b)));
    dim = image_embeds.dims.at(-1);
    const v = normRows(image_embeds.data, 1, dim);
    sum = sum ? sum.map((x, k) => x + v[k]) : v;
  }
  return normRows(sum, 1, dim);
}

// Reference fingerprints: the same model run over real iNaturalist photos of each species (pipeline/build_fish_ref.py).
// Comparing photo with photo works far better than photo with name for species the model never read about
// (Chloe, 17 Dec: a western talma came back as striped catfish).
let refs = null;
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
async function loadRefs(url) {
  if (refs !== null) return refs;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    if (j.v !== 2 && j.v !== 3) throw new Error('old format');
    const q = new Int8Array(b64(j.W)), scale = new Float32Array(b64(j.wscale)), bias = new Float32Array(b64(j.b)), dim = j.dim;
    const at = new Map(j.species.map((sp, i) => [sp.id, i]));
    refs = { v: j.v, j, q, scale, bias, dim, at };
    if (j.v === 3) { refs.animal = new Float32Array(b64(j.animal)); refs.other = new Float32Array(b64(j.other)); }
  } catch { refs = false; }   // not built yet: names only
  return refs;
}

// ---- BioCLIP (v3) -------------------------------------------------------------------------------------------------
// The 8-bit image half of BioCLIP (pipeline/build_bioclip.py) is served by the app (models/), downloaded once with
// progress and kept in Cache Storage ('wafi-ai'); ONNX Runtime runs it on the phone's CPU.
let ort = null, sess = null;
async function bioSession(R) {
  if (sess) return sess;
  ort ||= await import('../vendor/ort/ort.wasm.min.mjs');
  ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
  ort.env.wasm.numThreads = 1;
  const url = new URL('../' + R.j.modelUrl, import.meta.url).href;
  let cache = null;
  try { cache = await caches.open('wafi-ai'); } catch {}
  let buf = null;
  const hit = cache && await cache.match(url);
  if (hit) buf = await hit.arrayBuffer();
  else {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`The fish AI didn't download (${res.status}).`);
    const total = Number(res.headers.get('content-length')) || Math.round((R.j.modelMB || 90) * 1e6);
    const reader = res.body.getReader(), parts = [];
    let loaded = 0, last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); loaded += value.length;
      if (loaded - last > 1e6) { last = loaded; post('progress', { stage: 'download', loaded, total: Math.max(total, loaded) }); }
    }
    const all = new Uint8Array(loaded); let o = 0;
    for (const p of parts) { all.set(p, o); o += p.length; }
    buf = all.buffer;
    try {   // drop older model files, keep this one
      for (const k of await cache?.keys() || []) if (k.url.includes('/models/') && k.url !== url) await cache.delete(k);
      await cache?.put(url, new Response(buf.slice(0), { headers: { 'content-type': 'application/octet-stream' } }));
    } catch {}
  }
  post('progress', { stage: 'look' });
  sess = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return sess;
}

// shortest side to 224, middle square, normalised: the same as pix() in pipeline/build_bioclip.py
async function pixels(src, R, n) {
  const S = R.j.size, mean = R.j.mean, std = R.j.std;
  const k = S / Math.min(src.width, src.height), w = Math.max(S, Math.round(src.width * k)), h = Math.max(S, Math.round(src.height * k));
  const c = new OffscreenCanvas(S, S), g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(src, (S - w) / 2, (S - h) / 2, w, h);
  const d = g.getImageData(0, 0, S, S).data, out = new Float32Array(3 * S * S), A = S * S;
  for (let i = 0; i < A; i++) for (let ch = 0; ch < 3; ch++) out[ch * A + i] = (d[i * 4 + ch] / 255 - mean[ch]) / std[ch];
  return out;
}

// the three looks of the reference build: whole fish padded to a grey square, the photo itself, the square mirrored
async function bioEmbedding(blob, R) {
  const s = await bioSession(R);
  post('progress', { stage: 'look' });
  const bmp = await createImageBitmap(blob);
  const n = Math.max(bmp.width, bmp.height);
  const sq = new OffscreenCanvas(n, n), g = sq.getContext('2d');
  g.fillStyle = 'rgb(127,127,127)'; g.fillRect(0, 0, n, n); g.drawImage(bmp, (n - bmp.width) / 2, (n - bmp.height) / 2);
  const mir = new OffscreenCanvas(n, n), g2 = mir.getContext('2d');
  g2.translate(n, 0); g2.scale(-1, 1); g2.drawImage(sq, 0, 0);
  const S = R.j.size, A = 3 * S * S, x = new Float32Array(3 * A);
  x.set(await pixels(sq, R), 0); x.set(await pixels(bmp, R), A); x.set(await pixels(mir, R), 2 * A);
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [3, 3, S, S]) });
  const e = out[s.outputNames[0]].data, D = e.length / 3, avg = new Float32Array(D);
  for (let v = 0; v < 3; v++) for (let k = 0; k < D; k++) avg[k] += e[v * D + k];
  return normRows(avg, 1, D);
}

async function bioIdentify(m, R) {
  const img = await bioEmbedding(m.blob, R), D = R.dim;
  const best = (M, rows) => { let b = -9; for (let r = 0; r < rows; r++) { let s = 0; for (let k = 0; k < D; k++) s += M[r * D + k] * img[k]; b = Math.max(b, s); } return b; };
  // not a fish (or crab, urchin...) at all? the closest description decides
  if (best(R.other, R.j.nOther) > best(R.animal, R.j.nAnimal)) {
    const nf = m.ids.findIndex(id => id == null);
    return [[nf, 1]];
  }
  const logit = m.ids.map((id, i) => {
    const c = id == null ? null : R.at.get(id);
    if (c == null) return -Infinity;   // not a species, or no photos of it to learn from
    let s = 0;
    for (let k = 0; k < D; k++) s += R.q[c * D + k] * img[k];
    return s * R.scale[c] + R.bias[c] + (m.prior?.[i] || 0);   // + how common it is where the app works (fishai-local.js)
  });
  const mx = Math.max(...logit), ex = logit.map(x => Math.exp(x - mx)), tot = ex.reduce((a, b) => a + b, 0);
  return ex.map((e, i) => [i, e / tot]).sort((a, b) => b[1] - a[1]).slice(0, 20);
}

self.onmessage = async ({ data: m }) => {
  if (m.type !== 'identify') return;
  try {
    const R0 = await loadRefs(m.refUrl);
    if (R0 && R0.v === 3) { post('result', { id: m.id, top: await bioIdentify(m, R0) }); return; }
    await TF(m.host);
    // m.prompts: every description; m.owner[i]: which label description i belongs to; m.nLabels
    const t = await textEmbeddings(m.prompts, m.key);
    const img = await imageEmbedding(m.blob);
    const sim = new Float32Array(m.nLabels).fill(0), cnt = new Uint16Array(m.nLabels);
    for (let i = 0; i < m.prompts.length; i++) {
      let s = 0;
      for (let k = 0; k < t.dim; k++) s += t.emb[i * t.dim + k] * img[k];
      sim[m.owner[i]] += s; cnt[m.owner[i]]++;
    }
    const textSim = Array.from(sim, (s, i) => s / (cnt[i] || 1));
    // not a fish at all? decided on the descriptions alone (the photo references are all animals)
    const best = textSim.reduce((b, x, i) => x > textSim[b] ? i : b, 0);
    if (m.ids[best] == null) { post('result', { id: m.id, top: [[best, 1]] }); return; }
    // a classifier trained on real photos of each species (pipeline/build_fish_ref.py); the name only breaks ties
    const R = await loadRefs(m.refUrl);
    const logit = textSim.map((t, i) => {
      if (m.ids[i] == null) return -Infinity;
      if (!R) return 100 * t + (m.prior?.[i] || 0);
      const c = R.at.get(m.ids[i]);
      if (c == null) return -Infinity;   // no photos of it to learn from
      let s = 0;
      for (let k = 0; k < R.dim; k++) s += R.q[c * R.dim + k] * img[k];
      return s * R.scale[c] + R.bias[c] + 5 * t + (m.prior?.[i] || 0);   // + how common it is where the app works (fishai-local.js)
    });
    const mx = Math.max(...logit), ex = logit.map(x => Math.exp(x - mx)), tot = ex.reduce((a, b) => a + b, 0);
    const top = ex.map((e, i) => [i, e / tot]).sort((a, b) => b[1] - a[1]).slice(0, 20);   // Chloe, 17 Dec: more possible matches
    post('result', { id: m.id, top });
  } catch (e) {
    post('error', { id: m.id, message: String(e?.message || e) });
  }
};
