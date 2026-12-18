// On-phone fish AI: free, no sign-in, works offline after the first download (Chloe, 17 Dec). The model runs in
// js/fishai-worker.js; this file builds the descriptions it compares the photo against and talks to the worker.
import * as store from './storage.js';

export const AI_MB = 90;   // BioCLIP ViT-B/16 image half, 8-bit (models/), downloaded once (was 150 MB with CLIP)
export const aiReady = () => !!store.get('aiReady');

// Things people photograph that aren't a catch: if one of these wins, the app says it can't see a fish
const NOT_FISH = ['a photo of a person', 'a photo of a beach or the sea', 'a photo of food on a plate', 'a photo of fishing gear', 'a photo of a dog or a cat', 'a screenshot of a phone screen with text'];

const plain = n => n.replace(/\s*\([^)]*\)/g, '').trim();
// How likely a species is in a photo taken where the app works (Geraldton–Esperance coast), added to the AI's score
// (Chloe, 17 Dec: "right about half the time"). A nudge, not a filter: northern and freshwater fish can still win
// when the photo clearly shows one. e^1 ≈ 2.7× the odds.
const COMMON = new Set(['australian_herring', 'australian_salmon', 'tailor', 'southern_calamari', 'king_george_whiting', 'yellowfin_whiting', 'southern_school_whiting', 'silver_trevally', 'southern_garfish', 'black_bream', 'blue_swimmer_crab', 'silver_drummer', 'sea_sweep', 'western_buffalo_bream', 'purple_urchin', 'western_longspined_urchin', 'western_rock_lobster', 'tarwhine', 'bar_tailed_flathead', 'mulloway', 'pink_snapper', 'western_blue_groper', 'goatfish', 'banded_sweep', 'old_wife', 'moonlighter', 'western_king_wrasse', 'brownspotted_wrasse', 'southern_maori_wrasse', 'sergeant_baker', 'black_drummer', 'zebrafish', 'western_butterfish', 'port_jackson_shark', 'spotted_wobbegong', 'western_wobbegong', 'fiddler_ray', 'southern_eagle_ray', 'smooth_stingray', 'common_blowfish', 'smooth_toadfish', 'striped_catfish', 'fortescue', 'sand_trevally', 'herring_cale', 'stripey', 'western_striped_trumpeter', 'silver_biddy', 'yellowtail_grunter', 'sea_mullet', 'yellow_eye_mullet', 'red_lipped_morwong', 'magpie_perch', 'dusky_morwong', 'skipjack_trevally', 'samsonfish', 'yellowtail_kingfish', 'snook', 'barracouta', 'school_shark', 'gummy_shark', 'bronze_whaler', 'western_talma']);
export function prior(s) {
  if (s.category === 'pest' || s.category === 'freshwater') return -1.5;   // freshwater (lakes and dams only)
  if (s.region === 'north') return -1;                                       // tropical, mostly north of Geraldton
  if (COMMON.has(s.id) || s.eating?.stars) return 1;                         // everyday catches and sightings
  return 0;
}

export function buildLabels(species) {
  const labels = [], prompts = [], owner = [];
  for (const s of species) {
    const i = labels.push({ s }) - 1, name = plain(s.name), sci = s.scientific || '';
    for (const p of [`a photo of a ${name}`, `a photo of a ${name}, ${sci}`]) { prompts.push(p); owner.push(i); }   // two each: ~700 worked out once
  }
  for (const n of NOT_FISH) { const i = labels.push({ notFish: n }) - 1; prompts.push(n); owner.push(i); }
  return { labels, prompts, owner };
}

const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };

let worker = null, seq = 0, built = null;
const waiting = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./fishai-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    for (const [id, w] of waiting) {
      if (m.type === 'progress') w.onProgress?.(m);
      else if (m.id === id) { waiting.delete(id); m.type === 'result' ? w.ok(m.top) : w.fail(new Error(m.message)); }
    }
  };
  worker.onerror = e => { for (const w of waiting.values()) w.fail(new Error(e.message || 'The AI could not start on this phone')); waiting.clear(); worker = null; };
  return worker;
}

/** → [{ s | notFish, p }] best first */
export function aiIdentify(blob, species, onProgress) {
  built ||= { ...buildLabels(species) };
  built.key ||= 'text-v1-' + hash(built.prompts.join('|'));
  const id = ++seq;
  return new Promise((ok, fail) => {
    waiting.set(id, { ok: top => { store.set('aiReady', 1); ok(top.map(([i, p]) => ({ ...built.labels[i], p }))); }, fail, onProgress });
    getWorker().postMessage({ type: 'identify', id, blob, prior: built.labels.map(l => l.s ? prior(l.s) : 0), prompts: built.prompts, owner: built.owner, nLabels: built.labels.length, key: built.key, ids: built.labels.map(l => l.s?.id ?? null), refUrl: new URL('../data/fish-ref.json', import.meta.url).href, host: localStorage.getItem('wafi.aiHost') || undefined });
  });
}
