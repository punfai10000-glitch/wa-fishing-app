// Journeys: plan a day of fishing or spearfishing as a list of areas (Chloe, 16 Dec 2026).
//  • Draw each area as a circle on the map (press, drag out to size, let go), give it an arrive and leave time.
//  • Each stop shows a short summary of the WORST conditions inside the circle over that time: wind, swell,
//    waves, tide, water temperature, rules, and the lowest score.
//  • Journeys are saved on this phone (Me tab): open, edit, delete, add.
//  • On the day, "Start" shows a live next-stop view: your GPS dot, the next stop, how far and which way, and its
//    conditions from the newest forecast.
import { state, evalFor } from './app.js';
import * as store from './storage.js';
import { esc } from './ui.js';
import { fmtWind, fmtHeight, fmtTemp, fmtClock } from './units.js';
import { degToCompass } from './scoring/geo.js';
import { band } from './scoring/score.js';
import { openSheet, closeSheet, setState as setSheetState, sheetState } from './sheet.js';
import { getMap, toast } from './map.js';
import { legalStatus } from './zones.js';
import { tideExtrema } from './tideturns.js';
import { openDirections } from './directions.js';

const HOUR = 3600e3, DAY = 24 * HOUR, PERTH = 8 * HOUR;
const COLORS = ['#e4572e', '#2e86de', '#d99a1e', '#8e44ad', '#17a589', '#d81b60', '#5d6d7e', '#ca6f1e'];
const colorOf = i => COLORS[i % COLORS.length];
const KEY = 'journeys';

// ---------- storage ----------
export const listJourneys = () => store.get(KEY, []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || '') || (b.updated || 0) - (a.updated || 0));
const saveAll = list => store.set(KEY, list);
export function saveJourney(j) {
  const list = store.get(KEY, []).filter(x => x.id !== j.id);
  list.push({ ...j, updated: Date.now() }); saveAll(list);
}
export function deleteJourney(id) { saveAll(store.get(KEY, []).filter(x => x.id !== id)); }
export const getJourney = id => store.get(KEY, []).find(x => x.id === id) || null;
const newId = () => 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- Perth dates & times ----------
const perthDay = t => new Date(t + PERTH).toISOString().slice(0, 10);
const atPerth = (day, hhmm) => { const [y, m, d] = day.split('-').map(Number), [hh, mm] = hhmm.split(':').map(Number); return Date.UTC(y, m - 1, d, hh, mm) - PERTH; };
const hhmmOf = t => new Date(t + PERTH).toISOString().slice(11, 16);
const dayLabel = day => { const t = atPerth(day, '12:00'), today = perthDay(Date.now()); const w = day === today ? 'Today' : day === perthDay(Date.now() + DAY) ? 'Tomorrow' : ''; return `${w ? w + ', ' : ''}${new Date(t).toLocaleDateString('en-AU', { timeZone: 'Australia/Perth', weekday: 'long', day: 'numeric', month: 'short' })}`; };
// planned times are exact (fmtClock rounds to 10 min, which is for tide times): 11:15 stays 11:15
const hm = t => { const [h, m] = hhmmOf(t).split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; };
const span = s => `${hm(s.from)}–${hm(s.to)}`;
const kmBetween = (a, b, c, d) => { const R = 6371, r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.hypot(x, y) * R; };
const distTxt = km => km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
const bearing = (a, b, c, d) => { const r = Math.PI / 180, y = Math.sin((d - b) * r) * Math.cos(c * r), x = Math.cos(a * r) * Math.sin(c * r) - Math.sin(a * r) * Math.cos(c * r) * Math.cos((d - b) * r); return (Math.atan2(y, x) / r + 360) % 360; };

// ---------- conditions for one stop: the worst inside the circle over its time ----------
function nearName(lat, lng) {
  let best = null, bd = Infinity;
  for (const l of [...(state.data?.locations || []), ...(state.osmSpots || [])]) { const [x, y] = l.geometry.coordinates, d = kmBetween(lat, lng, y, x); if (d < bd) { bd = d; best = l; } }
  return best && bd < 15 ? (bd < 0.4 ? best.name : `near ${best.name}`) : `Area at ${lat.toFixed(3)}, ${lng.toFixed(3)}`;
}
function pointsFor(stop) {
  const pts = (state.coast?.points || []).filter(p => state.coast.byId[p.id]?.length);
  const inside = pts.filter(p => kmBetween(stop.lat, stop.lng, p.geometry.coordinates[1], p.geometry.coordinates[0]) * 1000 <= stop.r);
  if (inside.length) return { pts: inside, nearKm: 0 };
  let best = null, bd = Infinity;
  for (const p of pts) { const d = kmBetween(stop.lat, stop.lng, p.geometry.coordinates[1], p.geometry.coordinates[0]); if (d < bd) { bd = d; best = p; } }
  return best && bd < 20 ? { pts: [best], nearKm: bd } : { pts: [], nearKm: null };
}

export function summarize(stop, activity) {
  const { pts, nearKm } = pointsFor(stop);
  const from = Math.floor(stop.from / HOUR) * HOUR, to = Math.max(from, Math.floor(stop.to / HOUR) * HOUR);
  const rows = [];   // { p, h (engine hour), t }
  for (const p of pts) {
    const ev = evalFor(p, activity);
    for (const h of ev?.hourly || []) if (h.t >= from && h.t <= to && h.hour) rows.push({ p, h, ev });
  }
  const loc = { id: 'jstop', geometry: { type: 'Point', coordinates: [stop.lng, stop.lat] } };
  const legal = state.data?.zones ? legalStatus(state.data.zones, loc, activity, { t: stop.from }) : null;
  if (!rows.length) return { none: true, nearKm, legal, reason: pts.length ? 'The forecast doesn’t reach this time yet (it covers about 7 days).' : 'No sea forecast close to this area.' };
  const max = f => rows.reduce((m, r) => { const v = f(r.h.hour); return v != null && (!m || v > m.v) ? { v, r } : m; }, null);
  const wind = max(h => h.wind_speed), gust = max(h => h.wind_gust), swell = max(h => h.swell_height), waves = max(h => h.wave_height), cur = max(h => h.current_speed);
  const firstWind = rows.filter(r => r.h.t === from).reduce((m, r) => Math.max(m, r.h.hour.wind_speed ?? 0), 0);
  const sst = rows.map(r => r.h.hour.sst).filter(Number.isFinite);
  const scores = rows.map(r => r.h.score).filter(Number.isFinite);
  const minScore = scores.length ? Math.min(...scores) : null;
  const blocked = rows.find(r => r.h.blocked);
  const night = activity === 'spear' && rows.some(r => r.h.hour.light === 'night');
  const cautions = [...new Set(rows.flatMap(r => (r.h.cautions || []).map(c => c.text || c)).filter(Boolean))].slice(0, 3);
  // tide at the point nearest the circle's centre: level at arrive and leave, any high/low in between
  const tp = pts.slice().sort((a, b) => kmBetween(stop.lat, stop.lng, a.geometry.coordinates[1], a.geometry.coordinates[0]) - kmBetween(stop.lat, stop.lng, b.geometry.coordinates[1], b.geometry.coordinates[0]))[0];
  const series = (evalFor(tp, activity)?.hourly || []).filter(x => x.hour?.sea_level != null).map(x => [x.t, x.hour.sea_level]);
  const lvl = t => { const i = series.findIndex(([tt]) => tt > t); if (i <= 0) return series[i < 0 ? series.length - 1 : 0]?.[1]; const [t0, a] = series[i - 1], [t1, b] = series[i]; return a + (b - a) * (t - t0) / (t1 - t0); };
  const turns = tideExtrema(series).filter(x => x.t >= stop.from - 20 * 60e3 && x.t <= stop.to + 20 * 60e3);
  const l0 = lvl(stop.from), l1 = lvl(stop.to);
  const tide = l0 == null ? null : { l0, l1, turns, dir: Math.abs(l1 - l0) < 0.03 && !turns.length ? 'barely moving' : l1 > l0 ? 'rising' : 'falling' };
  const worse = wind && wind.v - firstWind >= 8 ? `Wind picks up to ${fmtWind(wind.v)} by ${fmtClock(wind.r.h.t)}` : null;
  return { from, to, nearKm, legal, wind, gust, swell, waves, cur, sst: sst.length ? Math.min(...sst) : null, minScore, blocked, night, cautions, tide, worse, n: pts.length };
}

const cm = v => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))} cm`;
function summaryHTML(s, activity) {
  if (!s) return '';
  const legalBad = s.legal?.state === 'blocked';
  const legalLine = legalBad ? `<p class="js-warn">⛔ ${activity === 'spear' ? 'Spearfishing' : 'Fishing'} isn’t allowed in (part of) this area. ${esc(s.legal.text || '')}</p>` : s.legal?.state === 'caution' ? `<p class="js-care">⚠ Rules to check here: ${esc(s.legal.text || '')}</p>` : '';
  if (s.none) return `${legalLine}<p class="muted small">${esc(s.reason)}</p>`;
  const b = s.blocked ? 'blocked' : band(s.minScore);
  const verdict = s.blocked ? `${{ legal: '⛔ Not allowed', safety: '⚠ Not safe', dark: '🌙 Too dark' }[s.blocked.h.blockKind] || '✕ Not OK'} at ${fmtClock(s.blocked.h.t)}` : s.minScore != null ? `Worst hour scores <b>${s.minScore}</b> (${{ good: 'good', fair: 'OK', poor: 'poor' }[b] || '?'})` : '';
  // a high or low inside the stop is the headline; otherwise which way it's going
  const tMain = !s.tide ? '–' : s.tide.turns.length ? s.tide.turns.map(x => `${x.high ? 'High' : 'Low'} ${fmtClock(x.t)}`).join(', ') : s.tide.dir === 'barely moving' ? 'Barely moving' : s.tide.dir === 'rising' ? 'Rising' : 'Falling';
  const tideTxt = s.tide ? `${tMain} · ${cm(s.tide.l0)} → ${cm(s.tide.l1)}` : '–';
  return `${legalLine}<div class="js-verdict js-${b}">${verdict}</div>
    <div class="js-grid">
      <div><span>💨 Wind</span><b>${s.wind ? `up to ${fmtWind(s.wind.v)}` : '–'}</b><small>${s.wind ? `${degToCompass(s.wind.r.h.hour.wind_direction) || ''}${s.gust ? ` · gusts ${fmtWind(s.gust.v)}` : ''}` : ''}</small></div>
      <div><span>🌊 Swell</span><b>${s.swell ? `up to ${fmtHeight(s.swell.v)}` : '–'}</b><small>${s.swell?.r.h.hour.swell_period ? `every ${Math.round(s.swell.r.h.hour.swell_period)} s` : ''}${s.waves ? ` · waves ${fmtHeight(s.waves.v)}` : ''}</small></div>
      <div><span>↕ Tide</span><b>${esc(tideTxt.split(' · ')[0])}</b><small>${esc(tideTxt.split(' · ').slice(1).join(' · '))}</small></div>
      <div><span>🌡 Water</span><b>${s.sst != null ? fmtTemp(s.sst) : '–'}</b><small>${s.cur ? `current up to ${s.cur.v.toFixed(1)} km/h` : ''}</small></div>
    </div>
    ${s.worse ? `<p class="js-care small">↗ ${esc(s.worse)}</p>` : ''}
    ${s.night ? '<p class="js-care small">🌙 Part of this time is in the dark: spearfishing is only rated in daylight.</p>' : ''}
    ${s.cautions.map(c => `<p class="js-care small">⚠ ${esc(c)}</p>`).join('')}
    <p class="muted tiny">${s.nearKm ? `No forecast point inside the circle: using the nearest, ${distTxt(s.nearKm)} away.` : `Worst of ${s.n} forecast point${s.n > 1 ? 's' : ''} inside the circle, ${span(s)}.`}</p>`;
}

// ---------- map layer ----------
let layer = null;
function drawJourney(j, { fit = false, active = -1 } = {}) {
  const map = getMap(); if (!map) return;
  if (!layer) layer = L.layerGroup().addTo(map); else layer.clearLayers();
  const ll = j.stops.map(s => [s.lat, s.lng]);
  if (ll.length > 1) L.polyline(ll, { color: '#111', weight: 3, opacity: 0.55, dashArray: '6 7', interactive: false }).addTo(layer);
  j.stops.forEach((s, i) => {
    L.circle([s.lat, s.lng], { radius: s.r, color: colorOf(i), weight: i === active ? 4 : 2.5, fillColor: colorOf(i), fillOpacity: i === active ? 0.28 : 0.18, interactive: false }).addTo(layer);
    L.marker([s.lat, s.lng], { interactive: false, keyboard: false, zIndexOffset: 3000,
      icon: L.divIcon({ className: 'js-pin-wrap', html: `<div class="js-pin" style="background:${colorOf(i)}">${i + 1}</div><div class="js-pin-t">${esc(hm(s.from))}</div>`, iconSize: [30, 44], iconAnchor: [15, 15] }) }).addTo(layer);
  });
  if (fit && ll.length) map.fitBounds(L.latLngBounds(j.stops.flatMap(s => { const c = L.latLng(s.lat, s.lng).toBounds(s.r * 2); return [c.getSouthWest(), c.getNorthEast()]; })), { padding: [40, 40], maxZoom: 15, paddingBottomRight: [0, Math.round(innerHeight * 0.4)] });
}
function clearLayer() { layer?.remove(); layer = null; }

// ---------- drawing a circle ----------
function drawCircle() {
  return new Promise(resolve => {
    const map = getMap(), wrap = map.getContainer();
    const ov = document.createElement('div'); ov.className = 'js-draw';
    ov.innerHTML = `<div class="js-draw-tip"><b>Press and drag</b> on the map to draw the area<br><small>Pinch or use + − to zoom first if you need to</small><button class="js-draw-x" type="button">Cancel</button></div>`;
    wrap.appendChild(ov);
    let c = null, start = null;
    const pt = e => { const r = wrap.getBoundingClientRect(); return map.containerPointToLatLng([e.clientX - r.left, e.clientY - r.top]); };
    const done = v => { ov.remove(); c?.remove(); resolve(v); };
    ov.querySelector('.js-draw-x').addEventListener('click', e => { e.stopPropagation(); done(null); });
    ov.addEventListener('pointerdown', e => {
      if (e.target.closest('.js-draw-tip')) return;
      e.preventDefault(); ov.setPointerCapture(e.pointerId); start = pt(e);
      c = L.circle(start, { radius: 5, color: '#111', weight: 2, dashArray: '5 5', fillColor: '#ffd60a', fillOpacity: 0.25, interactive: false }).addTo(map);
      ov.classList.add('drawing');
    });
    // any size (Chloe, 16 Dec: "too big, I want to draw whatever size"): the circle follows the finger exactly; a plain
    // tap makes a small circle about 25 px across on screen. It can be resized afterwards (edge handle or slider).
    let moved = false;
    ov.addEventListener('pointermove', e => { if (!start) return; const d = map.distance(start, pt(e)); if (d > 0) moved = true; c.setRadius(Math.max(5, d)); ov.querySelector('.js-draw-tip').innerHTML = `Area ${distTxt(c.getRadius() * 2 / 1000)} across — let go to finish`; });
    const tapR = () => { const p0 = map.latLngToContainerPoint(start); return Math.max(5, Math.round(map.distance(start, map.containerPointToLatLng([p0.x + 12, p0.y])))); };
    const up = () => { if (!start) return; const r = c.getRadius(); done({ lat: start.lat, lng: start.lng, r: !moved || r < 5 ? tapR() : Math.round(r) }); };
    ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', () => done(null));
  });
}

// time pickers (Chloe, 16 Dec: "I can't select the time"): plain hour + minute dropdowns, which work the same on every
// phone, instead of the browser's time box
const hourLabel = h => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
function timePick(id, t) {
  const [hh, mm] = hhmmOf(Math.round(t / (15 * 60e3)) * 15 * 60e3).split(':').map(Number);
  return `<span class="jp-tp"><select id="${id}-h" aria-label="Hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === hh ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}</select>
    <select id="${id}-m" aria-label="Minutes">${[0, 15, 30, 45].map(m => `<option value="${m}" ${m === mm ? 'selected' : ''}>:${String(m).padStart(2, '0')}</option>`).join('')}</select></span>`;
}
const readPick = (root, id) => { const h = root.querySelector(`#${id}-h`)?.value, m = root.querySelector(`#${id}-m`)?.value; return h == null || m == null ? null : `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
function setPick(root, id, t) { const [hh, mm] = hhmmOf(Math.round(t / (15 * 60e3)) * 15 * 60e3).split(':').map(Number); const h = root.querySelector(`#${id}-h`), m = root.querySelector(`#${id}-m`); if (h) h.value = hh; if (m) m.value = mm; }

// size helpers: slider 0–1000 ↔ radius 5 m – 20 km on a log scale; the resize handle sits on the circle's east edge
const R0 = 5, R1 = 20000;
const rToSlider = r => Math.round(1000 * Math.log(Math.max(R0, Math.min(R1, r)) / R0) / Math.log(R1 / R0));
const sliderToR = v => R0 * Math.pow(R1 / R0, v / 1000);
const edgeOf = s => [s.lat, s.lng + s.r / (111320 * Math.cos(s.lat * Math.PI / 180))];
let onSheetGone = null;   // removes a stop's resize handle when its sheet is replaced or closed

// ---------- planner ----------
let swapping = false;
// A journey only ends when you say so (Discard, End, Finish, Delete). If another card covers it — you tapped a spot on
// the map, searched, opened a place — the journey stays on the map with a "Back to your journey" chip (Chloe, 16 Dec:
// "tapping a random spot made the whole journey collapse and disappear").
let active = null;      // { kind: 'plan'|'view'|'live', resume(), drop() }
let ending = false;     // set just before closing on purpose
const endJourney = () => { ending = true; closeSheet(); };
const sheet = (html, opts) => {
  swapping = true;
  const b = openSheet(html, { ...opts, onClose: () => {
    onSheetGone?.(); onSheetGone = null;
    if (swapping) return;
    window.__journeyOpen = false;
    if (ending || !active) { ending = false; stopLive(); clearLayer(); active = null; chip(false); }
    else { suspended = true; chip(true); }
  } });
  swapping = false; suspended = false; window.__journeyOpen = true; chip(false);
  return b;
};
let suspended = false;
function chip(show) {
  let el = document.getElementById('jr-chip');
  if (!show) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'jr-chip'; el.className = 'species-wrap jr-chip';
    el.innerHTML = '<button class="mx-chip" type="button" data-jr-back></button><button class="mx-chip species-clear" type="button" data-jr-x aria-label="End this journey">✕</button>';
    (document.querySelector('#map-wrap .mx-top') || document.getElementById('map-wrap')).appendChild(el);
    el.querySelector('[data-jr-back]').addEventListener('click', () => { const a = active; if (!a) { chip(false); return; } a.resume(); });
    el.querySelector('[data-jr-x]').addEventListener('click', e => {
      const b = e.currentTarget;
      if (active?.kind === 'plan' && active.unsaved() && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Discard?'; b.classList.add('sure'); setTimeout(() => { delete b.dataset.sure; b.textContent = '✕'; b.classList.remove('sure'); }, 4000); return; }
      delete b.dataset.sure; b.textContent = '✕'; b.classList.remove('sure');
      stopLive(); clearLayer(); active = null; chip(false);
    });
  }
  el.querySelector('[data-jr-back]').textContent = active?.kind === 'live' ? '🧭 Back to your journey' : active?.kind === 'plan' ? '🗺 Back to your plan' : '🗺 Back to the journey';
  el.hidden = false;
}

function dayOptions(cur) {
  const out = [], today = perthDay(Date.now());
  for (let i = 0; i < 7; i++) { const d = perthDay(Date.now() + i * DAY); out.push(d); }
  if (cur && !out.includes(cur)) out.unshift(cur);
  return out.map(d => `<option value="${d}" ${d === cur ? 'selected' : ''}>${esc(dayLabel(d))}${d < today ? ' (past)' : ''}</option>`).join('');
}
const retime = (j, day) => { for (const s of j.stops) { s.from = atPerth(day, hhmmOf(s.from)); s.to = atPerth(day, hhmmOf(s.to)); } j.date = day; };

export function openPlanner(existing = null) {
  location.hash !== '#/map' && (location.hash = '#/map');
  const j = existing ? JSON.parse(JSON.stringify(existing)) : { id: newId(), name: '', date: perthDay(Date.now() + (new Date(Date.now() + PERTH).getUTCHours() >= 15 ? DAY : 0)), activity: state.activity === 'spear' ? 'spear' : 'shore', stops: [], created: Date.now() };
  let dirty = !existing;
  active = { kind: 'plan', resume: () => render(), unsaved: () => dirty && j.stops.length > 0 };
  const render = (state0 = sheetState() || 'half') => {
    drawJourney(j);
    const body = sheet(`<div class="jp">
      <label class="jp-f"><span>Name</span><input id="jp-name" type="text" maxlength="40" placeholder="e.g. Saturday Rockingham dive" value="${esc(j.name)}"></label>
      <div class="jp-row">
        <label class="jp-f"><span>Day</span><select id="jp-day">${dayOptions(j.date)}</select></label>
        <div class="jp-f"><span>For</span><div class="seg jp-act">${[['shore', '🎣 Fishing'], ['spear', '🤿 Spear']].map(([v, l]) => `<button type="button" data-act="${v}" aria-pressed="${j.activity === v}">${l}</button>`).join('')}</div></div>
      </div>
      <ol class="jp-stops">${j.stops.map((s, i) => stopHTML(j, s, i, true)).join('') || '<li class="muted small jp-empty">No stops yet. Tap <b>Add an area</b>, then press and drag on the map to draw a circle.</li>'}</ol>
      <button class="btn primary jp-add" type="button">＋ Add an area${j.stops.length ? ` (stop ${j.stops.length + 1})` : ''}</button>
      <div class="jp-foot"><button class="btn jp-cancel" type="button">${existing ? 'Close without saving' : 'Discard'}</button><button class="btn primary jp-save" type="button" ${j.stops.length ? '' : 'disabled'}>Save journey</button></div>
    </div>`, { title: existing ? 'Edit journey' : 'Plan a journey', state: state0 });
    body.querySelector('#jp-name').addEventListener('input', e => { j.name = e.target.value; dirty = true; });
    body.querySelector('#jp-day').addEventListener('change', e => { retime(j, e.target.value); dirty = true; render(); });
    body.querySelectorAll('.jp-act [data-act]').forEach(b => b.addEventListener('click', () => { j.activity = b.dataset.act; dirty = true; render(); }));
    body.querySelector('.jp-add').addEventListener('click', async () => {
      setSheetState('peek'); document.getElementById('sheet').classList.add('js-hide');
      const c = await drawCircle();
      document.getElementById('sheet').classList.remove('js-hide');
      if (!c) { render(); return; }
      const prev = j.stops[j.stops.length - 1];
      const from = prev ? prev.to + 30 * 60e3 : atPerth(j.date, '07:00');
      const s = { id: newId(), ...c, from, to: from + 2 * HOUR, name: nearName(c.lat, c.lng) };
      j.stops.push(s); dirty = true; editTimes(s, true);
    });
    body.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => editTimes(j.stops[+b.dataset.edit])));
    body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { j.stops.splice(+b.dataset.del, 1); dirty = true; render(); }));
    body.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', () => { const i = +b.dataset.up; [j.stops[i - 1], j.stops[i]] = [j.stops[i], j.stops[i - 1]]; dirty = true; render(); }));
    body.querySelectorAll('[data-redraw]').forEach(b => b.addEventListener('click', async () => {
      const s = j.stops[+b.dataset.redraw]; setSheetState('peek'); document.getElementById('sheet').classList.add('js-hide');
      const c = await drawCircle(); document.getElementById('sheet').classList.remove('js-hide');
      if (c) { Object.assign(s, c, { name: nearName(c.lat, c.lng) }); dirty = true; } render();
    }));
    body.querySelector('.jp-cancel').addEventListener('click', () => { if (dirty && j.stops.length && !body.querySelector('.jp-cancel').dataset.sure) { const b = body.querySelector('.jp-cancel'); b.dataset.sure = '1'; b.textContent = 'Tap again to discard changes'; return; } endJourney(); });
    body.querySelector('.jp-save').addEventListener('click', () => {
      if (!j.name.trim()) j.name = `${dayLabel(j.date).replace(/^(Today|Tomorrow), /, '')} · ${j.stops[0].name.replace(/^near /, '')}`;
      saveJourney(j); dirty = false; toast('Journey saved — find it in the Me tab.'); viewJourney(j.id);
    });
  };
  const editTimes = (s, isNew = false) => {
    drawJourney(j, { active: j.stops.indexOf(s) });
    // keep your zoom (Chloe, 16 Dec: zooming in to the new circle made it look huge again): only pan so it's above the
    // card, and zoom OUT only if the circle doesn't fit
    { const m = getMap(), cb = L.latLng(s.lat, s.lng).toBounds(s.r * 2.2), sz = m.getSize();
      const tl = m.latLngToContainerPoint(cb.getNorthWest()), br = m.latLngToContainerPoint(cb.getSouthEast());
      const usableH = sz.y * 0.62;   // the slim stop card leaves the top ~60% of the map clear
      if (br.x - tl.x > sz.x * 0.9 || br.y - tl.y > usableH) m.fitBounds(cb, { maxZoom: m.getZoom(), paddingBottomRight: [0, Math.round(sz.y * 0.48)] });
      else { const p = m.latLngToContainerPoint([s.lat, s.lng]); if (p.y > usableH - 20 || p.y < 60 || p.x < 30 || p.x > sz.x - 30) m.panBy([p.x - sz.x / 2, p.y - usableH * 0.55], { animate: true }); } }
    const i = j.stops.indexOf(s);
    const body = sheet(`<div class="jp">
      <p class="jp-stophead"><span class="js-num" style="background:${colorOf(i)}">${i + 1}</span> <b>${esc(s.name)}</b></p>
      <label class="jp-f jp-size"><span>Area size: <b id="jp-size-v">${distTxt(s.r * 2 / 1000)} across</b> <small class="muted">· drag ⇔ on the edge to resize, ✥ in the middle to move</small></span>
        <input id="jp-size" type="range" min="0" max="1000" step="1" value="${rToSlider(s.r)}" aria-label="Area size"></label>
      <div class="jp-row jp-times"><div class="jp-f"><span>Arrive</span>${timePick('jp-from', s.from)}</div>
        <div class="jp-f"><span>Leave</span>${timePick('jp-to', s.to)}</div></div>
      <div class="jp-sum">${summaryHTML(summarize(s, j.activity), j.activity)}</div>
      <div class="jp-foot">${isNew ? '<button class="btn jp-undo" type="button">Remove this area</button>' : ''}<button class="btn primary jp-ok" type="button">Done</button></div>
    </div>`, { title: `Stop ${i + 1} — ${dayLabel(j.date)}`, state: 'peek' });
    // a slim card while you move and resize the circle, so the map stays free (Chloe, 24 Dec: "the card is blocking the map")
    document.getElementById('sheet').classList.add('jp-edit');
    const upd = () => {
      const f = readPick(body, 'jp-from'), t = readPick(body, 'jp-to'); if (!f || !t) return;
      s.from = atPerth(j.date, f); s.to = atPerth(j.date, t); if (s.to <= s.from) s.to = s.from + HOUR;
      dirty = true; body.querySelector('.jp-sum').innerHTML = summaryHTML(summarize(s, j.activity), j.activity); drawJourney(j, { active: i });
    };
    body.querySelectorAll('.jp-times select').forEach(x => x.addEventListener('change', () => {
      // moving Arrive later pushes Leave along, so the stop keeps its length
      if (x.id.startsWith('jp-from')) { const len = s.to - s.from, f = readPick(body, 'jp-from'); if (f) { const nf = atPerth(j.date, f); setPick(body, 'jp-to', nf + Math.max(HOUR / 4, len)); } }
      upd();
    }));
    // resizing: slider (10 m – 20 km, log scale) and a handle on the circle's east edge, kept in step
    let resumT = null;
    const setR = (r, from) => {
      s.r = Math.round(Math.max(5, Math.min(20000, r))); dirty = true;
      body.querySelector('#jp-size-v').textContent = `${distTxt(s.r * 2 / 1000)} across`;
      if (from !== 'slider') body.querySelector('#jp-size').value = rToSlider(s.r);
      circ()?.setRadius(s.r); if (from !== 'handle') handle?.setLatLng(edgeOf(s));
      clearTimeout(resumT); resumT = setTimeout(() => { body.querySelector('.jp-sum').innerHTML = summaryHTML(summarize(s, j.activity), j.activity); }, 250);
    };
    body.querySelector('#jp-size').addEventListener('input', e => setR(sliderToR(+e.target.value), 'slider'));
    const map = getMap();
    const circ = () => layer && [...layer.getLayers()].find(l => l instanceof L.Circle && l.getLatLng().equals([s.lat, s.lng]));
    const handle = L.marker(edgeOf(s), { draggable: true, zIndexOffset: 5000, keyboard: false, title: 'Drag to resize the area',
      icon: L.divIcon({ className: 'js-handle-wrap', html: '<div class="js-handle" aria-hidden="true">⇔</div>', iconSize: [34, 34], iconAnchor: [17, 17] }) }).addTo(map);
    handle.on('drag', e => setR(map.distance([s.lat, s.lng], e.target.getLatLng()), 'handle'));
    handle.on('dragend', () => handle.setLatLng(edgeOf(s)));
    // move: drag the ✥ in the middle (Chloe, 16 Dec: "I want to move the circle")
    const mover = L.marker([s.lat, s.lng], { draggable: true, zIndexOffset: 5100, keyboard: false, title: 'Drag to move the area',
      icon: L.divIcon({ className: 'js-handle-wrap', html: '<div class="js-handle js-move" aria-hidden="true">✥</div>', iconSize: [38, 38], iconAnchor: [19, 19] }) }).addTo(map);
    const pinOf = () => layer && [...layer.getLayers()].find(l => l instanceof L.Marker && l.getLatLng().equals([s.lat, s.lng]));
    let pin0 = null;
    mover.on('dragstart', () => { pin0 = pinOf(); });
    mover.on('drag', e => {
      const ll = e.target.getLatLng(), c = circ();
      c?.setLatLng(ll); pin0?.setLatLng(ll);
      s.lat = ll.lat; s.lng = ll.lng; handle.setLatLng(edgeOf(s));
    });
    mover.on('dragend', () => {
      s.name = nearName(s.lat, s.lng); dirty = true;
      const nm = body.querySelector('.jp-stophead b'); if (nm) nm.textContent = s.name;
      drawJourney(j, { active: i });   // redraw so the route line follows
      body.querySelector('.jp-sum').innerHTML = summaryHTML(summarize(s, j.activity), j.activity);
    });
    // a small circle on screen has no room for both handles: hide ⇔ until it's at least ~44 px across the radius (the slider still works)
    const roomy = () => { const c = map.latLngToContainerPoint([s.lat, s.lng]), e = map.latLngToContainerPoint(edgeOf(s)); const ok = Math.hypot(e.x - c.x, e.y - c.y) >= 44; const el = handle.getElement(); if (el) el.style.display = ok ? '' : 'none'; };
    roomy(); map.on('zoomend', roomy); mover.on('dragend', roomy); handle.on('dragend', roomy);
    body.querySelector('#jp-size').addEventListener('change', roomy);
    const dropHandle = () => { handle.remove(); mover.remove(); map.off('zoomend', roomy); document.getElementById('sheet').classList.remove('jp-edit'); };
    body.querySelector('.jp-ok').addEventListener('click', dropHandle, { capture: true });
    body.querySelector('.jp-undo')?.addEventListener('click', dropHandle, { capture: true });
    onSheetGone = dropHandle;
    body.querySelector('.jp-undo')?.addEventListener('click', () => { j.stops.splice(i, 1); render(); });
    body.querySelector('.jp-ok').addEventListener('click', () => { upd(); j.stops.sort((a, b) => a.from - b.from); render(); });
  };
  render();
}

function stopHTML(j, s, i, editing) {
  const sum = summarize(s, j.activity);
  return `<li class="jp-stop" style="--c:${colorOf(i)}">
    <div class="jp-stop-h"><span class="js-num" style="background:${colorOf(i)}">${i + 1}</span><span class="grow"><b>${esc(s.name)}</b><small>${esc(span(s))}</small></span>
      ${editing ? `<span class="jp-btns">${i ? `<button class="ctl-sm" data-up="${i}" aria-label="Move earlier">↑</button>` : ''}<button class="ctl-sm" data-edit="${i}" aria-label="Change times">🕒</button><button class="ctl-sm" data-redraw="${i}" aria-label="Redraw the area">⭕</button><button class="ctl-sm" data-del="${i}" aria-label="Remove stop">✕</button></span>` : ''}</div>
    <div class="jp-sum">${summaryHTML(sum, j.activity)}</div></li>`;
}

// ---------- view a saved journey ----------
export function viewJourney(id) {
  const j = getJourney(id); if (!j) { toast('That journey was deleted.'); return; }
  location.hash !== '#/map' && (location.hash = '#/map');
  active = { kind: 'view', resume: () => viewJourney(id), unsaved: () => false };
  setTimeout(() => {
    drawJourney(j, { fit: !suspended });
    const today = j.date === perthDay(Date.now());
    const body = sheet(`<div class="jp">
      <p class="jp-meta">${esc(dayLabel(j.date))} · ${j.activity === 'spear' ? '🤿 Spearfishing' : '🎣 Fishing'} · ${j.stops.length} stop${j.stops.length > 1 ? 's' : ''}</p>
      <button class="btn ${today ? 'primary' : ''} jp-start" type="button">▶ Start journey${today ? '' : ' (it’s planned for ' + esc(dayLabel(j.date).replace(/,.*/, '')) + ')'}</button>
      <ol class="jp-stops">${j.stops.map((s, i) => stopHTML(j, s, i, false)).join('')}</ol>
      <div class="jp-foot"><button class="btn jp-edit" type="button">Edit</button><button class="btn danger-ghost jp-del" type="button">Delete</button></div>
    </div>`, { title: j.name || 'Journey', state: 'half' });
    body.querySelector('.jp-start').addEventListener('click', () => startLive(j.id));
    body.querySelector('.jp-edit').addEventListener('click', () => openPlanner(j));
    body.querySelector('.jp-del').addEventListener('click', e => { const b = e.currentTarget; if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; return; } deleteJourney(j.id); endJourney(); toast('Journey deleted.'); });
  }, 60);
}

// ---------- live: follow the journey stop by stop ----------
// Chloe, 16 Dec: "Start journey traces my live location to spot 1, after I'm done I tap spot 2 and it gives directions
// again". Everything stays in this one card: the road route from where you are to the current stop is drawn on the
// map and re-planned as you move; Google Maps is one tap away for voice turn-by-turn; "Done here" moves to the next.
let watch = null, me = null, meDot = null, liveTimer = null, liveJ = null, cur = 0, route = null, routeFor = null, routeAt = 0, routing = false, routeLayer = null, followMe = true;
function stopLive() {
  if (watch != null) navigator.geolocation?.clearWatch(watch);
  watch = null; meDot?.remove(); meDot = null; routeLayer?.remove(); routeLayer = null;
  clearInterval(liveTimer); liveTimer = null; liveJ = null; route = null; routeFor = null;
}
const gmapsTo = s => `https://www.google.com/maps/dir/?api=1&destination=${s.lat.toFixed(6)},${s.lng.toFixed(6)}&travelmode=driving`;

export function startLive(id) {
  const j = getJourney(id); if (!j) return;
  stopLive(); liveJ = j; followMe = true;
  active = { kind: 'live', resume: () => paintLive(true, { fit: false }), unsaved: () => false };
  const now = Date.now();
  cur = Math.max(0, j.stops.findIndex(s => s.to > now)); if (cur < 0) cur = 0;
  const map = getMap();
  map.once('dragstart', () => { followMe = false; });   // you moved the map: stop auto-panning until "Centre on me"
  if (navigator.geolocation) watch = navigator.geolocation.watchPosition(p => {
    me = [p.coords.latitude, p.coords.longitude, p.coords.accuracy];
    if (!meDot) meDot = L.circleMarker([me[0], me[1]], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false, pane: 'markerPane' }).addTo(map); else meDot.setLatLng([me[0], me[1]]);
    if (followMe && !map.getBounds().pad(-0.15).contains([me[0], me[1]])) map.panTo([me[0], me[1]], { animate: true });
    maybeRoute(); paintLive();
  }, () => paintLive(), { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  liveTimer = setInterval(() => { maybeRoute(); paintLive(); }, 30000);
  paintLive(true);
}

// plan (or re-plan) the road route to the current stop: when the stop changes, every 3 minutes, or when you're
// more than ~150 m off the drawn route
async function maybeRoute(force = false) {
  const j = liveJ; if (!j || !me || routing) return;
  const s = j.stops[cur], key = `${j.id}|${cur}`;
  const inside = kmBetween(me[0], me[1], s.lat, s.lng) * 1000 <= s.r;
  if (inside) { route = null; routeLayer?.remove(); routeLayer = null; return; }
  const off = route && !route.legs.some(l => l.shape.some(([a, b]) => kmBetween(me[0], me[1], a, b) < 0.15));
  if (!force && routeFor === key && Date.now() - routeAt < 180000 && !off) return;
  routing = true;
  try {
    const { planTrip, vehicle } = await import('./directions.js');
    const veh = vehicle();
    route = await planTrip([me[0], me[1]], [s.lat, s.lng], veh === 'foot' ? 'foot' : veh);
    routeFor = key; routeAt = Date.now();
    drawRoute();
  } catch { route = null; routeFor = key; routeAt = Date.now(); drawRoute(); }
  routing = false; paintLive();
}
function drawRoute() {
  const map = getMap(); routeLayer?.remove(); routeLayer = L.layerGroup().addTo(map);
  const s = liveJ?.stops[cur]; if (!s || !me) return;
  if (!route) {   // no road route (offline, or no service): a straight dashed line so you still know which way
    L.polyline([[me[0], me[1]], [s.lat, s.lng]], { color: colorOf(cur), weight: 4, dashArray: '6 8', opacity: 0.9, interactive: false }).addTo(routeLayer); return;
  }
  const st = { drive: { color: '#1f6a8e', weight: 6 }, walk: { color: '#2f6a4f', weight: 5, dashArray: '2 9', lineCap: 'round' }, beach: { color: '#b5560a', weight: 4, dashArray: '6 8' } };
  for (const l of route.legs) {
    L.polyline(l.shape, { color: '#fff', weight: (st[l.mode]?.weight || 5) + 4, opacity: 0.8, interactive: false }).addTo(routeLayer);
    L.polyline(l.shape, { ...(st[l.mode] || {}), opacity: 0.95, interactive: false }).addTo(routeLayer);
  }
}

function paintLive(first = false, { fit = true } = {}) {
  const j = liveJ; if (!j) return;
  if (suspended && !first) { drawJourney(j, { active: cur }); return; }   // another card is open: keep the map up to date, leave the card alone
  const i = cur, s = j.stops[i], now = Date.now(), last = i === j.stops.length - 1;
  drawJourney(j, { active: i });
  const d = me ? kmBetween(me[0], me[1], s.lat, s.lng) : null, br = me ? bearing(me[0], me[1], s.lat, s.lng) : null;
  const inside = d != null && d * 1000 <= s.r;
  const km = route ? route.legs.reduce((a, l) => a + (l.km || 0), 0) : null, secs = route ? route.legs.reduce((a, l) => a + (l.s || 0), 0) : null;
  const eta = secs != null ? now + secs * 1000 : null;
  const mins = x => { const m = Math.round(x / 60e3); return m >= 90 ? `${Math.round(m / 6) / 10} h` : `${m} min`; };
  const timing = inside ? (now <= s.to ? `Planned until ${hm(s.to)}${now > s.to - 15 * 60e3 ? ' — almost time to move on' : ''}` : `Planned until ${hm(s.to)} (past)`)
    : eta ? (eta <= s.from ? `Arrive ~${fmtClock(eta)} · you planned ${hm(s.from)} (${mins(s.from - eta)} spare)` : `Arrive ~${fmtClock(eta)} · ${mins(eta - s.from)} later than your plan (${hm(s.from)})`)
    : `Planned ${span(s)}`;
  // conditions: the hour ahead if you're there or it's nearly time, else the planned window — newest forecast either way
  const win = inside || (now >= s.from - HOUR && now <= s.to) ? { ...s, from: now, to: now + HOUR } : s;
  const html = `<div class="jp jl">
    <div class="jl-head"><span class="js-num big" style="background:${colorOf(i)}">${i + 1}</span>
      <div class="grow"><small>${inside ? 'You’re at stop' : 'Heading to stop'} ${i + 1} of ${j.stops.length}</small><b>${esc(s.name)}</b><small>${esc(timing)}</small></div>
      ${d != null && !inside ? `<div class="jl-dist"><span class="jl-arrow" style="transform:rotate(${br}deg)">↑</span><b>${km != null ? distTxt(km) : distTxt(d)}</b><small>${secs != null ? mins(secs * 1000) : 'straight line'}</small></div>` : ''}</div>
    ${me ? '' : '<p class="js-care small">Waiting for your location… Allow location for this site to see the route.</p>'}
    ${!inside && me ? `<div class="jl-go"><a class="btn primary" href="${gmapsTo(s)}" target="_blank" rel="noopener">🧭 Voice directions in Google Maps</a>
      <button class="btn" data-centre type="button">◎ Centre on me</button></div>
      ${route?.notes?.length ? `<p class="muted small">${esc(route.notes[0])}</p>` : ''}` : ''}
    ${inside ? '<p class="jl-here">✅ You’re inside the area. Conditions for the next hour:</p>' : ''}
    <details class="jl-cond" ${inside ? 'open' : ''}><summary>Conditions at stop ${i + 1}${inside ? ' now' : ` (${esc(span(s))})`}</summary><div class="jp-sum">${summaryHTML(summarize(win, j.activity), j.activity)}</div></details>
    <button class="btn ${inside ? 'primary' : ''} jl-next" type="button">${last ? '🏁 Finish the journey' : `✓ Done here → stop ${i + 2}: ${esc(j.stops[i + 1].name)}`}</button>
    <ol class="jl-list">${j.stops.map((x, k) => `<li class="${k === i ? 'on' : ''}${k < i ? ' done' : ''}"><button type="button" data-goto="${k}"><span class="js-num" style="background:${colorOf(k)}">${k + 1}</span> ${esc(x.name)} <small>${esc(span(x))}</small></button></li>`).join('')}</ol>
    <button class="btn danger-ghost jl-end" type="button">End journey</button></div>`;
  let body;
  if (first || !document.querySelector('#sheet .jl')) body = sheet(html, { title: `Journey: ${j.name || 'today'}`, state: 'half' });
  else { body = document.querySelector('#sheet .sheet-body'); const y = body.scrollTop, op = body.querySelector('.jl-cond')?.open; body.innerHTML = html; body.scrollTop = y; if (op != null) body.querySelector('.jl-cond').open = op || inside; }
  const go = k => { cur = Math.max(0, Math.min(j.stops.length - 1, k)); route = null; routeLayer?.remove(); routeLayer = null; followMe = true; maybeRoute(true); paintLive(); const t = j.stops[cur], m = getMap(); const pts = [[t.lat, t.lng]]; if (me) pts.push([me[0], me[1]]); m.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 15, paddingBottomRight: [0, Math.round(innerHeight * 0.45)] }); };
  body.querySelector('.jl-next').addEventListener('click', () => { if (last) { toast('Journey finished — nice one.'); endJourney(); return; } go(i + 1); });
  body.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => go(+b.dataset.goto)));
  body.querySelector('[data-centre]')?.addEventListener('click', () => { followMe = true; if (me) getMap().setView([me[0], me[1]], Math.max(getMap().getZoom(), 14)); });
  body.querySelector('.jl-end').addEventListener('click', () => endJourney());
  if (first && fit) { const m = getMap(), pts = [[s.lat, s.lng]]; if (me) pts.push([me[0], me[1]]); m.fitBounds(L.latLngBounds(pts).pad(0.4), { maxZoom: 15, paddingBottomRight: [0, Math.round(innerHeight * 0.45)] }); }
}

// ---------- Me tab card ----------
export function journeysCardHTML() {
  const list = listJourneys(), today = perthDay(Date.now());
  const up = list.filter(j => j.date >= today), past = list.filter(j => j.date < today).reverse();
  const row = j => `<li class="jr${j.date < today ? ' past' : ''}"><button class="jr-open" data-jopen="${esc(j.id)}"><b>${esc(j.name || 'Journey')}</b><small>${esc(dayLabel(j.date))} · ${j.activity === 'spear' ? '🤿' : '🎣'} ${j.stops.length} stop${j.stops.length > 1 ? 's' : ''}${j.stops[0] ? ` · from ${esc(hm(j.stops[0].from))}` : ''}</small></button>
    <span class="jr-btns"><button class="ctl-sm" data-jedit="${esc(j.id)}" aria-label="Edit">✎</button><button class="ctl-sm" data-jdel="${esc(j.id)}" aria-label="Delete">🗑</button></span></li>`;
  return `<section class="card jcard"><h2>🗺 Journeys</h2>
    <p class="small muted">Plan a day: draw the areas you'll go to on the map, set a time for each, and see the wind, swell and tide there. Saved only on this phone.</p>
    ${up.length ? `<ul class="plain jr-list">${up.map(row).join('')}</ul>` : ''}
    ${past.length ? `<details class="jr-past"><summary>Past journeys (${past.length})</summary><ul class="plain jr-list">${past.map(row).join('')}</ul></details>` : ''}
    <button class="btn primary" data-jnew type="button">＋ Plan a journey</button></section>`;
}
export function wireJourneysCard(root, rerender) {
  root.querySelector('[data-jnew]')?.addEventListener('click', () => openPlanner());
  root.querySelectorAll('[data-jopen]').forEach(b => b.addEventListener('click', () => viewJourney(b.dataset.jopen)));
  root.querySelectorAll('[data-jedit]').forEach(b => b.addEventListener('click', () => { const j = getJourney(b.dataset.jedit); if (j) openPlanner(j); }));
  root.querySelectorAll('[data-jdel]').forEach(b => b.addEventListener('click', () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Delete?'; b.classList.add('sure'); setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = '🗑'; b.classList.remove('sure'); } }, 4000); return; }
    deleteJourney(b.dataset.jdel); rerender();
  }));
}
