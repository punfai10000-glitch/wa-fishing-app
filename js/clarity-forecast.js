// Water clarity for the hour picked on the time bar: the satellite photo (1–2 days old) shifted by how much the
// forecast swell, onshore wind and rain stir the water up compared with when the photo was taken. Same penalties as the
// spot cards' visibility estimate (scoring/score.js visibilityEstimate). An ESTIMATE — labelled so on the map.
import { addVisibilityContext } from './engine.js';
import { clarityBand } from './ocean.js';

const HOUR = 3600e3;
const SAT_SCORE = { vclear: 92, clear: 80, ok: 62, murky: 40, vmurky: 20 };
const KD_FOR = [[86, 0.04], [71, 0.065], [51, 0.11], [30, 0.2], [-Infinity, 0.4]];   // score -> a Kd inside that colour band
export const MAX_AHEAD_H = 72;

// how much the sea is stirred up at this hour (visibility score points; 0 = calm)
export function stirPenalty(h) {
  const c = h.vis_ctx;
  if (!c || c.maxWave24 == null) return null;
  let p = 0;
  const exposed = c.maxWave24 * (c.onshoreShare >= 0.5 ? 1 : 0.6);
  if (exposed > 0.8) p += Math.min(45, (exposed - 0.8) * 40);
  if (h.wind_wave_height != null && h.wind_wave_height > 0.4) p += Math.min(15, (h.wind_wave_height - 0.4) * 30);
  if (c.onshoreWind12 != null && c.onshoreWind12 > 18) p += Math.min(15, c.onshoreWind12 - 18);
  if (c.rain48 != null && c.rain48 > 3) p += Math.min(25, c.rain48 * 1.5);
  return p;
}

/** per coast point: penalty per hour, and at the satellite pass. coast = state.coast ({points, byId}) */
export function buildClarityForecast(coast, clarity) {
  const f = clarity?.fine;
  if (!f?.idx?.length || !coast?.points?.length || !coast.byId) return null;
  const tPass = Date.parse(f.newest);
  const pts = [];
  for (const p of coast.points) {
    const src = coast.byId[p.id];
    if (!src?.length) continue;
    const hours = src.map(h => ({ ...h }));
    addVisibilityContext(hours, { id: 'cf_' + p.id, exposure: p.exposure });
    const t = hours.map(h => h.t), pen = hours.map(stirPenalty);
    const at = tt => { let best = -1; for (let i = 0; i < t.length; i++) if (pen[i] != null && (best < 0 || Math.abs(t[i] - tt) < Math.abs(t[best] - tt))) best = i; return best < 0 || Math.abs(t[best] - tt) > 3 * HOUR ? null : pen[best]; };
    const pass = at(tPass);
    if (pass == null) continue;
    const [x, y] = p.geometry.coordinates;
    pts.push({ x, y, at, pass });
  }
  if (!pts.length) return null;
  // nearest coast point per satellite square (cached), within 30 km
  const near = new Map();
  const pointFor = (lat, lng, key) => {
    if (near.has(key)) return near.get(key);
    const k = Math.cos(lat * Math.PI / 180); let best = -1, bd = 30 / 111;
    pts.forEach((q, qi) => { const d = Math.hypot((q.x - lng) * k, q.y - lat); if (d < bd) { bd = d; best = qi; } });
    near.set(key, best); return best;
  };
  // each point's change since the photo, worked out once per hour (not once per square)
  let dT = null, dArr = null;
  const deltas = t => {
    if (t !== dT) { dT = t; dArr = pts.map(q => { const pen = q.at(t); return pen == null ? null : Math.max(-15, pen - q.pass); }); }
    return dArr;
  };
  return {
    tPass,
    /** estimated Kd490 for square n of the fine grid at time t (or the photo's own value when there's no forecast) */
    kdAt(n, t) {
      const kd = f.kd[n], k = f.idx[n], i = Math.floor(k / f.nx), j = k % f.nx;
      const qi = pointFor(f.lat0 + (i + 0.5) * f.d, f.lon0 + (j + 0.5) * f.d, k);
      if (qi < 0) return kd;
      const delta = deltas(t)[qi];   // calmer than at the photo clears the water only slowly (capped at -15)
      if (delta == null || Math.abs(delta) < 1) return kd;
      const s = SAT_SCORE[clarityBand(kd).key] - delta;
      return KD_FOR.find(([min]) => s >= min)[1];
    }
  };
}
