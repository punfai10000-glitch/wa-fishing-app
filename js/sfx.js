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

// speargun: rubber band "thwack" + the shaft hissing away + a little metal ring
export function shoot(c = ac()) {
  if (!c) return; const t = c.currentTime;
  const thump = c.createOscillator(), tg = c.createGain();
  thump.type = 'sine'; thump.frequency.setValueAtTime(180, t); thump.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  env(c, tg, t, 0.55, 0.003, 0.14); thump.connect(tg).connect(c.destination); thump.start(t); thump.stop(t + 0.2);
  const snap = noise(c, 0.08), sf = c.createBiquadFilter(), sg = c.createGain();
  sf.type = 'bandpass'; sf.frequency.value = 2200; sf.Q.value = 0.8;
  env(c, sg, t, 0.5, 0.001, 0.05); snap.connect(sf).connect(sg).connect(c.destination); snap.start(t);
  const hiss = noise(c, 0.45), hf = c.createBiquadFilter(), hg = c.createGain();
  hf.type = 'bandpass'; hf.Q.value = 1.4; hf.frequency.setValueAtTime(3500, t + 0.02); hf.frequency.exponentialRampToValueAtTime(700, t + 0.4);
  env(c, hg, t + 0.02, 0.22, 0.02, 0.36); hiss.connect(hf).connect(hg).connect(c.destination); hiss.start(t + 0.02);
  const ring = c.createOscillator(), rg = c.createGain();
  ring.type = 'triangle'; ring.frequency.setValueAtTime(1850, t + 0.01);
  env(c, rg, t + 0.01, 0.05, 0.002, 0.25); ring.connect(rg).connect(c.destination); ring.start(t + 0.01); ring.stop(t + 0.3);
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
