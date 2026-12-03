// Pipis (surf clams): when the swash zone is workable, hour by hour, from the app's tide and wave forecast.
// Pure functions (no DOM) so they can be unit-tested.
//
// Pipis live in the swash zone and move up and down with the tide; they're easiest and safest to find on the falling
// tide to just after low water. Here a low tide's "dig window" runs from 2 h before to 1 h after the low.
// Swell decides whether the swash zone is safe: up to 1.5 m is fine, 1.5–2.0 m is workable with care, over 2.0 m is
// too rough even at low tide. The wave height is the model's (offshore) value — sheltered beaches are calmer.

export const WIN_BEFORE = 2 * 3600e3, WIN_AFTER = 1 * 3600e3;
export const SWELL_OK = 1.5, SWELL_MAX = 2.0;
export const STATUS = {
  prime: { label: 'Prime low-tide window', short: 'Prime', cls: 'pp-prime', rank: 0 },
  workable: { label: 'Workable', short: 'Workable', cls: 'pp-work', rank: 1 },
  high: { label: 'High tide / rising', short: 'High tide', cls: 'pp-high', rank: 2 },
  rough: { label: 'Too rough', short: 'Too rough', cls: 'pp-rough', rank: 3 },
  banned: { label: 'Not allowed here', short: 'Not allowed', cls: 'pp-ban', rank: 4 },
  edge: { label: 'Sanctuary at the water\'s edge — check the zone map', short: 'Check zone', cls: 'pp-ban', rank: 4 },
  unknown: { label: 'No tide / wave forecast', short: 'No data', cls: 'pp-unk', rank: 5 }
};

// Low tides from an hourly series [{t, sea_level}] (parabola through the 3 hours around each low for a time between hours)
export function lowTides(series) {
  const hs = series.filter(x => x.sea_level != null);
  const out = [];
  for (let i = 1; i < hs.length - 1; i++) {
    const a = hs[i - 1].sea_level, b = hs[i].sea_level, c = hs[i + 1].sea_level;
    if (!(b < a && b <= c)) continue;
    const den = a - 2 * b + c, off = den ? 0.5 * (a - c) / den : 0;
    const k = Math.max(-0.5, Math.min(0.5, off));
    out.push({ t: hs[i].t + k * 3600e3, level: b - (den ? (a - c) * (a - c) / (8 * den) : 0) });
  }
  // a "bigger low": among the lowest third of the lows in this forecast (uncovers more of the lower beach)
  const lv = out.map(l => l.level).sort((x, y) => x - y), cut = lv[Math.floor((lv.length - 1) / 3)];
  for (const l of out) l.bigger = out.length >= 3 && l.level <= cut;
  return out;
}

// Status of one hour: series item {t, sea_level, wave_height}; lows from lowTides(); banned = legal block
export function hourStatus(h, lows, { banned = false } = {}) {
  if (banned) return 'banned';
  if (h.wave_height == null || h.sea_level == null) return 'unknown';
  if (h.wave_height > SWELL_MAX) return 'rough';
  const mid = h.t + 1800e3;   // the middle of the hour
  const low = lows.find(l => mid >= l.t - WIN_BEFORE && mid <= l.t + WIN_AFTER);
  if (low) return h.wave_height <= SWELL_OK ? 'prime' : 'workable';
  return 'high';
}

// Windows (runs of prime / workable hours) within [from, to]; each { start, end, status, low, peakSwell }
export function windows(series, { from, to, banned = false } = {}) {
  const lows = lowTides(series);
  const hrs = series.filter(h => h.t >= from - 3600e3 && h.t < to);
  const out = [];
  let cur = null;
  for (const h of hrs) {
    const s = hourStatus(h, lows, { banned });
    if (s === 'prime' || s === 'workable') {
      if (cur && cur.end === h.t) { cur.end = h.t + 3600e3; if (s === 'prime') cur.status = 'prime'; cur.peakSwell = Math.max(cur.peakSwell, h.wave_height); }
      else { cur = { start: h.t, end: h.t + 3600e3, status: s, peakSwell: h.wave_height }; out.push(cur); }
      cur.low = lows.find(l => l.t >= cur.start - WIN_AFTER && l.t <= cur.end + WIN_BEFORE) || cur.low;
    } else cur = null;
  }
  return out.filter(w => w.end > from);
}

// Summary for one beach: status now, next window in 48 h, tide range of today
export function summarise(series, now, { banned = false } = {}) {
  const lows = lowTides(series);
  const nowH = series.find(h => h.t <= now && now < h.t + 3600e3);
  const status = nowH ? hourStatus(nowH, lows, { banned }) : 'unknown';
  const ws = banned ? [] : windows(series, { from: now, to: now + 48 * 3600e3 });
  const next = ws.find(w => w.status === 'prime') || ws[0] || null;
  const day = series.filter(h => h.sea_level != null && h.t >= now - 12 * 3600e3 && h.t <= now + 12 * 3600e3).map(h => h.sea_level);
  const range = day.length ? Math.max(...day) - Math.min(...day) : null;
  return { status, next, windows: ws, lows: lows.filter(l => l.t >= now - 3600e3 && l.t <= now + 48 * 3600e3), range };
}

// Tier 4 from the diary: the newest pipi check at this beach (beds shift after storms, so the latest one wins)
export function fieldCheck(trips, locId) {
  const t = (trips || []).filter(x => x.loc === locId && x.species === 'pipi').sort((a, b) => b.t - a.t)[0];
  if (!t) return null;
  return { t: t.t, found: t.count == null ? null : t.count > 0, count: t.count };
}

export const TIERS = {
  4: { label: 'Tier 4 — Field logged (you)', short: 'You found them', cls: 't4' },
  3: { label: 'Tier 3 — Multi-source verified', short: 'Community verified', cls: 't3' },
  2: { label: 'Tier 2 — Single public report', short: 'Needs confirmation', cls: 't2' },
  1: { label: 'Tier 1 — Habitat match only', short: 'Unverified', cls: 't1' }
};

// Highs from the same series (mirror of lowTides)
export function highTides(series) {
  return lowTides(series.map(h => ({ ...h, sea_level: h.sea_level == null ? null : -h.sea_level }))).map(l => ({ t: l.t, level: -l.level }));
}

// Where the tide is at time T: level, rising/falling, the low and high around it, and 0..1 from low (0) to high (1)
export function tideAt(series, T) {
  const hs = series.filter(h => h.sea_level != null);
  if (hs.length < 3) return null;
  const i = hs.findIndex(h => h.t > T);
  if (i <= 0) return null;
  const a = hs[i - 1], b = hs[i], f = (T - a.t) / (b.t - a.t), level = a.sea_level + (b.sea_level - a.sea_level) * f;
  const lows = lowTides(series), highs = highTides(series);
  const prevLow = [...lows].reverse().find(l => l.t <= T), nextLow = lows.find(l => l.t > T);
  const prevHigh = [...highs].reverse().find(l => l.t <= T), nextHigh = highs.find(l => l.t > T);
  const trend = b.sea_level > a.sea_level ? 'rising' : b.sea_level < a.sea_level ? 'falling' : 'turning';
  // the low and high bracketing this part of the cycle (if one falls outside the forecast, the other side's stands in)
  const lo = trend === 'falling' ? nextLow || prevLow : prevLow || nextLow, hi = trend === 'falling' ? prevHigh || nextHigh : nextHigh || prevHigh;
  const pos = lo && hi && hi.level > lo.level ? Math.max(0, Math.min(1, (level - lo.level) / (hi.level - lo.level))) : null;
  return { level, trend, pos, nextLow, nextHigh, prevLow, prevHigh };
}

export function swellFit(m) {
  if (m == null) return { key: 'unk', text: 'no wave forecast' };
  if (m <= SWELL_OK) return { key: 'ok', text: 'swell fine for the swash zone' };
  if (m <= SWELL_MAX) return { key: 'care', text: 'swell marginal — work it with care' };
  return { key: 'bad', text: 'swell too big — dangerous even at low tide' };
}

// Coast regions for the quick filter (west to east). Bunbury-area beaches count as Geographe Bay.
export const REGIONS = [
  { id: 'all', label: 'All' },
  { id: 'geographe', label: 'Bunbury & Geographe Bay' },
  { id: 'capes', label: 'Margaret River coast' },
  { id: 'augusta', label: 'Augusta – Walpole' },
  { id: 'albany', label: 'Denmark – Albany' },
  { id: 'bremer', label: 'Bremer Bay – Hopetoun' },
  { id: 'esperance', label: 'Esperance & Lucky Bay' }
];
export function regionOf(b) {
  const { lat, lng } = b;
  if (b.area === 'Bunbury') return 'geographe';
  if (lng < 115.25 && lat >= -34.25 && !(lat > -33.66 && lng > 115.03)) return 'capes';
  if (lat > -33.75 && lng < 115.8) return 'geographe';
  if (lng < 116.8) return 'augusta';
  if (lng < 118.5) return 'albany';
  if (lng < 121.0) return 'bremer';
  return 'esperance';
}
