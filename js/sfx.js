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
  if (!c) return; const t = c.currentTime;
  const out = c.createGain(); out.gain.value = 0.9; out.connect(c.destination);
  // whoosh in
  const w = noise(c, 0.3), wf = c.createBiquadFilter(), wg = c.createGain();
  wf.type = 'bandpass'; wf.Q.value = 2.2; wf.frequency.setValueAtTime(600, t); wf.frequency.exponentialRampToValueAtTime(3200, t + 0.16);
  env(c, wg, t, 0.18, 0.12, 0.08); w.connect(wf).connect(wg).connect(out); w.start(t);
  const r = t + 0.16;   // release
  // sharp snap
  const sn = noise(c, 0.05), sf = c.createBiquadFilter(), sg = c.createGain();
  sf.type = 'highpass'; sf.frequency.value = 2500;
  env(c, sg, r, 0.55, 0.001, 0.035); sn.connect(sf).connect(sg).connect(out); sn.start(r);
  // deep hit
  const hit = c.createOscillator(), hg = c.createGain();
  hit.type = 'sine'; hit.frequency.setValueAtTime(140, r); hit.frequency.exponentialRampToValueAtTime(38, r + 0.25);
  env(c, hg, r, 0.7, 0.002, 0.3); hit.connect(hg).connect(out); hit.start(r); hit.stop(r + 0.4);
  // blade "shing": inharmonic metal partials with a little shimmer
  [1870, 2993, 4410, 6125].forEach((f, i) => {
    const o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(f * 1.03, r + 0.02); o.frequency.exponentialRampToValueAtTime(f, r + 0.12);
    lfo.frequency.value = 7 + i * 2; lg.gain.value = f * 0.004; lfo.connect(lg).connect(o.frequency);
    env(c, g, r + 0.02, 0.07 / (i + 1) + 0.02, 0.004, 0.9 - i * 0.15);
    o.connect(g).connect(out); o.start(r + 0.02); lfo.start(r + 0.02); o.stop(r + 1.1); lfo.stop(r + 1.1);
  });
  // edge scrape on the blade
  const sc = noise(c, 0.35), scf = c.createBiquadFilter(), scg = c.createGain();
  scf.type = 'bandpass'; scf.Q.value = 8; scf.frequency.setValueAtTime(5200, r + 0.02); scf.frequency.exponentialRampToValueAtTime(8000, r + 0.3);
  env(c, scg, r + 0.02, 0.1, 0.01, 0.3); sc.connect(scf).connect(scg).connect(out); sc.start(r + 0.02);
  // low rumble tail
  const rb = c.createOscillator(), rg = c.createGain();
  rb.type = 'triangle'; rb.frequency.value = 55;
  env(c, rg, r, 0.12, 0.05, 0.8); rb.connect(rg).connect(out); rb.start(r); rb.stop(r + 1);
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
