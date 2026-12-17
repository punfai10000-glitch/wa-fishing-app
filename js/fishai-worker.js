// On-phone fish AI (Chloe, 17 Dec: "no sign-in"). Runs in a background worker so the page doesn't freeze.
// CLIP (OpenAI, MIT licence; ONNX copy Xenova/clip-vit-base-patch32) compares the photo with a short description of
// every species in the app's library. The library code is served by the app (vendor/tf); only the model weights come
// from huggingface.co, once, and are then kept on the phone (Cache Storage 'transformers-cache').
import * as tf from '../vendor/tf/transformers.min.js';

const MODEL = 'Xenova/clip-vit-base-patch32';
const DTYPE = 'q8';
tf.env.allowLocalModels = false;
tf.env.useBrowserCache = true;
tf.env.backends.onnx.wasm.wasmPaths = new URL('../vendor/tf/', import.meta.url).href;
tf.env.backends.onnx.wasm.numThreads = 1;   // the page isn't cross-origin isolated, so threads aren't available anyway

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

async function imageEmbedding(blob) {
  processor ||= await tf.AutoProcessor.from_pretrained(MODEL, { progress_callback: progress });
  vision ||= await tf.CLIPVisionModelWithProjection.from_pretrained(MODEL, { dtype: DTYPE, progress_callback: progress });
  post('progress', { stage: 'look' });
  let sum = null, dim = 0;
  for (const b of [await squared(blob), blob]) {
    const { image_embeds } = await vision(await processor(await tf.RawImage.fromBlob(b)));
    dim = image_embeds.dims.at(-1);
    const v = normRows(image_embeds.data, 1, dim);
    sum = sum ? sum.map((x, k) => x + v[k]) : v;
  }
  return normRows(sum, 1, dim);
}

self.onmessage = async ({ data: m }) => {
  if (m.type !== 'identify') return;
  if (m.host) tf.env.remoteHost = m.host;   // developer testing only (localStorage 'wafi.aiHost'); normally huggingface.co
  try {
    // m.prompts: every description; m.owner[i]: which label description i belongs to; m.nLabels
    const t = await textEmbeddings(m.prompts, m.key);
    const img = await imageEmbedding(m.blob);
    const sim = new Float32Array(m.nLabels).fill(0), cnt = new Uint16Array(m.nLabels);
    for (let i = 0; i < m.prompts.length; i++) {
      let s = 0;
      for (let k = 0; k < t.dim; k++) s += t.emb[i * t.dim + k] * img[k];
      sim[m.owner[i]] += s; cnt[m.owner[i]]++;
    }
    // CLIP's own scale (×100), then softmax across every label
    const logit = Array.from(sim, (s, i) => 100 * s / (cnt[i] || 1));
    const mx = Math.max(...logit), ex = logit.map(x => Math.exp(x - mx)), tot = ex.reduce((a, b) => a + b, 0);
    const top = ex.map((e, i) => [i, e / tot]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    post('result', { id: m.id, top });
  } catch (e) {
    post('error', { id: m.id, message: String(e?.message || e) });
  }
};
