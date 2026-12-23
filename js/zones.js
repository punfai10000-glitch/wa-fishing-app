// Point-in-polygon legal check against WA marine park zones (data/zones/marine-parks.geojson).
// Big outlines (Wudjari, Perth metro wire-trace area: 5,000–9,000 points) are indexed by latitude band once, so a
// test only walks the edges that cross the point's latitude instead of the whole outline.
const ringIdx = new WeakMap();
function bandsFor(ring) {
  let idx = ringIdx.get(ring);
  if (idx) return idx;
  let y0 = Infinity, y1 = -Infinity;
  for (const p of ring) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const nb = Math.max(1, Math.min(256, Math.ceil(ring.length / 32))), h = (y1 - y0) / nb || 1;
  const bands = Array.from({ length: nb }, () => []);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = Math.min(ring[i][1], ring[j][1]), b = Math.max(ring[i][1], ring[j][1]);
    const s = Math.max(0, Math.floor((a - y0) / h)), e = Math.min(nb - 1, Math.floor((b - y0) / h));
    for (let k = s; k <= e; k++) bands[k].push(i, j);
  }
  ringIdx.set(ring, idx = { y0, h, nb, bands });
  return idx;
}
function inRing(pt, ring) {
  let c = false;
  if (ring.length < 64) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }
  const { y0, h, nb, bands } = bandsFor(ring);
  const k = Math.floor((pt[1] - y0) / h);
  if (k < 0 || k >= nb) return false;
  const e = bands[k];
  for (let n = 0; n < e.length; n += 2) {
    const [xi, yi] = ring[e[n]], [xj, yj] = ring[e[n + 1]];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) c = !c;
  }
  return c;
}
function inPolygon(pt, poly) {
  if (!inRing(pt, poly[0])) return false;
  for (let k = 1; k < poly.length; k++) if (inRing(pt, poly[k])) return false; // holes
  return true;
}
function contains(geom, pt) {
  if (!geom) return false;
  if (!geom._bb) {   // bounding box once per zone: most points are rejected without walking the polygon
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    const walk = x => { if (typeof x[0] === 'number') { if (x[0] < a) a = x[0]; if (x[0] > c) c = x[0]; if (x[1] < b) b = x[1]; if (x[1] > d) d = x[1]; } else x.forEach(walk); };
    walk(geom.coordinates); Object.defineProperty(geom, '_bb', { value: [a, b, c, d] });
  }
  const [a, b, c, d] = geom._bb;
  if (pt[0] < a || pt[0] > c || pt[1] < b || pt[1] > d) return false;
  if (geom.type === 'Polygon') return inPolygon(pt, geom.coordinates);
  if (geom.type === 'MultiPolygon') {
    // long council strips are hundreds of pieces along the coast: skip each piece by its own box first
    if (!geom._pbb) Object.defineProperty(geom, '_pbb', { value: geom.coordinates.map(p => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [x, y] of p[0]) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
      return [a, b, c, d];
    }) });
    const bb = geom._pbb;
    for (let i = 0; i < bb.length; i++) {
      const [a1, b1, c1, d1] = bb[i];
      if (pt[0] < a1 || pt[0] > c1 || pt[1] < b1 || pt[1] > d1) continue;
      if (inPolygon(pt, geom.coordinates[i])) return true;
    }
    return false;
  }
  return false;
}

// Holes inside a no-fishing / no-spearfishing zone are usually land or enclosed water (an island in the middle of a
// sanctuary, the Port Coogee marina island inside the Cockburn strip). You can't fish a hole without your line or
// spear landing in the zone around it, so fill each hole — unless another zone covers it (it has its own rules).
function holePoint(r) {
  let x = 0, y = 0; for (const p of r) { x += p[0]; y += p[1]; }
  const c = [x / r.length, y / r.length]; if (inRing(c, r)) return c;
  const n = r.length;
  for (let i = 0; i < n / 2; i++) { const a = r[i], b = r[(i + Math.floor(n / 2)) % n], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (inRing(m, r)) return m; }
  return null;
}
export function fillEnclosedHoles(zones) {
  const feats = zones?.features || [];
  const own = f => !['marine_park', 'species', 'gear'].includes(f.properties?.zone_type);   // a species closure covering the whole sound doesn't count
  let filled = 0;
  for (const f of feats) {
    const p = f.properties || {}, g = f.geometry;
    if (!g || !(p.zone_type === 'sanctuary' || (p.prohibits || []).length)) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) for (let k = poly.length - 1; k >= 1; k--) {
      const pt = holePoint(poly[k]);
      if (pt && feats.some(o => o !== f && own(o) && contains(o.geometry, pt))) continue;
      poly.splice(k, 1); filled++;
    }
  }
  return filled;
}

// metres from a point to the nearest edge of a polygon (for zones traced from maps, whose edges are approximate)
function edgeDist(geom, pt) {
  const k = Math.cos(pt[1] * Math.PI / 180) * 111320, m = 110540;
  let best = Infinity;
  const ring = r => { for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - pt[0]) * k, ay = (r[i - 1][1] - pt[1]) * m, bx = (r[i][0] - pt[0]) * k, by = (r[i][1] - pt[1]) * m;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy); if (d < best) best = d; } };
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  polys.forEach(p => p.forEach(ring));
  return best;
}
const NEAR_M = 250;
const nearCache = new Map();
// Sanctuary / no-fishing zones traced from a map that end just outside this point (within NEAR_M)
const EDGE_M = 100;   // exact zone edges: warn within this distance
export function nearZonesFor(zones, loc) {
  if (!zones?.loaded || !zones.features?.length) return [];
  if (nearCache.has(loc.id)) return nearCache.get(loc.id);
  const pt = loc.geometry.coordinates, dLat = NEAR_M / 110540, dLng = dLat / Math.cos(pt[1] * Math.PI / 180);
  const out = [];
  for (const f of zones.features) {
    const p = f.properties || {};
    if (!(p.zone_type === 'sanctuary' || (p.prohibits || []).length)) continue;
    contains(f.geometry, [0, 0]);   // makes sure the bounding box exists
    const [a, b, c, d] = f.geometry._bb;
    if (pt[0] < a - dLng || pt[0] > c + dLng || pt[1] < b - dLat || pt[1] > d + dLat) continue;
    if (contains(f.geometry, pt)) continue;
    const dist = edgeDist(f.geometry, pt);
    if (dist <= (p.approx ? NEAR_M : EDGE_M)) out.push({ ...p, dist: Math.round(dist) });
  }
  nearCache.set(loc.id, out);
  return out;
}

// Is this exact point inside a zone where the activity is banned (sanctuary, or prohibited without a permit)?
export function bannedAt(zones, pt, act) {
  if (!zones?.loaded || !zones.features?.length) return false;
  let ban = false, permit = false;
  // only the zones that matter for this activity, worked out once (this runs for every coast vertex at start-up)
  const rk = '_rel_' + act;
  if (!zones[rk] || zones[rk].n !== zones.features.length) {
    const rel = zones.features.filter(f => { const p = f.properties || {}; return p.zone_type === 'sanctuary' || (p.prohibits || []).includes(act) || (p.permits || []).includes(act); });
    rel.forEach(f => contains(f.geometry, [0, 0]));
    rel.n = zones.features.length; Object.defineProperty(zones, rk, { value: rel, writable: true, configurable: true });
  }
  const x = pt[0], y = pt[1];
  for (const f of zones[rk]) {
    const bb = f.geometry?._bb;
    if (!bb || x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
    const p = f.properties || {};
    if (!contains(f.geometry, pt)) continue;
    if (p.zone_type === 'sanctuary') return true;
    if ((p.permits || []).includes(act)) permit = true; else ban = true;
  }
  return ban && !permit;
}

const cache = new Map();
export function zoneHitsFor(zones, loc) {
  if (!zones?.loaded || !zones.features?.length) return [];
  if (cache.has(loc.id)) return cache.get(loc.id);
  const pt = loc.geometry.coordinates;
  const hits = zones.features.filter(f => contains(f.geometry, pt)).map(f => f.properties);
  cache.set(loc.id, hits);
  return hits;
}

// Plain-English legal status for a spot (activity: 'shore' | 'spear').
// Sources: DPIRD fishing orders (sanctuaries, park zones, wrecks, closures — data/zones/closures.geojson, each
// with the exact rules read from its order) on top of CAPAD marine park outlines, plus the statewide ban on
// spearfishing in rivers and estuaries.
// Returns { state: ok|caution|blocked|unchecked, text, link, notes[], allow: {shore, spear}, why: {shore, spear}, zones[] }
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ACT = { shore: 'Line fishing', spear: 'Spearfishing' };
// Parks whose zoning isn't in the DPIRD order data (checked Nov 2026)
const PARK_NOTES = [
  { re: /swan estuary/i, state: 'ok', link: 'https://exploreparks.dbca.wa.gov.au/park/swan-estuary-marine-park',
    text: 'Inside Swan Estuary Marine Park (Alfred Cove, Pelican Point or Milyu) — the whole park is a general use zone: line fishing is allowed anywhere in it under the normal rules. (Spearfishing is banned in all rivers and estuaries.)' },
  { re: /walpole/i, state: 'ok', link: 'https://exploreparks.dbca.wa.gov.au/park/walpole-and-nornalup-inlets-marine-park',
    text: 'Inside Walpole and Nornalup Inlets Marine Park — zoned for recreation: rod and line, crabbing and prawning allowed under the Walpole fishing order and normal rules.' },
  { re: /mamang|wudjari|western bight|mirning/i, state: 'caution', link: 'https://www.dbca.wa.gov.au/scmp',
    text: 'Inside the South Coast Marine Park (created Dec 2024). Fishing is allowed in most of it, but it has sanctuary zones (no fishing at all) that are NOT in the app for this part yet. Check the DBCA zoning map before you fish here.' }
];
const monthOf = t => new Date(t ?? Date.now()).getMonth() + 1;

function verdict(hits, loc, act) {
  const permit = hits.find(h => (h.permits || []).includes(act));
  const sanct = hits.find(h => h.zone_type === 'sanctuary');
  if (sanct) return { ok: false, why: `${sanct.name} — ${sanct.note}`, link: sanct.link };
  const ban = hits.find(h => (h.prohibits || []).includes(act));
  if (ban && !permit) return { ok: false, why: `${ban.name} — ${ban.note}`, link: ban.link };
  if (act === 'spear' && loc.estuary) return { ok: false, why: 'Spearfishing is banned in all WA rivers, estuaries, creeks and inland waters (the one exception: a hand spear, or gidgie, may be used to take estuarine cobbler in estuaries).', link: 'https://www.dpird.wa.gov.au/individuals/recreational-fishing/recreational-fishing-rules/' };
  return { ok: true, why: permit && ban ? permit.note : '' };
}

export function legalStatus(zones, loc, activity = 'shore', { t } = {}) {
  if (!zones?.loaded) return { state: 'unchecked', text: 'Marine park zones not loaded yet.', notes: [], allow: {}, why: {}, zones: [] };
  const hits = zoneHitsFor(zones, loc);
  const m = monthOf(t);
  const v = { shore: verdict(hits, loc, 'shore'), spear: verdict(hits, loc, 'spear') };
  const allow = { shore: v.shore.ok, spear: v.spear.ok }, why = { shore: v.shore.why, spear: v.spear.why };
  // every zone that adds a rule here, with its exact allowed / not-allowed list
  // a park's catch-all 'general use' area overlaps its own special zones; where a more specific zone of the same order
  // applies (e.g. Shoalwater Bay wildlife area), show that one only — otherwise the card lists "✓ Spearfishing" and "✗ Spearfishing"
  const specific = h => !['marine_park', 'general_use', 'species', 'gear'].includes(h.zone_type);
  const shadowed = h => h.zone_type === 'general_use' && h.order && hits.some(o => o !== h && specific(o) && o.order === h.order);
  const zonesHere = hits.filter(h => h.zone_type !== 'marine_park' && !shadowed(h) && (!h.caution_for || h.caution_for.includes(activity))).map(h => {
    const seasonal = h.months?.length;
    const active = !seasonal || h.months.includes(m);
    return { name: h.name, type: h.zone_type, note: h.note, details: h.details || [], link: h.link, guide: h.guide, danger: !!h.danger, marina: !!h.marina, okFor: h.ok_for || [], seasonal: !!seasonal, active, approx: !!h.approx };
  });
  const notes = zonesHere.filter(z => z.type === 'species' || z.type === 'gear').map(z => ({ text: `${z.name}${z.seasonal ? (z.active ? ' — closed now' : ' — open now') : ''}`, link: z.link }));
  const me = v[activity] || v.shore;
  const park = hits.find(h => h.zone_type === 'marine_park');
  const parkCovered = park && (zones.covers_parks || []).some(n => (park.name || '').toLowerCase().includes(n.toLowerCase()));
  // daylight-only places (Garden Island): closed to the public after dark
  const sun = window.SunCalc && t != null ? window.SunCalc.getTimes(new Date(`${new Date(t + 8 * 3600e3).toISOString().slice(0, 10)}T12:00:00+08:00`), loc.geometry.coordinates[1], loc.geometry.coordinates[0]) : null;
  const dl = sun && hits.find(h => h.daylight_only);
  if (dl && (t < +sun.sunrise || t > +sun.sunset)) for (const a of ['shore', 'spear']) if (allow[a]) { allow[a] = false; Object.assign(v[a], { ok: false, why: `${dl.name} — open to the public in daylight only. Visitors must leave before dark.`, link: dl.link }); why[a] = v[a].why; }
  // closed for part of the year (Penguin Island: June to mid-October); 'maybe' dates are the fuzzy edges ("early June", "mid-October")
  const md = new Date((t ?? Date.now()) + 8 * 3600e3).toISOString().slice(5, 10);
  const inMd = r => (r || []).some(([a, b]) => md >= a && md <= b);
  const shut = hits.find(h => inMd(h.closed_md)), maybeShut = !shut && hits.find(h => inMd(h.maybe_closed_md));
  if (shut) for (const a of ['shore', 'spear']) if (allow[a]) { allow[a] = false; Object.assign(v[a], { ok: false, why: shut.closed_why || `${shut.name} — closed at this time of year.`, link: shut.link }); why[a] = v[a].why; }
  const base = { notes, allow, why, zones: zonesHere, park: park?.name || null };
  // what you may NOT take here even though fishing is allowed (Shoalwater: urchins, shellfish) — shown next to every
  // "allowed", because a green tick alone read as "anything goes" (Chloe, 19 Dec: took urchins at Point Peron)
  base.noTake = [...new Set(zonesHere.filter(z => z.active).flatMap(z => z.details.filter(d => d.startsWith('✗')).map(d => d.replace(/^✗\s*/, ''))))]
    .filter(d => !/\b(nets?|scuba|hookah|spearfishing|line fishing|anchor|boats?|land|swim|wire trace|gear)/i.test(d.split(/\s[—(]/)[0]));   // things you take, not gear or activities
  if (!me.ok) return { ...base, state: 'blocked', text: me.why, link: me.link };
  // only warn about a nearby traced edge if that zone bans what you're doing
  const close = nearZonesFor(zones, loc).find(z => z.zone_type === 'sanctuary' || (z.prohibits || []).includes(activity));
  const what = c => c.zone_type === 'sanctuary' || ['shore', 'spear'].every(a => (c.prohibits || []).includes(a)) ? 'no fishing' : (c.prohibits || []).includes('spear') ? 'no spearfishing' : 'no line fishing';
  if (close && close.approx) return { ...base, state: 'caution', unverified: true, text: `Only about ${close.dist} m from the ${close.name} (${what(close)}). Its line in the app is traced from the official map and can be out by ~100 m — check the signs and the DBCA map before you fish here.`, link: close.link };
  // exact (gazetted) edges: the line still isn't marked on the water, so warn within 100 m
  if (close) return { ...base, state: 'caution', text: `About ${close.dist} m from the edge of the ${close.name} (${what(close)}). The line isn't marked on the water — tap the locate button (⌖) to see where you are, and stay well clear (currents drift you).`, link: close.link, nearEdge: close.dist };
  if (maybeShut) return { ...base, state: 'caution', text: `${maybeShut.name} — it may be closed on these dates (the seasonal closure starts after the June long weekend and ends mid-October). Check DBCA Park Alerts before you go.`, link: maybeShut.link };
  // council beach rules for spearguns not read yet (many councils ban spearguns on their beaches): never show a plain 'allowed'
  // a marina's own (unread) rules are more specific than the council's, so show that one first
  const unchecked = activity === 'spear' && (zonesHere.find(z => z.type === 'council_unchecked' && z.marina) || zonesHere.find(z => z.type === 'council_unchecked'));
  const danger = zonesHere.find(z => z.danger);
  if (danger) return { ...base, state: 'caution', danger: true, text: `${danger.name} — ${danger.note}`, link: danger.link };
  if (unchecked) return { ...base, state: 'caution', unverified: true, text: unchecked.note, link: unchecked.link };
  // a zone whose own list says this activity is allowed (✓ Line fishing and spearfishing) isn't a reason to warn
  const saysOk = z => z.details.some(d => d.startsWith('✓') && (activity === 'spear' ? /spearfishing/i : /line fishing/i).test(d));
  const special = zonesHere.find(z => !z.okFor.includes(activity) && !saysOk(z) && (z.type === 'restricted' || z.type === 'special_purpose'));
  if (special) return { ...base, state: 'caution', text: `${special.name} — ${special.note}`, link: special.link };
  // a park's general use area allows this activity; its ✗ lines are about what you may TAKE (e.g. Shoalwater: no urchins
  // or shellfish), which the card lists — that's not a reason to call the spot "check the rules first" (Chloe, 17 Dec:
  // Point Peron should show as a good, legal spearfishing spot)
  const gu = zonesHere.find(z => z.type === 'general_use' || ((z.type === 'restricted' || z.type === 'special_purpose') && saysOk(z)));
  if (gu && parkCovered) return { ...base, state: 'ok', text: `${gu.name} — ${gu.note}`, link: gu.link };
  if (park && /nature reserve/i.test(park.park_type || '') && !parkCovered)
    return { ...base, state: 'ok', text: `Next to ${park.name} Nature Reserve (islands). Normal fishing rules apply in the water; landing on the islands may be restricted — check DBCA.`, link: 'https://exploreparks.dbca.wa.gov.au/' };
  const pn = park && PARK_NOTES.find(n => n.re.test(park.name || ''));
  if (park && !parkCovered && pn) return { ...base, state: pn.state, unverified: pn.state === 'caution', text: pn.text, link: pn.link };
  if (park && !parkCovered) return { ...base, state: 'caution', unverified: true, text: `Inside ${park.name}. Its zones aren't in the app yet — check the DBCA zoning map before fishing.`, link: 'https://exploreparks.dbca.wa.gov.au/' };
  if (park) return { ...base, state: 'ok', text: `Inside ${park.name}, outside its sanctuary zones. Normal fishing rules apply.${/mamang|wudjari/i.test(park.name || '') ? ' (Zones here are traced from the DBCA map — check signs near any boundary.)' : ''}` };
  const active = zonesHere.filter(z => z.active && (z.type === 'species' || z.type === 'gear'));
  if (active.length) return { ...base, state: 'caution', text: 'Not in a marine park or sanctuary, but extra rules apply here (below).' };
  return { ...base, state: 'ok', text: 'Not in a marine park, sanctuary or closed area. Normal bag and size limits apply.' };
}

// "What's allowed here" box for cards and pages: a yes/no line per activity, then each zone's exact rules.
// One-line rules strip at the top of a card (Chloe, 24 Dec: card looked messy) — the full detail sits in a folded section.
const dedupe = list => { const seen = new Set(); return (list || []).filter(d => { const k = d.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]+/g, ' ').trim().split(' ').slice(0, 4).join(' '); if (seen.has(k)) return false; seen.add(k); return true; }); };
export function legalStrip(ls) {
  if (ls.state === 'unchecked') return `<div class="rules-strip warn"><span>⚠ ${esc(ls.text)}</span></div>`;
  const yn = a => `<span class="rs-item ${ls.allow[a] ? 'yes' : 'no'}">${a === 'spear' ? '🔱' : '🎣'} ${ACT[a]} <b>${ls.allow[a] ? '✓' : '✗'}</b></span>`;
  const nt = ls.state !== 'blocked' ? dedupe(ls.noTake).map(d => d.replace(/^✗\s*/, '').replace(/\s*\(cl[^)]*\)/g, '')).filter(d => !/spear ?gun|gidge|hawaiian sling/i.test(d)) : [];   // spearfishing already shows ✓/✗
  const cut = d => d.length > 48 ? d.slice(0, 46).replace(/[\s,(—-]+\S*$/, '') + '…' : d;
  const short = nt.slice(0, 2).map(cut).join(' · ') + (nt.length > 2 ? ` +${nt.length - 2} more` : '');
  return `<div class="rules-strip ${ls.state === 'blocked' ? 'danger' : ls.state === 'ok' ? 'ok' : 'warn'}">${yn('shore')}${yn('spear')}${short ? `<span class="rs-nt">✗ Can't take: ${esc(short)}</span>` : ''}</div>`;
}
export function legalHTML(ls, { small = true } = {}) {
  if (ls.state === 'unchecked') return `<div class="notice ${small ? 'small' : ''}"><strong>Rules:</strong> ${esc(ls.text)}</div>`;
  const same = !ls.allow.shore && !ls.allow.spear && ls.why.shore === ls.why.spear;
  const yn = a => `<div class="allow-row"><span>${a === 'spear' ? '🔱' : '🎣'} ${ACT[a]}</span><b class="${ls.allow[a] ? 'yes' : 'no'}">${ls.allow[a] ? '✓ Allowed' : '✗ Not allowed'}</b></div>
    ${(!ls.allow[a] || ls.why[a]) && !(same && a === 'shore') ? `<div class="allow-why">${esc(ls.why[a])}</div>` : ''}`;
  const zoneBox = z => `<div class="zone-rules${z.seasonal && !z.active ? ' inactive' : ''}"><strong>${esc(z.name)}</strong>${z.seasonal ? ` <span class="pill ${z.active ? 'blk-legal' : 'good'}">${z.active ? 'Closed now' : 'Open now'}</span>` : ''}
      ${z.details.length ? `<ul>${z.details.map(d => `<li class="${d.startsWith('✗') ? 'no' : d.startsWith('✓') ? 'yes' : ''}">${esc(d)}</li>`).join('')}</ul>` : `<div>${esc(z.note)}</div>`}
      ${z.link ? `<a href="${esc(z.link)}" target="_blank" rel="noopener">${z.approx ? 'Official zoning map & plan ↗' : 'Read the official order ↗'}</a>` : ''}${z.guide ? ` · <a href="${esc(z.guide)}" target="_blank" rel="noopener">Park visitor guide &amp; map ↗</a>` : ''}</div>`;
  // name the activity that is banned, so "Not allowed" never sits above "Line fishing ✓ Allowed"
  const banned = ['shore', 'spear'].filter(a => !ls.allow[a]);
  const blockedHead = banned.length === 2 ? '⛔ No fishing allowed here' : banned.length === 1 ? `⛔ ${ACT[banned[0]]} not allowed here` : '⛔ Not allowed here';
  const head = { blocked: blockedHead, caution: '⚠ Special rules here', ok: '✓ Rules check' }[ls.state];
  return `<div class="notice legal-box ${small ? 'small' : ''} ${ls.state === 'blocked' ? 'danger' : ls.state === 'ok' ? 'info' : 'warn'}">
    <div class="legal-head"><strong>${head}</strong></div>
    ${yn('shore')}${yn('spear')}
    ${ls.state !== 'blocked' && ls.noTake?.length ? `<div class="no-take"><strong>✗ But you can't take:</strong><ul>${dedupe(ls.noTake).map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>` : ''}
    <div class="legal-text">${esc(ls.state === 'blocked' ? '' : ls.text)}</div>
    ${ls.zones.map(zoneBox).join('')}
    <div class="muted legal-foot">Bag and size limits, licences and statewide closures still apply. From the official fishing orders (DPIRD) and DBCA zoning maps — signs on site and new orders win.</div></div>`;
}

// ---- Can I take THIS species here? (used by "Where to catch") -----------------------------------------------
// Urchins and rock lobster are taken by hand while snorkelling or diving from shore ('hand'): a speargun ban doesn't
// stop that, but a zone that allows line fishing only, or no fishing, or no swimming/diving does. Some zones allow
// one kind of catch only (rock lobster in scientific reference areas; lobster and crabs at the Yallingup Reef
// observation area). Species closures (zone_type 'species') name a species_id or a list in species_ids.
const LOBSTERS = ['western_rock_lobster', 'southern_rock_lobster'];
const HAND_ALLOW = [
  { re: /rock lobster OK|Only rock lobster|except rock lobster|hand collection of abalone, rock lobster/i, ids: LOBSTERS },
  { re: /only take squid, cuttlefish, rock lobster and blue swimmer crab/i, ids: [...LOBSTERS, 'blue_swimmer_crab'] },
  { re: /plus crabs, prawns and marron/i, ids: ['blue_swimmer_crab'] }
];
const HAND_BAN = /only line fishing|line fishing from the shore only|only rod or handline|shore line fishing and trolling|only rod and line or handline|except by line fishing|no fishing|banned all diving|no swimming|swimming prohibited|swimming or diving .*prohibited|closed to the public|exclusion zone/i;
const allowsHere = (h, id) => HAND_ALLOW.some(a => a.re.test(h.note || '') && a.ids.includes(id));
const speciesHit = (h, id) => h.zone_type === 'species' && (h.species_id === id || (h.species_ids || []).includes(id));

export const isUrchin = id => /urchin|diadema/i.test(id || '');
export const isTurban = id => /turban/i.test(id || '');
/** species the coast line is coloured for (hand-collected on reef: urchins, turban snails) */
export const isReefPick = id => isUrchin(id) || isTurban(id);
export const isSquid = id => /calamari|squid|cuttle/i.test(id || '');
const URCHIN_GUIDE = 'https://fish.wa.gov.au/Documents/recreational_fishing/additional_fishing_information/sea_urchin_guide.pdf';

/** { ok, why, link, caution? } for taking species `id` at `loc` by `method` ('hand' | 'shore' | 'spear') at time t */
// Marine parks start at the high water mark, but the mapped park edges are simplified and can sit tens of metres offshore,
// so a pin on the reef edge looked "outside" (Chloe, 21 Dec: -34.35563, 115.12802 next to Ngari Capes said urchins OK).
// Urchins and turban snails are picked in the water, so look up to 300 m around the pin for a park or sanctuary.
function nearbyHits(zones, loc, test) {
  const [lng, lat] = loc.geometry.coordinates, k = Math.cos(lat * Math.PI / 180);
  for (const m of [60, 150, 300]) for (let a = 0; a < 360; a += 22.5) {
    const r = a * Math.PI / 180, p = { id: `${loc.id || 'p'}~${m}~${a}`, geometry: { coordinates: [lng + m * Math.sin(r) / (111320 * k), lat + m * Math.cos(r) / 110540] } };
    const h = zoneHitsFor(zones, p).find(test);
    if (h) return { ...h, near: m };
  }
  return null;
}
const isMarinePark = h => h.zone_type === 'marine_park' && /WA[ _]DBCA/.test(h.authority || '') && h.park_type === 'Marine Park';
const nearNote = h => h?.near ? ` (its mapped edge is about ${h.near} m from this pin — the park starts at the high water mark, so the reef and water here are in it)` : '';
export function legalFor(zones, loc, id, method = 'shore', t = Date.now()) {
  if (!zones?.loaded) return { ok: true, caution: true, why: 'Marine park zones not loaded yet.' };
  const hits = zoneHitsFor(zones, loc), m = monthOf(t);
  const closed = hits.find(h => speciesHit(h, id) && (!h.months?.length || h.months.includes(m)));
  if (closed) return { ok: false, why: `${closed.name} — ${closed.note}`, link: closed.link };
  const sanct = hits.find(h => h.zone_type === 'sanctuary') || (isReefPick(id) ? nearbyHits(zones, loc, h => h.zone_type === 'sanctuary') : null);
  if (sanct) return { ok: false, why: `${sanct.name}${nearNote(sanct)} — ${sanct.note}`, link: sanct.link };
  // Sea urchins and turban snails in marine parks (researched 23 Dec, Chloe: "update the rule"):
  //  - Shoalwater Islands and Marmion: their recreational fishing orders ban all fishing except a list of activities; neither
  //    list allows urchins (line, net and spear items say "do not apply to sea urchin") or turban snails → not allowed park-wide.
  //  - Every other marine park: DPIRD's sea urchin guide (Dec 2024) names only sanctuary zones (e.g. Ngari Capes) and a few
  //    named areas (Rottnest, Cottesloe, Murray Reef, Watermans Reef — mapped as zones whose rules list urchins), and DBCA says
  //    hand fishing is allowed outside sanctuary zones; but the guide's general line says "prohibited in marine protected
  //    areas" → allowed, shown as "check rules".
  if (isReefPick(id)) {
    const what = isUrchin(id) ? 'sea urchins' : 'turban snails';
    const listed = hits.find(h => (h.details || []).some(d => d.startsWith('✗') && (isUrchin(id) ? /urchin/i : /turban|shellfish|mollusc|urchin/i).test(d)));
    if (listed) return { ok: false, why: `${listed.name} — ${what}${isTurban(id) ? ' and other shellfish' : ''} can't be taken here.`, link: listed.link || URCHIN_GUIDE };
    const park = hits.find(isMarinePark) || nearbyHits(zones, loc, isMarinePark);
    if (park && /shoalwater|marmion/i.test(park.name || '')) {
      const order = /shoalwater/i.test(park.name) ? 'Prohibition on Recreational Fishing (Shoalwater Islands Marine Park) Order 2010' : 'Prohibition on Recreational Fishing (Marmion Marine Park) Order 1999';
      return { ok: false, why: `Inside ${park.name} Marine Park${nearNote(park)} — ${what} can't be taken anywhere in this park: the ${order} only allows a list of activities, and taking ${what} isn't one of them. (DPIRD's 2024 urchin guide mentions only the sanctuary zones, but the order is the law — check with DPIRD if unsure.)`,
        link: /shoalwater/i.test(park.name) ? 'https://www.wa.gov.au/system/files/2024-07/prohibition_on_recreational_fishing_shoalwater_islands_marine_park_order_2010.pdf' : 'https://www.wa.gov.au/system/files/2024-07/prohibition_on_recreational_fishing_marmion_marine_park_order_1999.pdf' };
    }
    if (park) return { ok: true, caution: true, why: `Inside ${park.name} Marine Park${nearNote(park)}, outside its sanctuary zones — DPIRD's urchin guide lists no ban here and DBCA allows hand fishing outside sanctuaries, so ${what} can be taken (${isUrchin(id) ? '20' : '10'} a day). ⚠ Check rules: the guide's general line says urchin fishing is "prohibited in marine protected areas" — read the park signs, and never in a sanctuary zone.`, link: URCHIN_GUIDE };
    const rott = hits.find(h => /rottnest/i.test(h.name || ''));
    if (rott) return { ok: false, why: `Rottnest Island — DPIRD's urchin guide says you may not take sea urchins or other shellfish at Rottnest.`, link: URCHIN_GUIDE };
  }
  if (method === 'hand') {
    // species closures (e.g. pink snapper in Cockburn Sound) only close that species — handled above, never a hand ban
    const ban = hits.find(h => h.zone_type !== 'species' && !allowsHere(h, id) && (HAND_BAN.test(h.note || '') || ((h.prohibits || []).includes('shore') && (h.prohibits || []).includes('spear'))));
    if (ban) return { ok: false, why: `${ban.name} — ${ban.note}`, link: ban.link };
    if (hits.some(h => h.daylight_only || h.closed_md)) {   // seasonal / daylight-only places (Penguin Island, Garden Island)
      const ls = legalStatus(zones, loc, 'shore', { t });
      if (!ls.allow.shore) return { ok: false, why: ls.why.shore, link: ls.link };
    }
    const unchecked = hits.find(h => h.zone_type === 'council_unchecked' && h.marina);
    if (unchecked) return { ok: true, caution: true, why: unchecked.note, link: unchecked.link };
    const near = nearZonesFor(zones, loc).find(z => z.zone_type === 'sanctuary');
    if (near) return { ok: true, caution: true, why: `About ${near.dist} m from the ${near.name} (no fishing). Stay well clear of the line.`, link: near.link };
    return { ok: true, why: '' };
  }
  const ls = legalStatus(zones, loc, method, { t });
  if (!ls.allow[method]) {
    const allowed = hits.some(h => allowsHere(h, id) && !(h.zone_type === 'sanctuary'));
    if (!allowed) return { ok: false, why: ls.why[method] || ls.text, link: ls.link };
  }
  return { ok: true, caution: ls.state === 'caution', why: ls.state === 'caution' ? ls.text : '', link: ls.link };
}
