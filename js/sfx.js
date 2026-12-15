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
// The speargun sound is the second half of Chloe's free "ARROW SOUND EFFECT" clip (Sound FX), cut to 0.78 s
// (sounds/spear.mp3, 15 Dec). It's decoded once; until it's ready, or if it can't load, the synth below plays.
let clip = null, clipLoading = null;
function loadClip(c) {
  if (clip || clipLoading || !c) return clipLoading;
  clipLoading = fetch('sounds/spear.mp3').then(r => r.arrayBuffer())
    .then(b => new Promise((ok, no) => { const p = c.decodeAudioData(b, ok, no); if (p?.then) p.then(ok, no); }))
    .then(buf => { clip = buf; }).catch(() => { clipLoading = null; });
  return clipLoading;
}
export function shoot(c = ac()) {
  if (!c) return;
  if (clip) { const s = c.createBufferSource(), g = c.createGain(); g.gain.value = 0.9; s.buffer = clip; s.connect(g).connect(c.destination); s.start(); return; }
  loadClip(c); shootSynth(c);
}
function shootSynth(c) {
  // Arrow-style shot (Chloe, 15 Dec, after an "arrow sound effect" video): a quick fly-by whoosh, then a hard
  // thwack into the target with the shaft quivering. Low and punchy, no shrill highs.
  if (!c) return; const t = c.currentTime;
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.2;
  const out = c.createGain(); out.gain.value = 0.5; out.connect(comp).connect(c.destination);
  // fly-by: band of noise sweeping down (it passes you), fading in then out
  const w = noise(c, 0.28), wf = c.createBiquadFilter(), wg = c.createGain();
  wf.type = 'bandpass'; wf.Q.value = 1.6; wf.frequency.setValueAtTime(1800, t); wf.frequency.exponentialRampToValueAtTime(420, t + 0.22);
  wg.gain.setValueAtTime(0.0001, t); wg.gain.exponentialRampToValueAtTime(0.5, t + 0.12); wg.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
  w.connect(wf).connect(wg).connect(out); w.start(t);
  const r = t + 0.22;   // impact
  // thwack: a very short, hard crack
  const cr = noise(c, 0.04), cf = c.createBiquadFilter(), cg = c.createGain();
  cf.type = 'bandpass'; cf.frequency.value = 2200; cf.Q.value = 0.8;
  env(c, cg, r, 0.9, 0.0004, 0.025); cr.connect(cf).connect(cg).connect(out); cr.start(r);
  // body of the hit: fast pitch drop
  const k = c.createOscillator(), kg = c.createGain();
  k.type = 'sine'; k.frequency.setValueAtTime(190, r); k.frequency.exponentialRampToValueAtTime(48, r + 0.08);
  env(c, kg, r, 0.95, 0.0006, 0.2); k.connect(kg).connect(out); k.start(r); k.stop(r + 0.3);
  // sub weight
  const sub = c.createOscillator(), sg = c.createGain();
  sub.type = 'sine'; sub.frequency.setValueAtTime(62, r); sub.frequency.exponentialRampToValueAtTime(34, r + 0.35);
  env(c, sg, r, 0.6, 0.003, 0.4); sub.connect(sg).connect(out); sub.start(r); sub.stop(r + 0.5);
  // shaft quiver: a low buzz wobbling ~28 times a second and dying away
  const q = c.createOscillator(), qf = c.createBiquadFilter(), qg = c.createGain(), am = c.createOscillator(), amg = c.createGain();
  q.type = 'sawtooth'; q.frequency.value = 140; qf.type = 'lowpass'; qf.frequency.value = 900;
  am.frequency.setValueAtTime(30, r); am.frequency.linearRampToValueAtTime(22, r + 0.45); amg.gain.value = 0.5;
  const base = c.createGain(), wob = c.createGain(); wob.gain.value = 0.5;   // envelope first, then the wobble, so both die away together
  env(c, base, r + 0.01, 0.22, 0.004, 0.45); am.connect(amg).connect(wob.gain);
  q.connect(qf).connect(base).connect(wob).connect(out); q.start(r + 0.01); am.start(r + 0.01); q.stop(r + 0.55); am.stop(r + 0.55);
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
document.addEventListener('pointerdown', () => loadClip(ac()), { once: true, capture: true, passive: true });
