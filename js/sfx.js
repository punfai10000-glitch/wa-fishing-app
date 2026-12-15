// Small sound effects, made in the browser with Web Audio (no sound files to download).
// Chloe, 15 Dec: a sound when you tap a tab; switching to Spearfishing fires a speargun, switching to Fishing
// runs the reel (line ratchet). Off with the "Sounds" switch in Me. Only plays after a tap (browser rule).
import * as store from './storage.js';

let ctx = null;
export const soundOn = () => store.get('sounds', true) !== false;
export const setSound = on => store.set('sounds', !!on);
function ac() {
  if (!soundOn()) return null;
  try { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); return ctx; } catch { return null; }
}
function noise(c, secs) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * secs), c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = b; return s;
}
const env = (c, g, t, peak, a, d) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };

// soft "tick" for the tabs
export function tap(c = ac()) {
  if (!c) return; const t = c.currentTime;
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(700, t + 0.05);
  env(c, g, t, 0.12, 0.004, 0.06); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.08);
}

// Spear: darker, "assassin" feel (Chloe, 15 Dec): a fast low whoosh, the speargun's sharp release with a deep hit,
// then a cold blade "shing" ringing out (metal partials) over a low rumble.
export function shoot(c = ac()) {
  // Low and heavy but metal, not wood (Chloe, 15 Dec): low whoosh, crisp click, driven kick, sub drop 58→30 Hz,
  // a steel-bar ring in the mid range, and a low tail.
  if (!c) return; const t = c.currentTime;
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.25;
  const out = c.createGain(); out.gain.value = 0.45; out.connect(comp).connect(c.destination);
  const sat = c.createWaveShaper(); const k = 4, n = 1024, cv = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; cv[i] = Math.tanh(k * x) / Math.tanh(k); }
  sat.curve = cv; sat.connect(out);
  // low whoosh in
  const w = noise(c, 0.3), wf = c.createBiquadFilter(), wg = c.createGain();
  wf.type = 'bandpass'; wf.Q.value = 1.4; wf.frequency.setValueAtTime(250, t); wf.frequency.exponentialRampToValueAtTime(900, t + 0.15);
  env(c, wg, t, 0.22, 0.1, 0.07); w.connect(wf).connect(wg).connect(out); w.start(t);
  const r = t + 0.15;   // release
  // crisp transient: a very short bright click so the hit has an edge (no low-passed "knock", that read as wood)
  const sn = noise(c, 0.03), sf = c.createBiquadFilter(), sg = c.createGain();
  sf.type = 'bandpass'; sf.frequency.value = 3200; sf.Q.value = 0.9;
  env(c, sg, r, 0.7, 0.0005, 0.018); sn.connect(sf).connect(sg).connect(out); sn.start(r);
  // clean kick: fast pitch drop, lightly driven for weight
  const pu = c.createOscillator(), pg = c.createGain();
  pu.type = 'sine'; pu.frequency.setValueAtTime(170, r); pu.frequency.exponentialRampToValueAtTime(42, r + 0.07);
  env(c, pg, r, 0.75, 0.0008, 0.22); pu.connect(pg).connect(sat); pu.start(r); pu.stop(r + 0.35);
  // sub drop
  const sub = c.createOscillator(), sbg = c.createGain();
  sub.type = 'sine'; sub.frequency.setValueAtTime(58, r); sub.frequency.exponentialRampToValueAtTime(30, r + 0.55);
  env(c, sbg, r, 0.85, 0.004, 0.6); sub.connect(sbg).connect(out); sub.start(r); sub.stop(r + 0.75);
  // steel ring: inharmonic partials (a struck bar), mid-range so it's metal, not a wood block, and not shrill
  [[1130, 0.05], [1712, 0.035], [2465, 0.022], [3390, 0.012]].forEach(([f, g0], i) => {
    const o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sine'; o.frequency.value = f; lfo.frequency.value = 5 + i * 1.7; lg.gain.value = f * 0.003; lfo.connect(lg).connect(o.frequency);
    env(c, g, r + 0.004, g0, 0.002, 0.75 - i * 0.12); o.connect(g).connect(out); o.start(r + 0.004); lfo.start(r + 0.004); o.stop(r + 0.9); lfo.stop(r + 0.9);
  });
  // low rumble tail
  const rb = c.createOscillator(), rf = c.createBiquadFilter(), rg = c.createGain();
  rb.type = 'sawtooth'; rb.frequency.value = 41; rf.type = 'lowpass'; rf.frequency.value = 160;
  env(c, rg, r + 0.03, 0.22, 0.06, 0.9); rb.connect(rf).connect(rg).connect(out); rb.start(r + 0.03); rb.stop(r + 1.1);
}

// fishing reel: a fast line "zzzt" from the spool, then the ratchet clicks slowing down
export function reel(c = ac()) {
  if (!c) return; const t = c.currentTime;
  const zz = noise(c, 0.35), zf = c.createBiquadFilter(), zg = c.createGain();
  zf.type = 'bandpass'; zf.Q.value = 3; zf.frequency.setValueAtTime(900, t); zf.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
  env(c, zg, t, 0.16, 0.02, 0.3); zz.connect(zf).connect(zg).connect(c.destination); zz.start(t);
  let at = t + 0.05, gap = 0.022;
  for (let i = 0; i < 16; i++) {
    const k = noise(c, 0.02), kf = c.createBiquadFilter(), kg = c.createGain();
    kf.type = 'highpass'; kf.frequency.value = 3000;
    env(c, kg, at, 0.28 - i * 0.012, 0.001, 0.012); k.connect(kf).connect(kg).connect(c.destination); k.start(at);
    at += gap; gap *= 1.11;
  }
}

// get the audio engine ready on the first touch anywhere, so the first switch doesn't pay for starting it
document.addEventListener('pointerdown', () => ac(), { once: true, capture: true, passive: true });
