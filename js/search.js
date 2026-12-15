// Offline, typo-tolerant search over the app's own names: areas, fishing spots, coast towns and the weekly OpenStreetMap
// place list (data/places.json: suburbs, beaches, bays, points, islands, reefs, boat ramps, jetties, campsites…).
// "cotesloe", "scarbrough", "mandura", "rotnest", "point peron" → the right place; exact and prefix matches rank first.

let placesP = null, places = null;
export function loadPlaceIndex() {
  if (!placesP) placesP = fetch('data/places.json').then(r => (r.ok ? r.json() : null)).then(d => {
    if (!d) return [];
    places = d.places.map(([name, k, lat, lng, alt]) => ({ kind: 'place', name, sub: d.kinds[k], rank: k, lat, lng, alt: alt || '' }));
    for (const p of places) prep(p);
    return places;
  }).catch(() => (places = []));
  return placesP;
}
export const placeIndex = () => places || [];

const WORD = { saint: 'st', mount: 'mt', point: 'pt', port: 'pt', north: 'n', south: 's', east: 'e', west: 'w', beach: 'bch', island: 'is', the: '' };
export function norm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’`.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map(w => WORD[w] ?? w).filter(Boolean).join(' ');
}
// cache the normalised name (+ other names) and where words start
function prep(item) {
  if (item._n != null) return item;
  const names = [item.name, ...String(item.alt || '').split(';')].map(norm).filter(Boolean);
  item._n = names;
  item._flat = names.map(n => n.replace(/ /g, ''));
  item._starts = names.map(n => { const st = [0]; let j = 0; for (const w of n.split(' ')) { if (j) st.push(j); j += w.length; } return st; });
  return item;
}

// Damerau-Levenshtein (optimal string alignment), stopping early past `max`
function dist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v); if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}
const allowed = n => (n <= 4 ? (n === 4 ? 1 : 0) : n <= 7 ? 1 : n <= 11 ? 2 : 3);

/** 0 = exact, 1 = starts with, 2 = a word starts with, 3 = contains, 4+ = typo match (4 + edits), null = no match */
export function matchScore(item, q) {
  prep(item);
  const qn = norm(q), qf = qn.replace(/ /g, '');
  if (!qf) return null;
  let best = null;
  const take = s => { if (best == null || s < best) best = s; };
  item._n.forEach((n, i) => {
    const f = item._flat[i];
    if (n === qn || f === qf) return take(0);
    if (n.startsWith(qn) || f.startsWith(qf)) return take(1);
    if ((' ' + n).includes(' ' + qn)) return take(2);
    if (qf.length >= 3 && f.includes(qf)) return take(3);
    // several words typed ("woodman ramp", "cott bch"): every word starts a word of the name, allowing a typo in longer words
    const qw = qn.split(' ');
    if (qw.length > 1) {
      const nw = n.split(' ');
      if (qw.every(w => nw.some(x => x.startsWith(w) || (w.length >= 5 && x[0] === w[0] && dist(w, x.slice(0, w.length), 1) <= 1)))) return take(3);
    }
    const max = allowed(qf.length);
    if (!max) return;
    // compare with the name, and with each piece of the name that starts at a word, a little shorter or longer than the query
    let d = f[0] === qf[0] || qf.length >= 10 ? dist(qf, f, max) : max + 1;   // a wrong first letter only counts in long names
    for (const st of item._starts[i]) for (let L = qf.length - max; L <= qf.length + max && d > 0; L++) {
      if (L < 3 || st + L > f.length || f[st] !== qf[0]) continue;   // typos are rarely in the first letter
      d = Math.min(d, dist(qf, f.slice(st, st + L), max));
    }
    if (d <= max) take(4 + d);
  });
  return best;
}

/** items: [{name, alt?, rank?}] → best matches, sorted (match quality, then item rank, then shorter name) */
export function search(items, q, limit = 8) {
  const out = [];
  for (const it of items) {
    const s = matchScore(it, q);
    if (s != null) out.push([s, it.rank ?? 50, it.name.length, it]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const seen = new Set(), res = [];
  for (const [s, , , it] of out) {
    const key = it.name.toLowerCase() + '|' + (it.sub || '') + '|' + Math.round((it.lat ?? 0) * 5) + '|' + Math.round((it.lng ?? 0) * 5);   // same name and kind within ~20 km: once
    if (seen.has(key)) continue;
    seen.add(key); res.push({ ...it, fuzzy: s >= 4 });
    if (res.length >= limit) break;
  }
  // a fishing app: "cottesloe" should land on Cottesloe Beach, not the suburb 450 m inland. When a town/suburb comes
  // first and a beach, bay, point or jetty of the same name is also in the list, put that one first.
  const COAST = new Set(['Beach', 'Bay', 'Point / cape', 'Jetty / groyne', 'Boat ramp', 'Reef', 'Marina / harbour']);
  if (res.length > 1 && ['Town', 'Suburb', 'Locality'].includes(res[0].sub)) {
    const base = res[0].name.toLowerCase();
    const i = res.findIndex((r, k) => k > 0 && COAST.has(r.sub) && r.name.toLowerCase().startsWith(base + ' ') && Math.abs((r.lat ?? 0) - (res[0].lat ?? 0)) < 0.1);
    if (i > 0) res.unshift(...res.splice(i, 1));
  }
  return res;
}

/** nearest Town or Suburb from the place list within km (for "Beach · near Scarborough") */
export function nearestTown(lat, lng, km = 12) {
  let best = null;
  const k = Math.cos(lat * Math.PI / 180);
  for (const p of places || []) {
    if (p.rank > 1) continue;
    const d = Math.hypot((p.lng - lng) * k, p.lat - lat) * 111;
    if (d <= km && (!best || d < best.d)) best = { d, p };
  }
  return best?.p.name ?? null;
}
