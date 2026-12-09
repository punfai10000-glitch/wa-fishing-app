// Pure helpers for directions (no DOM) — unit-tested in tests/routeutil.test.js
// ---- small helpers -------------------------------------------------------------------------------------------
export function decode6(str) {   // Valhalla polyline, precision 6 → [[lat, lng], …]
  const out = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k) lng += d; else lat += d;
    }
    out.push([lat / 1e6, lng / 1e6]);
  }
  return out;
}
export const kmBetween = (a, b) => Math.hypot((a[1] - b[1]) * Math.cos(a[0] * Math.PI / 180), a[0] - b[0]) * 111.2;
export const fmtDist = km => km < 1 ? `${Math.max(10, Math.round(km * 1000 / 10) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
export const fmtTime = s => s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;

// sealed · gravel (fine for a 2WD when dry) · 4WD (dirt / sand / path tracks)
export function roadKind(e) {
  if (!e.unpaved) return 'sealed';
  if (['compacted', 'gravel', 'paved_rough'].includes(e.surface)) return 'gravel';
  return '4wd';
}

export function cutFor2wd(leg, edges) {
  // the first 4WD-only edge on the way: park just before it
  const first = edges?.find(e => e.kind === '4wd');
  if (!first) return { leg, cut: null };
  const at = first.from;
  const steps = leg.steps.filter(s => s.at < at);
  const shape = leg.shape.slice(0, at + 1);
  const km = edges.filter(e => e.to <= at).reduce((a, e) => a + e.km, 0);
  const frac = leg.km ? km / leg.km : 1;
  const trackKm = edges.filter(e => e.from >= at && e.kind === '4wd').reduce((a, e) => a + e.km, 0);
  const name = first.names[0];
  steps.push({ type: 4, text: `Park here — ${name ? `${name} becomes` : 'the way on is'} a sand or dirt track (4WD only).`, km: 0, s: 0, at, end: at, names: [], kind: 'park' });
  return { leg: { ...leg, shape, steps, km, s: leg.s * frac }, cut: { at: shape[shape.length - 1], trackKm } };
}

