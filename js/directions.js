// Directions to a spot: drive (2WD or 4WD) to where the vehicle can go, then walk — turn by turn, with street,
// track and path names. Routing: Valhalla (FOSSGIS public server, OpenStreetMap data, free with fair use).
// 2WD: tracks avoided; if the only way in is a sand/dirt 4WD track, the drive stops where it starts and you walk.
// Road surfaces come from OpenStreetMap via Valhalla's trace_attributes (sealed / gravel / dirt-sand track).
import { state } from './app.js';
import { esc, comboKeys } from './ui.js';
import * as store from './storage.js';
import { openSheet, closeSheet } from './sheet.js';
import { getMap } from './map.js';
import { search as searchNames, loadPlaceIndex, placeIndex } from './search.js';
import { decode6, kmBetween, fmtDist, fmtTime, roadKind, cutFor2wd } from './routeutil.js';

const VALHALLA = 'https://valhalla1.openstreetmap.de';
const VEHICLES = { '2wd': '2WD car', '4wd': '4WD', foot: 'On foot' };
export const vehicle = () => store.get('vehicle', '2wd');
export const setVehicle = v => store.set('vehicle', v);

async function valhalla(path, body) {
  const r = await fetch(`${VALHALLA}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(j?.error || `routing service ${r.status}`);
  return j;
}
const routeReq = (from, to, costing, opts = {}) => valhalla('route', {
  locations: [{ lat: from[0], lon: from[1] }, { lat: to[0], lon: to[1] }], costing, costing_options: { [costing]: opts },
  directions_options: { units: 'kilometers', language: 'en-GB' }
});

// one leg → { mode, shape, steps:[{text, km, s, kind, at}], km, s }
function legOf(trip, mode) {
  const leg = trip.legs[0], shape = decode6(leg.shape);
  const steps = leg.maneuvers.map(m => ({ type: m.type, text: m.instruction, km: m.length, s: m.time, at: m.begin_shape_index, end: m.end_shape_index,
    names: m.street_names || [], rough: !!m.rough, kind: null }));
  return { mode, shape, enc: leg.shape, steps, km: trip.summary.length, s: trip.summary.time };
}

// Drive leg: label each step with its road surface; for a 2WD, stop where a 4WD-only track begins
async function surfaces(leg) {
  try {
    const tr = await valhalla('trace_attributes', { encoded_polyline: leg.enc, costing: 'auto', shape_match: 'edge_walk',
      filters: { attributes: ['edge.use', 'edge.surface', 'edge.unpaved', 'edge.length', 'edge.begin_shape_index', 'edge.end_shape_index', 'edge.names'], action: 'include' } });
    return (tr.edges || []).map(e => ({ kind: roadKind(e), from: e.begin_shape_index, to: e.end_shape_index, km: e.length || 0, use: e.use, names: e.names || [] }));
  } catch { return null; }
}

function tagSteps(leg, edges) {
  if (!edges) return;
  for (const st of leg.steps) {
    if (st.kind === 'park') continue;
    const own = edges.filter(e => e.from < Math.max(st.end, st.at + 1) && e.to > st.at);
    if (!own.length) continue;
    const km = k => own.filter(e => e.kind === k).reduce((a, e) => a + e.km, 0);
    st.kind = km('4wd') > 0.02 ? '4wd' : km('gravel') > 0.02 ? 'gravel' : st.kind;
  }
}

// ---- the whole trip ------------------------------------------------------------------------------------------
export async function planTrip(from, to, veh) {
  const legs = [], notes = [];
  let walkFrom = from;
  if (veh !== 'foot') {
    const opts = veh === '4wd' ? { use_tracks: 1 } : { use_tracks: 0, exclude_unpaved: true };
    let drive = legOf((await routeReq(from, to, 'auto', opts)).trip, 'drive');
    const edges = await surfaces(drive);
    if (veh === '2wd' && edges) {
      const c = cutFor2wd(drive, edges);
      if (c.cut) { drive = c.leg; notes.push(`The last ${fmtDist(c.cut.trackKm)} by car is a sand or dirt track — a 2WD should park where it starts; the rest is on foot.`); }
      tagSteps(drive, edges.filter(e => e.from < drive.shape.length));
    } else tagSteps(drive, edges);
    const gravel = edges ? edges.filter(e => e.kind === 'gravel' && e.from < drive.shape.length).reduce((a, e) => a + e.km, 0) : 0;
    const track = edges ? edges.filter(e => e.kind === '4wd' && e.from < drive.shape.length).reduce((a, e) => a + e.km, 0) : 0;
    if (gravel > 0.2) notes.push(`${fmtDist(gravel)} unsealed (gravel) road — usually fine for a 2WD when dry; slow down, it can be corrugated or washed out after rain.`);
    if (veh === '4wd' && track > 0.05) notes.push(`${fmtDist(track)} of sand or dirt track — 4WD only. Let tyres down for soft sand, check tides on beach tracks, and obey track closures.`);
    if (!edges) notes.push('Road surfaces could not be checked right now — some tracks near the coast are 4WD only.');
    legs.push(drive);
    walkFrom = drive.shape[drive.shape.length - 1];
  }
  // walk from where the car stops (or from the start) to the spot
  const gap = kmBetween(walkFrom, to);
  let end = walkFrom;
  if (gap > 0.04) {
    try {
      const walk = legOf((await routeReq(walkFrom, to, 'pedestrian', { walkway_factor: 0.9, use_tracks: 1 })).trip, 'walk');
      if (walk.km > 0.01) { legs.push(walk); end = walk.shape[walk.shape.length - 1]; }
    } catch { /* no path: the straight line below covers it */ }
  }
  const last = kmBetween(end, to);
  if (last > 1) notes.push(`No mapped road or path gets closer than ${fmtDist(last)} to this spot — check the map for a way in before you go.`);
  if (last > 0.03) legs.push({ mode: 'beach', shape: [end, to], km: last, s: last / 3.5 * 3600, steps: [{ type: 4, text: last > 1 ? `The spot is ${fmtDist(last)} from the end of the mapped paths — there may be no public way in.` : `Then about ${fmtDist(last)} on foot with no mapped path — over the sand, dunes or rocks to the spot. Use marked beach accesses; dunes are often fenced to protect them.`, km: last, s: last / 3.5 * 3600, at: 0, kind: 'beach' }] });
  return { legs, notes, from, to, veh };
}

// ---- drawing ----------------------------------------------------------------------------------------------
let routeLayer = null;
function draw(trip) {
  const map = getMap(), L = window.L;
  clearRoute();
  routeLayer = L.layerGroup().addTo(map);
  const style = { drive: { color: '#1f6a8e', weight: 6, opacity: 0.95 }, walk: { color: '#2f6a4f', weight: 5, opacity: 0.95, dashArray: '2 9', lineCap: 'round' }, beach: { color: '#b5560a', weight: 4, opacity: 0.95, dashArray: '6 8' } };
  for (const leg of trip.legs) {
    L.polyline(leg.shape, { color: '#fff', weight: (style[leg.mode].weight || 5) + 4, opacity: 0.8, interactive: false }).addTo(routeLayer);
    L.polyline(leg.shape, { ...style[leg.mode], interactive: false }).addTo(routeLayer);
  }
  const dot = (ll, cls, txt) => L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'rt-dot ' + cls, html: txt, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(routeLayer);
  dot(trip.from, 'rt-start', '●');
  const drive = trip.legs.find(l => l.mode === 'drive');
  if (drive && trip.legs.length > 1) dot(drive.shape[drive.shape.length - 1], 'rt-park', 'P');
  dot(trip.to, 'rt-end', '🎣');
  fitAll(trip);
}
// keep the route clear of the sheet (bottom on phones, left panel on computers)
function fitAll(trip) {
  const m = getMap(), sz = m.getSize(), wide = sz.x >= 900;
  m.fitBounds(window.L.latLngBounds(trip.legs.flatMap(l => l.shape)), { paddingTopLeft: [wide ? 450 : 30, 80], paddingBottomRight: [30, wide ? 120 : Math.round(sz.y * 0.6)], maxZoom: 16 });
}
export function clearRoute() { routeLayer?.remove(); routeLayer = null; }

// ---- the sheet ------------------------------------------------------------------------------------------------
const TURN = { 1: 0, 2: 0, 3: 0, 7: 0, 8: 0, 17: 0, 22: 0, 25: 0, 9: 45, 10: 90, 11: 135, 12: 180, 13: 180, 14: -135, 15: -90, 16: -45, 18: 45, 19: -45, 20: 45, 21: -45, 23: 30, 24: -30 };
function icon(st, mode) {
  if (st.kind === 'park') return '<span class="rt-ic park">P</span>';
  if (st.kind === 'beach') return '<span class="rt-ic beach">⋯</span>';
  if ([4, 5, 6].includes(st.type)) return '<span class="rt-ic end">◎</span>';
  if ([26, 27].includes(st.type)) return '<span class="rt-ic">↻</span>';
  const deg = TURN[st.type] ?? 0;
  return `<span class="rt-ic ${mode}"><svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${deg}deg)"><path d="M12 20V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
}
const KIND_TAG = { gravel: '<span class="badge warn">Gravel</span>', '4wd': '<span class="badge danger">4WD track</span>' };
const MODE_H = { drive: v => v === '4wd' ? '🚙 Drive (4WD)' : '🚗 Drive', walk: () => '🚶 Walk', beach: () => '🏖 Last bit, no path' };

export async function openDirections(dest) {
  const to = dest.geometry ? [dest.geometry.coordinates[1], dest.geometry.coordinates[0]] : [dest.lat, dest.lng];
  const name = dest.name || 'the spot';
  let from = null, fromName = 'Your location', trip = null, busy = false;
  const gmaps = (mode) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from[0].toFixed(6)},${from[1].toFixed(6)}` : ''}&destination=${to[0].toFixed(6)},${to[1].toFixed(6)}&travelmode=${mode}`;
  const head = () => `<div class="rt-veh seg" role="radiogroup" aria-label="How are you getting there?">${Object.entries(VEHICLES).map(([k, l]) => `<button role="radio" data-veh="${k}" aria-checked="${vehicle() === k}" aria-pressed="${vehicle() === k}">${l}</button>`).join('')}</div>
    <div class="rt-from"><span class="muted small">From</span> <b>${esc(fromName)}</b> <button class="linkish small" data-act="from">Change</button></div>
    <div class="rt-fromsearch" hidden><div class="search-field"><input type="search" id="rt-q" placeholder="Start from a town, suburb or place" autocomplete="off" aria-label="Start from"></div><ul class="rt-res plain"></ul>
      <button class="linkish small" data-act="here">Use my location</button></div>`;
  const body = openSheet(`${head()}<div class="rt-body"><p class="muted">Finding your location…</p></div>`, { title: `Directions to ${name}`, state: 'half', onClose: clearRoute });
  const out = () => body.querySelector('.rt-body');
  const render = () => {
    if (!trip) return;
    const tot = trip.legs.filter(l => !(l.mode === 'beach' && l.km > 1)).reduce((a, l) => ({ km: a.km + l.km, s: a.s + l.s }), { km: 0, s: 0 });
    const parts = trip.legs.map(l => `<span class="rt-sum-${l.mode}">${MODE_H[l.mode](trip.veh)} <b>${fmtDist(l.km)}</b>${l.mode === 'beach' && l.km > 1 ? '' : ` · ${fmtTime(l.s)}`}</span>`).join('');
    out().innerHTML = `<div class="rt-summary">${parts}<span class="rt-total">About ${fmtTime(tot.s)} in total</span></div>
      ${trip.notes.map(n => `<p class="notice small">${esc(n)}</p>`).join('')}
      ${trip.legs.map((l, li) => `<h3 class="eyebrow rt-h">${MODE_H[l.mode](trip.veh)}</h3><ol class="rt-steps">${l.steps.filter(s => s.text).map(s => `<li><button class="rt-step" data-leg="${li}" data-at="${s.at}">
        ${icon(s, l.mode)}<span class="grow">${esc(s.text)} ${KIND_TAG[s.kind] || ''}</span><span class="rt-d">${s.km ? fmtDist(s.km) : ''}</span></button></li>`).join('')}</ol>`).join('')}
      <div class="row rt-acts"><button class="btn" data-act="fit">Show the whole route</button>
        <a class="btn ghost" href="${gmaps(trip.veh === 'foot' ? 'walking' : 'driving')}" target="_blank" rel="noopener">Voice navigation (Google Maps) ↗</a></div>
      <p class="small muted">Route from OpenStreetMap (Valhalla routing). Tracks, gates and beach access change — obey signs and closures, and don't drive on dunes. Google Maps doesn't know which tracks are 4WD only.</p>`;
  };
  const go = async () => {
    if (busy) return; busy = true;
    out().innerHTML = '<p class="muted">Working out the route…</p>';
    try { trip = await planTrip(from, to, vehicle()); draw(trip); render(); }
    catch (e) { out().innerHTML = `<p class="notice small">Couldn't get a route right now (${esc(e.message)}). Check your connection, or use <a href="${gmaps('driving')}" target="_blank" rel="noopener">Google Maps</a>.</p>`; }
    busy = false;
  };
  const locate = () => new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(p => res([p.coords.latitude, p.coords.longitude]), () => res(null), { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 });
  });
  const rtList = body.querySelector('.rt-res'); rtList.id = 'rt-res';
  comboKeys(body.querySelector('#rt-q'), rtList, { onEscape: () => { body.querySelector('.rt-fromsearch').hidden = true; } });
  const showFromSearch = () => { body.querySelector('.rt-fromsearch').hidden = false; loadPlaceIndex(); setTimeout(() => body.querySelector('#rt-q')?.focus(), 50); };
  const start = async () => {
    from = await locate();
    if (!from) { out().innerHTML = '<p class="small">Your location isn\'t available (permission off, or no GPS). Type where you\'re starting from:</p>'; fromName = 'not set'; body.querySelector('.rt-from b').textContent = fromName; showFromSearch(); return; }
    fromName = 'Your location'; body.querySelector('.rt-from b').textContent = fromName; go();
  };
  body.addEventListener('input', e => {
    if (e.target.id !== 'rt-q') return;
    const q = e.target.value.trim(), ul = body.querySelector('.rt-res');
    if (q.length < 2) { ul.innerHTML = ''; return; }
    const towns = (state.coast?.points || []).map(c => ({ kind: 'place', name: c.near, sub: 'Coast town', lat: c.geometry.coordinates[1], lng: c.geometry.coordinates[0], rank: -1 })).filter(x => x.name);
    const res = searchNames([...towns, ...placeIndex()], q, 6);
    ul.innerHTML = res.map((r, i) => `<li><button class="rt-pick" data-i="${i}"><b>${esc(r.name)}</b> <small class="muted">${esc(r.sub || '')}</small></button></li>`).join('') || '<li class="small muted">No match — try a town or suburb.</li>';
    ul.onclick = ev => { const b = ev.target.closest('[data-i]'); if (!b) return; const r = res[+b.dataset.i]; from = [r.lat, r.lng]; fromName = r.name; body.querySelector('.rt-from b').textContent = fromName; body.querySelector('.rt-fromsearch').hidden = true; go(); };
  });
  body.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.veh) { setVehicle(b.dataset.veh); body.querySelectorAll('[data-veh]').forEach(x => { const on = x === b; x.setAttribute('aria-checked', on); x.setAttribute('aria-pressed', on); }); if (from) go(); return; }
    if (b.dataset.act === 'from') { showFromSearch(); return; }
    if (b.dataset.act === 'here') { body.querySelector('.rt-fromsearch').hidden = true; out().innerHTML = '<p class="muted">Finding your location…</p>'; start(); return; }
    if (b.dataset.act === 'fit' && trip) { fitAll(trip); return; }
    if (b.classList.contains('rt-step') && trip) {
      const leg = trip.legs[+b.dataset.leg], ll = leg.shape[Math.min(+b.dataset.at, leg.shape.length - 1)];
      const m = getMap(), z = Math.max(m.getZoom(), 16), wide = m.getSize().x >= 900;
      const pt = m.project(ll, z).add([wide ? -220 : 0, wide ? 0 : m.getSize().y * 0.28]);   // centre it in the part of the map you can see
      m.flyTo(m.unproject(pt, z), z, { duration: 0.6 });
      body.querySelectorAll('.rt-step.on').forEach(x => x.classList.remove('on')); b.classList.add('on');
    }
  });
  start();
}
