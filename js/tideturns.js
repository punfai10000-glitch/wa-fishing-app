// Highs and lows of the model tide, robust to the 1–2 cm wobbles the model has while the tide is standing.
// Chloe, 15 Dec: a card said "high 6 am" while the curve was at its lowest. WA tides are small and often stand for
// hours; the hourly model wobbles by a centimetre on those plateaus, and every wobble used to count as a high or a
// low. Now a high/low only counts when the water moves at least MIN_RANGE between it and its neighbours, and the
// time of each turn is placed between the hours with a parabola through the 3 hours around it.
export const MIN_RANGE = 0.04;   // metres

/** series: [[t, level], …] sorted by time (hourly). Returns [{ t, v, high }] alternating high/low. */
export function tideExtrema(series, minRange = MIN_RANGE) {
  const s = series.filter(([, v]) => Number.isFinite(v));
  if (s.length < 3) return [];
  // collapse equal neighbours so a flat top counts once, then take every local max/min
  const pts = [];
  for (const p of s) if (!pts.length || pts[pts.length - 1][1] !== p[1]) pts.push(p); else pts[pts.length - 1] = [(pts[pts.length - 1][0] + p[0]) / 2, p[1]];
  let ex = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1][1], b = pts[i][1], c = pts[i + 1][1];
    if ((b > a && b > c) || (b < a && b < c)) ex.push({ i, t: pts[i][0], v: b, high: b > a });
  }
  // prune: repeatedly drop the smallest high–low pair until every swing is at least minRange
  for (;;) {
    let j = -1, best = Infinity;
    for (let k = 0; k < ex.length - 1; k++) { const d = Math.abs(ex[k].v - ex[k + 1].v); if (d < best) { best = d; j = k; } }
    if (j < 0 || best >= minRange) break;
    if (j === 0) { ex.splice(0, 1); continue; }
    if (j === ex.length - 2) { ex.splice(ex.length - 1, 1); continue; }
    // keep the more extreme of each type on either side of the dropped pair
    const prev = ex[j - 1], a = ex[j], b = ex[j + 1], next = ex[j + 2];
    const keepPrev = prev.high ? (b.v > prev.v ? b : prev) : (b.v < prev.v ? b : prev);
    const keepNext = next.high ? (a.v > next.v ? a : next) : (a.v < next.v ? a : next);
    ex.splice(j - 1, 4, keepPrev, keepNext);
  }
  // drop a first/last turn that is only a small move away from the series' ends (the forecast just starts/stops there)
  const edge = (e, endV) => Math.abs(e.v - endV) >= minRange;
  if (ex.length && !edge(ex[0], pts[0][1])) ex.shift();
  if (ex.length && !edge(ex[ex.length - 1], pts[pts.length - 1][1])) ex.pop();
  // time between the hours: parabola through the hour before, the turn and the hour after
  return ex.map(e => {
    const [ta, a] = pts[e.i - 1], [tb, b] = pts[e.i], [, c] = pts[e.i + 1];
    const den = a - 2 * b + c, off = den ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
    const step = tb - ta;
    return { t: Math.round(tb + off * step), v: den ? b - (a - c) * (a - c) / (8 * den) : b, high: e.high };
  });
}

/** words for how the tide is moving at time t: rising / falling / barely moving (slack) */
export function tideTrend(series, t, levelAt) {
  const r = (levelAt(series, t + 30 * 60e3) - levelAt(series, t - 30 * 60e3));   // metres per hour
  return Math.abs(r) < 0.012 ? 'barely moving' : r > 0 ? 'rising' : 'falling';
}
