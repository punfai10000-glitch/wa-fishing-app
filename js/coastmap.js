// Coastline conditions layer, animated wind/wave arrows, time slider with play,
// tap-anywhere spot reports, measured buoy markers and the Windy animated view.
import { conditionSummary } from './summary.js';
import { warningHTML, warningsAt } from './bomwarn.js';
import { openSheet, closeSheet, sheetState } from './sheet.js';
import { depthAt, depthSpread, depthText, depthShort, depthRows, dlRow, tideDay } from './depth.js';
import { state, evalFor } from './app.js';
import { tideExtrema } from './tideturns.js';
import { viewOn as layerOn, refreshMap, openSpotSheet, setSheetRefresher } from './map.js';
import { verdict, verdictHTML, hourStrip } from './verdict.js';
import { icon } from './icons.js';
import { verdictBlock, factsRow, cardMeta, cardActions, actBtn, cardSection } from './card.js';
import { tideCheck, tideCheckText } from './ocean.js';
import { plainify } from './plain.js';
import { nearestCoastPoint } from './coast.js';
import { nearest } from './amenities.js';
import { nearestBuoy, nearestStation } from './buoys.js';
import { loadPointConditions } from './data.js';
import { legalStatus, legalHTML, legalStrip, bannedAt, zoneHitsFor, isReefPick, isSquid } from './zones.js';
import * as store from './storage.js';
import { boxes } from './declutter.js';
import { fill as fillStreetView } from './streetview.js';
import { initFlow, setFlowData, flowPausedByDevice, motionState, setPlayMotion } from './flow.js';
import { inlandWaterAt, lakeForecast, lakeHTML } from './lakes.js';
import { loadShore, shoreData, offshorePoint, nearestShore, riverWaterAt, estuaryNotes, placeIncident } from './shore.js';
import { band, BAND_LABEL, visibilityEstimate } from './scoring/score.js';
import { degToCompass, exposureOf } from './scoring/geo.js';
import { whereHTML } from './where.js';
import { tideScrubHTML, setTideBed } from './tidescrub.js';
import { esc, typeTag, chanceIcon, blockPill, currentLine, bestTimeText, coordsLine } from './ui.js';
import { fmtWind, fmtHeight, fmtTemp, fmtDateTime, fmtAge , freshness, waveWords, fmtClock, currentWords } from './units.js';

let map, coastLayer, arrowLayer, buoyLayer, incidentLayer, bestLayer;
let incidents = null;
let shoreIdx = null;     // per shoreline vertex: index of nearest coast sample point (or -1)
let shoreLegal = null;   // per shoreline vertex: inside a zone where the current activity is banned
// Kept per activity (Chloe, 15 Dec: Fishing -> Spear lagged): rebuilding these for the whole WA coast on every
// switch was most of the delay, so each activity's copy is built once and reused.
const idxCache = new Map(), legalCache = new Map();
let offset = 0;
let userMovedTime = false;          // hours from now shown on the coast
let playing = null;
const HOUR = 3600e3;
export const MAX_H = 168;   // the time bar reaches 7 days ahead (Dec 7; was 48 h)
const COLORS = { good: '#009e73', fair: '#e69f00', poor: '#d55e00', blocked: '#6b7280', 'blk-legal': '#a855f7', 'blk-safety': '#6b7280', 'blk-dark': '#334155', unknown: '#8a94a6' };
const DASH = { 'blk-safety': '4 8', 'blk-dark': '2 6', blocked: '4 8' };

// jump the time slider to an exact hour (e.g. tapping the hour strip in a card)
export function setSelectedTime(t) {
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  offset = Math.max(0, Math.min(+(document.getElementById('tb-range')?.max ?? MAX_H), Math.round((t - now) / HOUR)));
  userMovedTime = true;
  const r = document.getElementById('tb-range'); if (r) r.value = offset;
  timeMoved();
}

// Other pages (Pipis) can use the same time bar: they listen for changes and can dock the bar into their own page.
const timeListeners = new Set();
export function onTimeChange(fn) { timeListeners.add(fn); return () => timeListeners.delete(fn); }
export function timeOffset() { return offset; }
export function selectedTimeRaw() { return Math.floor(Date.now() / HOUR) * HOUR + offset * HOUR; }   // no Spear night jump
let mapStale = false;
function timeMoved() {
  if (document.getElementById('map-wrap')?.hidden) { mapStale = true; updateTimeLabel(); }   // map hidden: redraw it later, not on every tick
  else refreshMap();
  for (const fn of timeListeners) { try { fn(selectedTimeRaw(), offset); } catch (e) { console.warn(e); } }
}
// move the time bar into another page (it keeps its slider, play button and the same selected time) and back again
export function dockTimeBar(slot) {
  const wrap = document.querySelector('.timebar-wrap'); if (!wrap || !slot) return;
  slot.appendChild(wrap); wrap.classList.add('tb-docked'); updateTimeLabel();
}
// Spot and coast cards: the time bar sits at the top of the card, under the score, so you can drag through the hours
// while reading the card (Chloe, 23 Dec). Returns the undock function for the card's onClose — it only undocks if the
// bar is still in this card (a newly opened card may already have taken it).
export function dockInCard(slot) {
  if (!slot) return () => {};
  dockTimeBar(slot);
  return () => { const w = document.querySelector('.timebar-wrap.tb-docked'); if (w && slot.contains(w)) undockTimeBar(); };
}
export function undockTimeBar() {
  const wrap = document.querySelector('.timebar-wrap.tb-docked');
  if (wrap) { wrap.classList.remove('tb-docked'); document.getElementById('map-wrap').appendChild(wrap); }
  if (mapStale && !document.getElementById('map-wrap')?.hidden) { mapStale = false; refreshMap(); }
}

export function selectedTime() {
  autoDaylightForSpear();
  return Math.floor(Date.now() / HOUR) * HOUR + offset * HOUR;
}

export function initCoastMap(m) {
  // Reduce Motion note: "Play animation anyway" / "Show a still picture" (remembered on this device)
  document.getElementById('flow-note')?.addEventListener('click', e => {
    const b = e.target.closest('[data-motion]'); if (!b) return;
    setPlayMotion(b.dataset.motion === 'on'); refreshMap();
  });
  map = m;
  const L = window.L;
  map.createPane('coast'); map.getPane('coast').style.zIndex = 420;
  map.createPane('arrows'); map.getPane('arrows').style.zIndex = 430; map.getPane('arrows').style.pointerEvents = 'none';
  coastLayer = L.layerGroup().addTo(map);
  arrowLayer = L.layerGroup().addTo(map);
  buoyLayer = L.layerGroup().addTo(map);
  bestLayer = L.layerGroup().addTo(map);
  incidentLayer = L.layerGroup().addTo(map);
  fetch('data/incidents.json').then(r => r.json()).then(d => { incidents = d; refreshCoastMap(); }).catch(() => {});
  initFlow(map);
  loadShore().then(() => { shoreIdx = null; shoreLegal = null; idxCache.clear(); legalCache.clear(); refreshCoastMap(); });
  buildTimeBar();
  buildWindy();
  // Tapping the map first closes whatever is open (time bar, card, search list) — the next tap opens a new report.
  // (Chloe, 14 Dec: things she opened wouldn't go away.)
  let tapT = null;
  map.on('click', e => {
    const wrap = document.getElementById('map-wrap');
    if (wrap?.classList.contains('time-open')) { wrap.classList.remove('time-open'); document.getElementById('time-btn')?.setAttribute('aria-expanded', 'false'); return; }
    const res = document.getElementById('search-results');
    if (res && !res.hidden) { res.hidden = true; document.getElementById('search')?.blur(); return; }
    // a journey card stays (it pauses behind the tapped spot's card); any other card closes on the first tap as before
    if (sheetState() && !window.__journeyOpen) { closeSheet(); return; }
    // wait a moment: the first tap of a double-tap (zoom in) must not open a card
    clearTimeout(tapT); tapT = setTimeout(() => onMapClick(e.latlng), 280);
  });
  map.on('dblclick zoomstart dragstart', () => clearTimeout(tapT));
  map.on('zoomend', () => refreshCoastMap());
}

function hourAt(ev, t) {
  return ev?.hourly?.find(h => h.t === t) ?? null;
}

// Spearfishing is only rated in daylight. At night in Spear mode, jump the time slider to the next
// daylight hour (unless the user has moved it) instead of showing the whole coast as "too dark".
let autoJumped = false;
function autoDaylightForSpear() {
  const range = document.getElementById('tb-range');
  if (state.activity !== 'spear') {
    if (autoJumped && !userMovedTime) { offset = 0; if (range) range.value = 0; }
    autoJumped = false; return;
  }
  if (userMovedTime || offset !== 0 || !window.SunCalc) return;
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  const sc = d => window.SunCalc.getTimes(d, -31.95, 115.86);
  const today = sc(new Date(now)), tomorrow = sc(new Date(now + 24 * HOUR));
  const isDay = now + HOUR > today.sunrise.getTime() + HOUR && now < today.sunset.getTime() - HOUR;
  if (isDay) return;
  const nextRise = (now < today.sunrise.getTime() ? today.sunrise : tomorrow.sunrise).getTime();
  offset = Math.min(MAX_H, Math.max(1, Math.ceil((nextRise - now) / HOUR) + 1));
  if (range) range.value = offset;
  autoJumped = true;
}

const WIND_GRID_ZOOM = 12;
// Wind at screen-grid points (about every 170 px), blended from the 6 forecast points nearest the view centre.
// Speed is blended as a number and direction as a vector, so two different directions don't cancel the speed out.
// Nothing is drawn further than 40 km from every forecast point.
export function windGrid(pts, t) {
  const c = map.getCenter(), k = Math.cos(c.lat * Math.PI / 180);
  const kmTo = (la, ln, p) => Math.hypot((p.geometry.coordinates[0] - ln) * k, p.geometry.coordinates[1] - la) * 111;
  const near = pts.map(p => ({ p, d: kmTo(c.lat, c.lng, p) })).sort((a, b) => a.d - b.d).slice(0, 6)
    .map(({ p }) => ({ p, h: hourAt(evalFor(p), t)?.hour })).filter(x => x.h?.wind_speed != null && x.h.wind_direction != null);
  if (!near.length) return [];
  const at = (x, y) => {
    const ll = map.containerPointToLatLng([x, y]);
    let sw = 0, ss = 0, su = 0, sv = 0, dmin = Infinity;
    for (const { p, h } of near) {
      const d = kmTo(ll.lat, ll.lng, p); dmin = Math.min(dmin, d);
      const w = 1 / Math.max(1, d) ** 2, a = h.wind_direction * Math.PI / 180;
      sw += w; ss += h.wind_speed * w; su += Math.sin(a) * w; sv += Math.cos(a) * w;
    }
    return dmin > 40 ? null : { lat: ll.lat, lng: ll.lng, speed: ss / sw, from: (Math.atan2(su, sv) * 180 / Math.PI + 360) % 360, km: dmin };
  };
  return gridPoints(map.getSize(), WIND_LABELS).map(([x, y]) => at(x, y)).filter(Boolean);
}

// How many wind labels to aim for when zoomed in (Chloe, 11 Dec: 10 on a phone was too many). The screen is cut
// into about this many equal cells and each gets one label at its centre; the cell nearest the middle of the
// screen comes first, so if space runs out there is still one label where you're looking.
const WIND_LABELS = { phone: 3, tablet: 5, desktop: 6 };
const WAVE_LABELS = { phone: 3, tablet: 4, desktop: 6 };
function gridPoints(size, want) {
  const n = size.x < 600 ? want.phone : size.x < 1000 ? want.tablet : want.desktop;
  const cols = Math.max(1, Math.round(Math.sqrt(n * size.x / size.y))), rows = Math.max(1, Math.round(n / cols));
  const pts = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) pts.push([(c + 0.5) * size.x / cols, (r + 0.5) * size.y / rows]);
  const cx = size.x / 2, cy = size.y / 2;
  return pts.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
}

export function waveGrid(pts, t) {
  const c = map.getCenter(), k = Math.cos(c.lat * Math.PI / 180);
  const kmTo = (la, ln, p) => Math.hypot((p.sea[1] - ln) * k, p.sea[0] - la) * 111;
  const near = pts.filter(p => p.sea).map(p => ({ p, d: kmTo(c.lat, c.lng, p) })).sort((a, b) => a.d - b.d).slice(0, 6)
    .map(({ p }) => ({ p, h: hourAt(evalFor(p), t)?.hour })).filter(x => x.h && (x.h.wave_height ?? x.h.swell_height) != null);
  if (!near.length) return [];
  const s = map.getSize(), out = [];
  const blend = (la, ln, hk, dk, pk) => {
    let sw = 0, sh = 0, su = 0, sv = 0, sp = 0, spw = 0;
    for (const { p, h } of near) {
      const v = h[hk], dir = h[dk]; if (v == null || dir == null) continue;
      const w = 1 / Math.max(1, kmTo(la, ln, p)) ** 2, a = dir * Math.PI / 180;
      sw += w; sh += v * w; su += Math.sin(a) * w; sv += Math.cos(a) * w;
      if (pk && h[pk] != null) { sp += h[pk] * w; spw += w; }
    }
    return sw ? { v: sh / sw, d: (Math.atan2(su, sv) * 180 / Math.PI + 360) % 360, p: spw ? sp / spw : null } : null;
  };
  // same cells as the wind labels, shifted a third of a cell so the two kinds of label don't land on each other;
  // a few extra candidate points per cell, because some fall on land
  const want = s.x < 600 ? WAVE_LABELS.phone : s.x < 1000 ? WAVE_LABELS.tablet : WAVE_LABELS.desktop;
  const cell = Math.sqrt(s.x * s.y / want), cand = [];
  for (const [x, y] of gridPoints(s, WAVE_LABELS)) for (const [dx, dy] of [[0.33, 0.33], [-0.33, 0.33], [0.33, -0.33], [-0.33, -0.33]]) cand.push([x + dx * cell, y + dy * cell]);
  const used = [];
  for (const [x, y] of cand) {
    if (x < 10 || y < 10 || x > s.x - 10 || y > s.y - 10 || out.length >= want) continue;
    if (used.some(([ux, uy]) => Math.hypot(ux - x, uy - y) < cell * 0.6)) continue;
    const ll = map.containerPointToLatLng([x, y]);
    if (Math.min(...near.map(({ p }) => kmTo(ll.lat, ll.lng, p))) > 25) continue;
    const n = nearestShore(ll.lat, ll.lng, 5);
    if ((n && n.onLand) || riverWaterAt(ll.lat, ll.lng, 0)) continue;   // waves only over the sea
    const w = blend(ll.lat, ll.lng, 'wave_height', 'wave_direction') || blend(ll.lat, ll.lng, 'swell_height', 'swell_direction');
    const sw = blend(ll.lat, ll.lng, 'swell_height', 'swell_direction', 'swell_period');
    used.push([x, y]);
    out.push({ lat: ll.lat, lng: ll.lng, wh: w?.v ?? null, wd: w?.d ?? null, sh: sw?.v ?? null, sd: sw?.d ?? null, sp: sw?.p ?? null });
  }
  return out;
}

function idxFor(sh, pts, spots, key) {
  if (idxCache.has(key)) return idxCache.get(key);
  let shoreIdx;
        const grid = new Map(), cell = 0.05, gk = (cx, cy) => cx * 100003 + cy, put = (x, y, v) => { const k = gk(Math.floor(x / cell), Math.floor(y / cell)); (grid.get(k) || grid.set(k, []).get(k)).push(v); };
        pts.forEach((p, i) => put(...p.geometry.coordinates, { i }));
        spots.forEach(l => put(...l.geometry.coordinates, { l }));
        const near = (x, y, r) => { const cx = Math.floor(x / cell), cy = Math.floor(y / cell), out = []; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const g = grid.get(gk(cx + a, cy + b)); if (g) for (const v of g) out.push(v); } return out; };
        shoreIdx = sh.lines.map(L => L.map(([x, y]) => {
          const k = Math.cos(y * Math.PI / 180);
          let bi = -1, bd = 6, bl = null, bld = 2.5;
          for (const v of near(x, y, 2)) {
            const [px, py] = v.i != null ? pts[v.i].geometry.coordinates : v.l.geometry.coordinates;
            const d = Math.hypot((px - x) * k, py - y) * 111;
            if (v.i != null) { if (d < bd) { bd = d; bi = v.i; } } else if (d < bld) { bld = d; bl = v.l; }
          }
          return bi >= 0 ? bi : bl ? bl : -1;
        }));
        shoreIdx.key = key; idxCache.set(key, shoreIdx);
  return shoreIdx;
}
function legalFor(sh, zs, act) {
  const lkey = `${zs?.features?.length || 0}|${act}|${sh.lines.length}`;
  if (!legalCache.has(lkey)) { const v = sh.lines.map(L => L.map(([x, y]) => bannedAt(zs, [x, y], act))); v.key = lkey; legalCache.set(lkey, v); }
  return legalCache.get(lkey);
}
// Build the other activity's coast copy in spare moments after loading, so the first switch is quick too
export function warmCoast(act) {
  const sh = shoreData(), zs = state.data?.zones, pts = state.coast.points;
  if (!sh?.lines.length) return;
  if (zs?.loaded) legalFor(sh, zs, act);
  const spots = [...state.data.locations, ...(state.osmSpots || [])].filter(l => l.activities?.includes(act));
  if (pts?.length) idxFor(sh, pts, spots, `${spots.length}|${act}`);
}

export function refreshCoastMap() {
  if (!map) return;
  autoDaylightForSpear();
  const L = window.L;
  const on = layerOn();
  const t = selectedTime();
  coastLayer.clearLayers();
  arrowLayer.clearLayers();
  buoyLayer.clearLayers();
  bestLayer.clearLayers();
  incidentLayer.clearLayers();
  updateTimeLabel();

  const pts = state.coast.points;
  const hasData = state.coast.fetchedAt != null;
  // label placement: spot pins first, then buoys, best-stretch labels, wave and wind arrows, sea temperature
  const room = boxes(2);
  const cp = (lat, lng) => map.latLngToContainerPoint([lat, lng]);
  for (const [la, ln, d, sub] of state.pinsPlaced || []) { const q = cp(la, ln); room.add(q.x, q.y, d, d); if (sub) room.add(q.x, q.y + d / 2 + 9, 52, 16); }
  // the urchin / turban / squid line uses the same shoreline and the same green-amber-red: show one or the other
  const legalLineOn = isReefPick(state.targetSpecies) || isSquid(state.targetSpecies);
  if (on.coast && pts.length && !legalLineOn) {
    const sh = shoreData();
    // scored only when a coast vertex on screen needs it (faster start: off-screen points wait until you pan there)
    const rowMemo = new Map(), rowAt = i => { if (!rowMemo.has(i)) rowMemo.set(i, hasData ? hourAt(evalFor(pts[i]), t) : null); return rowMemo.get(i); };
    const bandOf = r => r?.blocked ? `blk-${r.blockKind || 'safety'}` : r?.score != null ? band(r.score) : 'unknown';
    const spearMap = state.activity === 'spear' && state.mapView !== 'weather';   // Spear map is kept clean: thinner coast line
    const weight = spearMap ? (map.getZoom() >= 10 ? 4 : 3) : map.getZoom() >= 10 ? 8 : 5;
    if (sh?.lines.length && !sh.precise && map.getZoom() >= 12) {
      // rough bundled coastline is ~1 km out at this zoom: don't draw a misleading line (tap for details)
    } else if (sh?.lines.length) {
      // colour the REAL shoreline: each vertex takes the colour of its nearest conditions point (<= 6 km)
      // rivers and estuaries (Swan, Peel, Walpole…) are far from the ocean points: their banks take the
      // colour of the nearest fishing spot (<= 2.5 km) instead, so the river line shows too
      const spots = [...state.data.locations, ...(state.osmSpots || [])].filter(l => l.activities?.includes(state.activity));
      const key = `${spots.length}|${state.activity}`;
      shoreIdx = idxFor(sh, pts, spots, key);
      // the shoreline inside a sanctuary / no-spearfishing zone is purple even if its nearest conditions point is outside it
      const zs = state.data.zones, lkey = `${zs?.features?.length || 0}|${state.activity}|${sh.lines.length}`;
      if (zs?.loaded && (!shoreLegal || shoreLegal.key !== lkey)) shoreLegal = legalFor(sh, zs, state.activity);
      const legalOK = shoreLegal && shoreLegal.key === lkey;
      // only the coastline on screen (plus half a screen around it) — it's redrawn after every pan, and drawing the whole
      // WA coast on every time-bar step was most of the lag
      const vb = map.getBounds().pad(0.5), W = vb.getWest(), E = vb.getEast(), S = vb.getSouth(), N = vb.getNorth();
      if (!sh._lbb) sh._lbb = sh.lines.map(L => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of L) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } return [a, b, c, d]; });
      sh.lines.forEach((L, li) => {
        const [a1, b1, c1, d1] = sh._lbb[li];
        if (c1 < W || a1 > E || d1 < S || b1 > N) return;
        let run = [], runBand = null;
        const flush = () => {
          if (run.length > 1 && runBand) L_poly(run, runBand);
          run = [];
        };
        const L_poly = (latlngs, b) => window.L.polyline(latlngs, { pane: 'coast', color: COLORS[b], weight, opacity: 0.9, lineCap: 'round', lineJoin: 'round', dashArray: DASH[b] || null, interactive: false }).addTo(coastLayer);
        L.forEach(([x, y], vi) => {
          if (x < W || x > E || y < S || y > N) { if (runBand !== null) { flush(); runBand = null; } return; }
          const idx = shoreIdx[li][vi];
          let b = typeof idx === 'object' ? (hasData ? bandOf(hourAt(evalFor(idx), t)) : null) : idx < 0 ? null : bandOf(rowAt(idx));
          if (b && legalOK && shoreLegal[li][vi]) b = 'blk-legal';
          if (b !== runBand) { const last = run[run.length - 1]; flush(); if (last && b) run.push(last); runBand = b; }
          if (b) run.push([y, x]);
        });
        flush();
      });
    } else {
      let prev = null, prevRow = null;
      pts.forEach((p, i) => {
        const row = rowAt(i);
        if (prev) {
          const [x1, y1] = prev.geometry.coordinates, [x2, y2] = p.geometry.coordinates;
          const km = Math.hypot((x2 - x1) * Math.cos(y1 * Math.PI / 180), y2 - y1) * 111;
          if (km < 20) {
            const blk = row?.blocked ? row : prevRow?.blocked ? prevRow : null;
            const scores = [row?.score, prevRow?.score].filter(v => v != null);
            const b = blk ? `blk-${blk.blockKind || 'safety'}` : scores.length ? band(scores.reduce((a, c) => a + c, 0) / scores.length) : 'unknown';
            L.polyline([[y1, x1], [y2, x2]], { pane: 'coast', color: COLORS[b], weight, opacity: 0.9, lineCap: 'round', dashArray: DASH[b] || null, interactive: false }).addTo(coastLayer);
          }
        }
        prev = p; prevRow = row;
      });
    }
  }

  // Animated wind particles + swell lines (canvas, see flow.js)
  if (hasData && pts.length) {
    const wind = [], swell = [], currents = [];
    const fb = map.getBounds().pad(1);   // only points on or near the screen (the particles are drawn over the view)
    for (const p of pts) {
      const [lng, lat] = p.geometry.coordinates;
      if (!fb.contains([lat, lng])) continue;
      const h = hourAt(evalFor(p), t)?.hour;
      if (!h) continue;
      if (h.wind_speed != null && h.wind_direction != null) wind.push({ lat, lng, speed: h.wind_speed, from: h.wind_direction });
      const sh = h.swell_height ?? h.wave_height, sd = h.swell_direction ?? h.wave_direction;
      if (p.sea && sh != null && sd != null) swell.push({ lat: p.sea[0], lng: p.sea[1], height: sh, from: sd, period: h.swell_period ?? h.wave_period });
      if (p.sea && h.current_speed != null && h.current_direction != null) currents.push({ lat: p.sea[0], lng: p.sea[1], speed: h.current_speed, to: h.current_direction });
    }
    // currents only over water: use the coastline to test each grid cell
    const seaTest = (la, ln) => { const n = nearestShore(la, ln, 30); return !!n && !n.onLand && !riverWaterAt(la, ln, 0); };
    // swell field: open sea too (no shoreline within 30 km = offshore here, since it's only drawn near the forecast points)
    // swell tint: only on the sea side of the coastline (search far enough that open water 30-80 km out still counts,
    // and treat 'no coastline found' as unknown -> not drawn, so inland country is never tinted)
    const swellSea = (la, ln) => { const n = nearestShore(la, ln, 80); return !!n && !n.onLand && !riverWaterAt(la, ln, 0); };
    setFlowData(wind, swell, { wind: on.windFlow, swell: on.swellFlow, current: on.currentFlow, currents, seaTest, swellSea });
  } else setFlowData([], [], {});
  const note = document.getElementById('flow-note');
  if (note) {
    const ms = motionState(), anim = on.windFlow || on.swellFlow || on.currentFlow;
    note.hidden = !(ms.device && anim);
    note.innerHTML = ms.override
      ? '<span>Playing despite Reduce Motion</span><button type="button" data-motion="off">Still picture</button>'
      : '<span>Still picture (Reduce Motion is on)</span><button type="button" data-motion="on">Play anyway</button>';
  }

  const buoyOff = new Map();
  if (on.buoys && state.buoys?.buoys) for (const b of state.buoys.buoys) {   // buoys are measurements: they claim space before arrows and labels
    const q = cp(b.lat, b.lon);
    buoyOff.set(b, room.place(q.x, q.y + 4, 42, 44, [[0, 0], [44, 0], [-44, 0], [0, 48], [0, -48], [44, 44], [-44, 44], [88, 0], [-88, 0], [0, 96]]) || [0, 0]);
  }
  if ((on.wind || on.waves) && hasData && pts.length && map.getZoom() >= 8) {
    const z = map.getZoom();
    const every = z >= 11 ? 1 : z >= 9 ? 2 : z >= 7 ? 4 : 7;
    const bounds = map.getBounds().pad(0.1);
    // Zoomed out: at most one label of each kind (wind, wave, swell) per screen cell of about 150 px on a phone and
    // 200 px on a big screen, so the coast isn't buried in numbers (Chloe, 11 Dec).
    const gap = map.getSize().x < 600 ? 150 : 200, seen = { wind: [], wave: [], swell: [] };
    const spaced = (kind, q) => { if (seen[kind].some(o => Math.hypot(o.x - q.x, o.y - q.y) < gap)) return false; seen[kind].push(q); return true; };
    pts.forEach((p, i) => {
      if (i % every) return;
      const [lng, lat] = p.geometry.coordinates;
      if (!bounds.contains([lat, lng])) return;
      const h = hourAt(evalFor(p), t)?.hour;
      if (!h) return;
      const wh = h.wave_height ?? h.swell_height, wd = h.wave_direction ?? h.swell_direction;
      if (on.waves && z < WIND_GRID_ZOOM && wh != null && wd != null && p.sea) {
        const q = cp(p.sea[0], p.sea[1]);
        if (spaced('wave', q) && room.place(q.x + 16, q.y + 2, 84, 40)) arrowLayer.addLayer(arrowMarker([p.sea[0], p.sea[1]], (wd + 180) % 360, 'wave', Math.min(1.7, 0.7 + wh / 2.5), `${wh.toFixed(1)} m`, waveColor(wh)));
      }
      // swell lines: say exactly what each set of lines is — height, period and where it comes from
      const sh = h.swell_height, sp = h.swell_period, sd = h.swell_direction;
      if (on.swellFlow && sh != null && sd != null && p.sea && z >= 9 && z < WIND_GRID_ZOOM) {
        const q = cp(p.sea[0], p.sea[1]);
        const o = spaced('swell', q) && room.place(q.x - 10, q.y + 21, 96, 20, [[0, 0], [0, 22], [-60, 0], [60, 0], [0, -46]]);
        if (o) arrowLayer.addLayer(swellLabel([p.sea[0], p.sea[1]], sh, sp, sd, o));
      }
      if (on.wind && z < WIND_GRID_ZOOM && h.wind_speed != null && h.wind_direction != null) {
        const q = cp(lat, lng);
        const o = spaced('wind', q) && room.place(q.x + 22, q.y + 2, 96, 40, [[0, 0], [-56, 0], [0, -40], [0, 40], [-56, -40]]);
        if (o) arrowLayer.addLayer(arrowMarker([lat, lng], (h.wind_direction + 180) % 360, 'wind', Math.min(1.6, 0.7 + h.wind_speed / 40), `${Math.round(h.wind_speed)} km/h`, null, o));
      }
    });
  }

  // Same for waves and swell (Chloe, 11 Dec): from WIND_GRID_ZOOM up, wave height and swell labels sit on a screen
  // grid over the water, blended from the nearest offshore read points (~1 km out to sea), so they never vanish.
  if ((on.waves || on.swellFlow) && hasData && pts.length && map.getZoom() >= WIND_GRID_ZOOM) {
    for (const g of waveGrid(pts, t)) {
      const q = cp(g.lat, g.lng);
      if (on.waves && g.wh != null && room.place(q.x + 16, q.y + 2, 84, 40)) arrowLayer.addLayer(arrowMarker([g.lat, g.lng], (g.wd + 180) % 360, 'wave', Math.min(1.7, 0.7 + g.wh / 2.5), `${g.wh.toFixed(1)} m`, waveColor(g.wh)));
      if (on.swellFlow && g.sh != null) {
        const o = room.place(q.x - 10, q.y + 21, 96, 20, [[0, 0], [0, 22], [-60, 0], [60, 0], [0, -46]]);
        if (o) arrowLayer.addLayer(swellLabel([g.lat, g.lng], g.sh, g.sp, g.sd, o));
      }
    }
  }

  // Zoomed in, the forecast points (~8 km apart) fall off the screen and the wind labels vanished (Chloe, 11 Dec).
  // From WIND_GRID_ZOOM up, put wind labels on a screen grid instead, each blended from the nearest forecast points
  // (the same inverse-distance blend the wind animation uses), so there is always wind on screen.
  if (on.wind && hasData && pts.length && map.getZoom() >= WIND_GRID_ZOOM) {
    let shown = 0;
    for (const [i, g] of windGrid(pts, t).entries()) {
      const q = cp(g.lat, g.lng);
      // the first (middle-most) label is always drawn, even if other labels crowd it: one wind label is the minimum
      const o = room.place(q.x + 22, q.y + 2, 96, 40, [[0, 0], [-56, 0], [0, -40], [0, 40], [-56, -40], [56, 0], [0, 80], [0, -80]]) || (i === 0 && !shown ? [0, 0] : null);
      if (o) { shown++; arrowLayer.addLayer(arrowMarker([g.lat, g.lng], (g.from + 180) % 360, 'wind', Math.min(1.6, 0.7 + g.speed / 40), `${Math.round(g.speed)} km/h`, null, o)); }
    }
  }

  // Sea temperature: a coloured dot with °C along the whole coast (blue = cold, red = warm)
  if (on.sst && hasData && pts.length && map.getZoom() >= 7) {
    const z = map.getZoom(), every = z >= 11 ? 1 : z >= 9 ? 2 : z >= 8 ? 3 : 5;
    const bounds = map.getBounds().pad(0.1);
    pts.forEach((p, i) => {
      if (i % every || !p.sea || !bounds.contains(p.sea)) return;
      const h = hourAt(evalFor(p), t)?.hour;
      if (h?.sst == null) return;
      const off = [p.sea[0] + (p.sea[0] - p.geometry.coordinates[1]) * 0.8, p.sea[1] + (p.sea[1] - p.geometry.coordinates[0]) * 0.8];
      const q = cp(off[0], off[1]);
      const o = room.place(q.x, q.y, 36, 20, [[0, 0], [0, 22], [0, -22], [38, 0], [-38, 0]]);
      if (!o) return;
      arrowLayer.addLayer(window.L.marker(off, { pane: 'arrows', interactive: false, keyboard: false,
        icon: window.L.divIcon({ className: 'sst-dot', html: `<span style="background:${sstColor(h.sst)}">${h.sst.toFixed(0)}°</span>`, iconSize: [34, 20], iconAnchor: [17 - o[0], 10 - o[1]] }) }));
    });
  }

  // Best stretches right now — only when zoomed OUT (below 11): a numbered star on the top 3 stretches of coast.
  // Zoomed in, the 3 best SPOTS get the numbers instead (map.js), so there is only ever one "best" answer on screen.
  bestStretchList = [];
  if (on.coast && hasData && pts.length && map.getZoom() < 11) {
    const act = state.activity;
    const vis = map.getBounds();
    const ranked = pts.filter(p => vis.contains([p.geometry.coordinates[1], p.geometry.coordinates[0]])).map(p => ({ p, r: hourAt(evalFor(p), t) }))
      .filter(x => x.r && !x.r.blocked && x.r.score != null && x.r.score >= 70)
      // only where this activity is actually allowed (no spearfishing in estuaries, sanctuaries, Rottnest…)
      .filter(x => !(act === 'spear' && (x.p.estuary || riverWaterAt(x.p.geometry.coordinates[1], x.p.geometry.coordinates[0], 0.3)))
        && (ls => ls.state === 'ok' || (ls.state === 'caution' && !ls.unverified))(legalStatus(state.data.zones, x.p, act, { t })))
      // never advertise a stretch with a warning on it (BOM warning, rules unconfirmed, near a limit)
      .filter(x => !x.r.cautions?.length)
      .filter(x => map.getBounds().contains([x.p.geometry.coordinates[1], x.p.geometry.coordinates[0]]))   // only what you can see
      .sort((a, b) => b.r.score - a.r.score);
    const picked = [];
    const px = x => map.latLngToContainerPoint([x.p.geometry.coordinates[1], x.p.geometry.coordinates[0]]);
    for (const x of ranked) { // spread them out: >= 40 km apart AND far enough apart on screen not to overlap
      const q = px(x);
      if (picked.every(y => Math.hypot(y.p.geometry.coordinates[0] - x.p.geometry.coordinates[0], y.p.geometry.coordinates[1] - x.p.geometry.coordinates[1]) * 100 > 40)) {
        const o = room.place(q.x, q.y - 20, 36, 36, [[0, 0], [0, -30], [30, -6], [-30, -6]]);
        if (o) picked.push({ ...x, q, o });
      }
      if (picked.length === 3) break;
    }
    bestStretchList = picked.map(({ p, r }) => ({ p, r }));
    picked.forEach(({ p, r, o }, i) => {
      // tapping the label opens the SAME stretch and score it shows (it used to fall through to the map
      // and report a different point)
      const lbl = act === 'spear' ? 'Best for spearfishing' : 'Best for fishing';
      L.marker([p.geometry.coordinates[1], p.geometry.coordinates[0]], { keyboard: true, zIndexOffset: 1500 - i, title: `No. ${i + 1} ${lbl.toLowerCase()} at the chosen time (${r.score})`,
        icon: L.divIcon({ className: 'best-pin best-star', html: `<span><i>★</i><b>${i + 1}</b></span>`, iconSize: [34, 34], iconAnchor: [17, 50] }) })
        .on('click', () => openBestSheet(p, r)).addTo(bestLayer);
    });
  }

  if (on.incidents && incidents?.incidents) {
    for (const i of placedIncidents()) {
      const sym = i.outcome === 'fatal' ? '☠' : i.outcome === 'injured' ? '!' : '·';
      L.marker([i.plat, i.plon], { keyboard: true, title: `Shark incident ${i.year}`,
        icon: L.divIcon({ className: 'mk-wrap', html: `<div class="incident ${esc(i.outcome)}" aria-hidden="true">${sym}</div>`, iconSize: [20, 20], iconAnchor: [10, 10] }) })
        .bindPopup(`<strong>Recorded shark incident</strong><br><span class="small">${esc(i.place)} · ${i.month ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][i.month - 1] + ' ' : ''}${i.year}</span><br>
          <span class="small">Outcome: <strong>${esc(i.outcome)}</strong>${i.shark ? ` · ${esc(i.shark)}` : ''}${i.activity ? ` · while ${esc(i.activity)}` : ''}</span><br>
          ${i.moved ? '<span class="small muted">Exact spot not recorded — shown just offshore from the reported place.</span><br>' : ''}
          <span class="small muted">Australian Shark-Incident Database, Taronga Conservation Society Australia (records to ${incidents.records_to}${incidents.published ? `, version of ${esc(incidents.published)}` : ''}). Check SharkSmart WA for current activity.</span>`)
        .addTo(incidentLayer);
    }
  }

  if (on.buoys && state.buoys?.buoys) {
    for (const b of state.buoys.buoys) {
      const fr = freshness(Date.parse(b.time));
      const [ox, oy] = buoyOff.get(b) || [0, 0];
      const icon = L.divIcon({ className: 'mk-wrap', html: `<div class="buoy ${fr.cls}" aria-hidden="true">${b.hs != null ? b.hs.toFixed(1) : '?'}<small>m</small><em>${esc(fmtAge(Date.parse(b.time)).replace(' ago', ''))}</em></div>`, iconSize: [40, 48], iconAnchor: [20 - ox, 20 - oy] });
      L.marker([b.lat, b.lon], { icon, title: `${b.site} buoy`, keyboard: true, zIndexOffset: 900 })
        .bindPopup(buoyHTML(b)).addTo(buoyLayer);
    }
  }
  document.getElementById('coast-status').textContent = !pts.length ? '' :
    hasData ? `Coast updated ${fmtAge(state.coast.fetchedAt)}` : 'Loading coastline conditions…';
}

// Shark incidents are recorded against a place name, so many coordinates land on the town or the beach car
// park. Move land-side ones just offshore of the nearest real shoreline (rivers/estuaries are left alone),
// and fan out repeats at the same place so they don't stack.
let placedCache = null;
let bestStretchList = [];
export const bestStretches = () => bestStretchList;
// Card for a "★ Best stretch" label: same score as the label, plus the actual spots along that stretch
export function openBestSheet(p, r) {
  setSheetRefresher(null);
  const t = selectedTime(), act = state.activity;
  const [plng, plat] = p.geometry.coordinates;
  const km = l => Math.hypot((l.geometry.coordinates[0] - plng) * Math.cos(plat * Math.PI / 180), l.geometry.coordinates[1] - plat) * 111;
  const near = [...state.data.locations, ...(state.osmSpots || [])].filter(l => l.activities?.includes(act) && km(l) <= 6)
    .map(l => ({ l, d: km(l), h: hourAt(evalFor(l), t) })).filter(x => x.h).sort((a, b) => (b.h.blocked ? -1 : b.h.score ?? -1) - (a.h.blocked ? -1 : a.h.score ?? -1)).slice(0, 6);
  const body = openSheet(`
    <p class="small" style="margin-top:0">This is the best-scoring <strong>stretch of coast</strong> (about 8 km${p.near ? ` near ${esc(p.near)}` : ''}) for ${act === 'spear' ? 'spearfishing' : 'shore fishing'} at ${t === Math.floor(Date.now() / HOUR) * HOUR ? 'this hour' : esc(fmtDateTime(t))}. The score rates the conditions along the whole stretch, and only stretches where ${act === 'spear' ? 'spearfishing' : 'fishing'} is allowed are picked — choose an actual spot below and check its rules.</p>
    <div class="row" style="gap:8px;align-items:center;margin:6px 0"><span class="pill ${band(r.score)}">${BAND_LABEL[band(r.score)]} ${r.score ?? ''}</span>${chanceIcon(r.score, act, false)}</div>
    <h3 class="sheet-h3">Spots along this stretch</h3>
    ${near.length ? `<ul class="plain">${near.map(({ l, d, h }) => `<li><button class="linklike" data-loc="${esc(l.id)}">${esc(l.name)}</button> <span class="small muted">${d.toFixed(1)} km</span> ${h.blocked ? blockPill(h.blockKind) : `<span class="pill ${band(h.score)}">${h.score ?? "?"}</span>`}</li>`).join('')}</ul>`
      : '<p class="small muted">No mapped spots on this stretch — tap the coast to check an exact point.</p>'}
    <p class="small muted">Spot scores can differ from the stretch score: each spot's own exposure to wind and swell is taken into account.</p>`,
    { title: `★ Best for ${act === 'spear' ? 'spearfishing' : 'fishing'} · ${r.score}`, state: 'half' });
  body.onclick = e => {
    const b = e.target.closest('[data-loc]'); if (!b) return;
    const l = [...state.data.locations, ...(state.osmSpots || [])].find(x => x.id === b.dataset.loc);
    if (l) { map.flyTo([l.geometry.coordinates[1], l.geometry.coordinates[0]], Math.max(map.getZoom(), 14), { duration: 0.6 }); map.once('moveend', () => openSpotSheet(l)); }
  };
}

function placedIncidents() {
  if (placedCache && placedCache.shore === shoreData()) return placedCache.list;
  const seen = new Map();
  const list = incidents.incidents.map(i => { const p = placeIncident(i, seen); return p ? { ...i, ...p } : null; }).filter(Boolean);
  placedCache = { shore: shoreData(), list };
  return list;
}

function arrowMarker(latlng, toDeg, kind, scale, label, color = null, o = [0, 0]) {
  const c = color ? `color:${color};` : '';
  return window.L.marker(latlng, {
    pane: 'arrows', interactive: false, keyboard: false,
    icon: window.L.divIcon({
      className: 'arrow-wrap',
      html: `<div class="flow ${kind}" style="${c}transform:rotate(${toDeg - 90}deg) scale(${scale.toFixed(2)})"><span class="glyph">➤</span></div><span class="flow-lbl ${kind}" style="${c}">${label}</span>`,
      iconSize: [34, 34], iconAnchor: [17 - o[0], 17 - o[1]]
    })
  });
}

function swellLabel(latlng, m, per, from, o) {
  const txt = `〰 ${m.toFixed(1)} m${per != null ? ` · ${Math.round(per)} s` : ''} ${comp(from)}`;
  return window.L.marker(latlng, {
    pane: 'arrows', interactive: false, keyboard: false,
    icon: window.L.divIcon({ className: 'arrow-wrap', html: `<span class="swell-lbl" style="color:${waveColor(m)}" title="Swell ${m.toFixed(1)} m, ${per != null ? Math.round(per) + ' s apart, ' : ''}from the ${comp(from)}">${txt}</span>`,
      iconSize: [92, 18], iconAnchor: [56 - o[0], -12 - o[1]] })
  });
}

function buoyHTML(b) {
  return `<strong>${esc(b.site)} wave buoy</strong> ${typeTag('measured')}<br>
    <span class="small">Waves out at sea ${b.hs != null ? `<strong>${fmtHeight(b.hs)}</strong> (${waveWords(b.hs)}; the odd one up to twice that)` : 'Unknown'}${b.tp != null ? `, period ${Math.round(b.tp)} s` : ''}${b.dir != null ? ` from ${degToCompass(b.dir)}` : ''}</span><br>
    ${b.swell_h != null ? `<span class="small">Swell ${fmtHeight(b.swell_h)}${b.swell_p != null ? ` @ ${Math.round(b.swell_p)} s` : ''}${b.swell_dir != null ? ` from ${degToCompass(b.swell_dir)}` : ''}</span><br>` : ''}
    ${b.sst != null ? `<span class="small">Water ${fmtTemp(b.sst)}</span><br>` : ''}
    <span class="small fresh-${freshness(Date.parse(b.time)).cls}">● Measured ${fmtAge(Date.parse(b.time))} (${fmtDateTime(Date.parse(b.time))}) — ${freshness(Date.parse(b.time)).label}</span><br>
    <span class="small muted"> A real measurement from a WA Dept of Transport buoy in deep water offshore — waves at the beach are usually smaller. Not quality controlled.</span>`;
}

// ---- Tap anywhere: report for the EXACT point tapped -----------------------
let tapMarker = null;
const COMPASS = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
const comp = d => COMPASS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];

async function onMapClick(latlng, title = 'Exact point') {
  const L = window.L;
  const { lat, lng } = latlng;
  await loadShore();   // need the real shoreline to tell land from water
  const sample = nearestCoastPoint(lat, lng, 30);
  const sh = nearestShore(lat, lng, 25);
  const river = riverWaterAt(lat, lng, 0.05);
  // Dry land (more than ~300 m from the sea and not on a river/estuary): no fishing score — just where the nearest coast is
  if (!river && (!sh || (sh.onLand && sh.km > 0.3))) {
    const lake = await inlandWaterAt(lat, lng);   // inland lake / dam: its own weather + freshwater-rules card
    if (lake) { lakeReport(lat, lng, lake, title); return; }
    landReport(lat, lng, title === 'Exact point' ? 'Dropped pin' : title.replace(/^📍\s*/, ''), sh); return;
  }
  if (!sample && !sh) return;
  const precise = !!shoreData()?.precise;
  const p = sample?.p ?? null;
  const facing = sh && precise ? Math.round(sh.seaBearing) : p?.facing ?? Math.round(sh.seaBearing);
  const sea = sh ? offshorePoint(lat, lng, 1.0) : null;
  const where = river ? `In ${river.name ? `the ${river.name}` : 'a river / estuary'}` : !sh || !shoreData()?.precise ? '' : sh.onLand
    ? `On land, about ${fmtDist(sh.km)} from the water`
    : `In the water, about ${fmtDist(sh.km)} from shore`;
  const loc = {
    id: `tap_${lat.toFixed(5)}_${lng.toFixed(5)}`,
    name: river?.name ? `Point on the ${river.name}` : `Point near ${p?.near ?? 'the coast'}`,
    estuary: !!river, water_name: river?.name || null,
    near: p?.near, region: p?.region, bioregion: p?.bioregion,
    type: 'beach', activities: ['shore', 'spear'], confidence: 'potential', status: 'auto',
    virtual: true, tap: true, condFrom: p?.id,
    geometry: { type: 'Point', coordinates: [lng, lat] },
    sea: river ? p?.sea : sea ? [sea.lat, sea.lng] : p?.sea,
    facing,
    exposure: { onshore_dirs: [-45, -22.5, 0, 22.5, 45].map(o => comp(facing + o)), sheltered_dirs: [-45, -22.5, 0, 22.5, 45].map(o => comp(facing + 180 + o)) },
    terrain: [], access: null, species_evidence: [], restrictions: [], sources: ['tap'],
    safety_notes: river ? estuaryNotes(lat, lng, river.name) : []
  };
  state.tapLoc = loc; state.tapCond = null;

  if (tapMarker) tapMarker.remove();
  tapMarker = L.marker([lat, lng], { interactive: false, keyboard: false, zIndexOffset: 2000,
    icon: L.divIcon({ className: 'tap-pin', html: '<div class="tap-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map);
  const myPin = tapMarker;   // closing this card removes only its own pin (not the next tap's)

  // report goes into the bottom sheet (no pop-up, so the map never jumps)
  let open = true;
  let exact = false;
  // sticky top: score + time bar (stays put while the rest of the card redraws with the time)
  const body = openSheet(`<div class="card-sticky"><div data-score></div><div class="card-tb-slot"></div></div><div data-tap>${plainify(tapHTML(loc, where, sh, false))}</div>`, { title, state: title === 'Exact point' ? 'peek' : 'half',
    onClose: () => { undock(); open = false; setSheetRefresher(null); if (tapMarker && tapMarker === myPin) { tapMarker.remove(); tapMarker = null; } } });
  const undock = dockInCard(body.querySelector('.card-tb-slot'));
  const tapBox = body.querySelector('[data-tap]');
  const draw = html => { tapBox.innerHTML = html; const v = tapBox.querySelector('.cd-verdict'), sc = body.querySelector('[data-score]'); if (sc) sc.replaceChildren(...(v ? [v] : [])); };
  draw(tapBox.innerHTML);
  fillNearby(body, [lng, lat]);
  wireSpotLinks(body);
  const depthP = Promise.all([depthAt(lat, lng), depthSpread(lat, lng).catch(() => null), depthSpread(lat, lng, 16).catch(() => null)]);
  const fillDepth = () => depthP.then(([d, spread, near]) => {
    const evS = evalFor(loc, 'shore'), t = selectedTime();
    const tc = measuredTide(lat, lng), sl0 = hourAt(evS, t)?.hour?.sea_level;
    const sl = sl0 != null && tc && tc.ageH < 6 && Math.abs(tc.offset) >= 0.05 ? sl0 + tc.offset : sl0;
    const day = tideDay(evS, t);
    const short = depthShort(d, sl, spread, day, t === Math.floor(Date.now() / 3600e3) * 3600e3 ? 'now' : fmtDateTime(t), near);
    const g = body.querySelector('.glance-depth'); if (g) g.innerHTML = short.line;
    // depth label on the tapped pin itself
    const pin = tapMarker?.getElement?.(); if (pin && short.label) {
      let lab = pin.querySelector('.tap-depth'); if (!lab) { lab = document.createElement('div'); lab.className = 'tap-depth'; pin.appendChild(lab); }
      lab.textContent = short.label;
    }
    if (d && !d.coarse && Number.isFinite(d.value)) {
      // on a rock platform the slider reads the water over the platform top, not the averaged square
      if (near && near.shallow > -0.35 && near.deep < -1) setTideBed(body, near.shallow, 'Water over the platform top'); else setTideBed(body, d.value);
    }
    const el = body.querySelector('#pop-depth'); if (!el) return;
    el.innerHTML = depthRows(d, sl, tc, 'Depth', spread, day);
  });
  fillDepth();
  // follow the time slider / play button
  setSheetRefresher(() => { if (!open) return; const y = body.scrollTop, op = [...body.querySelectorAll('details')].map(d => d.open); draw(plainify(tapHTML(loc, where, sh, exact))); body.querySelectorAll('details').forEach((d, i) => { if (op[i]) d.open = true; }); fillNearby(body, [lng, lat]); fillDepth(); body.scrollTop = y; });

  // exact forecast for this point (one small request), then redraw the card
  const cond = await loadPointConditions(loc);
  if (state.tapLoc !== loc || !open) return;
  if (cond) { state.tapCond = cond; delete loc.condFrom; }
  exact = !!cond;
  draw(plainify(tapHTML(loc, where, sh, !!cond)));
  fillNearby(body, [lng, lat]);
  fillDepth();
}

// ---- Search result: a named place (campground, town, beach…) ------------------------------
let placeMarker = null;
function spotsNear(lat, lng, maxKm = 30, n = 6) {
  const t = selectedTime(), act = state.activity, k = Math.cos(lat * Math.PI / 180);
  return [...state.data.locations, ...(state.osmSpots || [])].filter(l => l.activities?.includes(act))
    .map(l => ({ l, d: Math.hypot((l.geometry.coordinates[0] - lng) * k, l.geometry.coordinates[1] - lat) * 111 }))
    .filter(x => x.d <= maxKm).sort((a, b) => a.d - b.d).slice(0, n)
    .map(x => ({ ...x, h: hourAt(evalFor(x.l), t) }));
}
function spotsListHTML(list) {
  if (!list.length) return '<p class="small muted">No mapped fishing spots within 30 km.</p>';
  return `<ul class="plain">${list.map(({ l, d, h }) => `<li><button class="linklike" data-loc="${esc(l.id)}">${esc(l.name)}</button> <span class="small muted">${d < 1 ? Math.round(d * 1000) + ' m' : d.toFixed(1) + ' km'}</span> ${!h ? '' : h.blocked ? blockPill(h.blockKind) : `<span class="pill ${band(h.score)}">${BAND_LABEL[band(h.score)]} ${h.score ?? ""}</span>`}</li>`).join('')}</ul>`;
}
// (uses body.onclick, not addEventListener: the sheet body element is reused, so handlers must not pile up)
function wireSpotLinks(body, extra = null) {
  body.onclick = e => {
    const sv = e.target.closest('[data-save-ll]');
    if (sv) { const [la, ln] = sv.dataset.saveLl.split(',').map(Number); const on = store.toggleSavedPlace(la, ln, sv.dataset.saveName); sv.querySelector('span').textContent = on ? 'Saved' : 'Save'; sv.setAttribute('aria-pressed', String(on)); import('./saved.js').then(m => m.drawSavedPins()); return; }
    extra?.(e);
    const c = e.target.closest('[data-t]'); if (c) { setSelectedTime(+c.dataset.t); return; }
    const b = e.target.closest('[data-loc]'); if (!b) return;
    const l = [...state.data.locations, ...(state.osmSpots || [])].find(x => x.id === b.dataset.loc);
    if (l) { map.flyTo([l.geometry.coordinates[1], l.geometry.coordinates[0]], Math.max(map.getZoom(), 15), { duration: 0.6 }); map.once('moveend', () => openSpotSheet(l)); }
  };
}
export function placeReport(lat, lng, name) {
  setSheetRefresher(null);
  const L = window.L;
  placeMarker?.remove();
  placeMarker = L.marker([lat, lng], { keyboard: false, zIndexOffset: 2100, title: name,
    icon: L.divIcon({ className: 'place-pin', html: `<div class="place-dot">📍</div><span class="place-lbl">${esc(name)}</span>`, iconSize: [30, 30], iconAnchor: [15, 28] }) }).addTo(map);
  // on the shore or in the water: the normal exact-point report, titled with the place name (it sends dry land back here)
  onMapClick({ lat, lng }, `📍 ${name}`).then(() => {});
}

async function lakeReport(lat, lng, lake, title) {
  const L = window.L;
  if (tapMarker) tapMarker.remove();
  tapMarker = L.marker([lat, lng], { interactive: false, keyboard: false, zIndexOffset: 2000,
    icon: L.divIcon({ className: 'tap-pin', html: '<div class="tap-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map);
  const myPin = tapMarker;   // closing this card removes only its own pin (not the next tap's)
  const name = (lake.name || (/reservoir|dam/i.test(lake.kind) ? 'Dam / reservoir' : 'Lake')) + (lake.alt ? ` (${lake.alt})` : '');
  const loc = { id: `lake_${lat.toFixed(5)}_${lng.toFixed(5)}`, name, inland: true, geometry: { type: 'Point', coordinates: [lng, lat] }, type: 'lake', activities: ['shore'] };
  const legal = legalStatus(state.data.zones, loc, 'shore', { t: selectedTime() });
  const moon = window.SunCalc ? moonName(window.SunCalc.getMoonIllumination(new Date(selectedTime())).phase) : '';
  let hours = null, open = true;
  const html = () => whereHTML(lat, lng) + plainify(lakeHTML({ lake, lat, lng, hours, t: selectedTime(), legal, moon }))
    + '<div class="small" id="pop-nearby" style="margin-top:6px">Nearby: loading…</div>';
  const body = openSheet(html() + (hours ? '' : '<p class="small muted">Loading the forecast for this point…</p>'),
    { title: title === 'Exact point' ? `💧 ${name}` : title, state: 'half', onClose: () => { open = false; setSheetRefresher(null); if (tapMarker && tapMarker === myPin) { tapMarker.remove(); tapMarker = null; } } });
  const redraw = () => { if (!open) return; const y = body.scrollTop, op = [...body.querySelectorAll('details')].map(d => d.open); body.innerHTML = html(); body.querySelectorAll('details').forEach((d, i) => { if (op[i]) d.open = true; }); fillNearby(body, [lng, lat]); body.scrollTop = y; };
  fillNearby(body, [lng, lat]);
  wireSpotLinks(body);
  setSheetRefresher(redraw);
  hours = await lakeForecast(lat, lng);
  redraw();
}

function landReport(lat, lng, name, sh0) {
  setSheetRefresher(null);
  const L = window.L;
  placeMarker?.remove();
  placeMarker = L.marker([lat, lng], { keyboard: false, zIndexOffset: 2100, title: name,
    icon: L.divIcon({ className: 'place-pin', html: `<div class="place-dot">📍</div><span class="place-lbl">${esc(name)}</span>`, iconSize: [30, 30], iconAnchor: [15, 28] }) }).addTo(map);
  const sh = sh0 || nearestShore(lat, lng, 300);
  const coast = nearestCoastPoint(lat, lng, 300);
  const list = spotsNear(lat, lng);
  const body = openSheet(`
    ${whereHTML(lat, lng)}
    <div class="cd-verdict cv-na"><span class="cd-mark">${icon('pin')}</span><div class="cd-vt"><span class="cd-word">On dry land</span>
      <span class="cd-why">${sh ? `The sea is about ${fmtDist(sh.km)} away${coast?.p?.near ? `, near ${esc(coast.p.near)}` : ''}. Scores are only given on the shore and in the water.` : 'A long way from the coast.'}</span></div></div>
    ${cardActions([actBtn('route', 'Directions', `data-route-ll="${lat.toFixed(6)},${lng.toFixed(6)}" data-route-name="${esc(name)}"`, true), sh ? actBtn('waves', 'Nearest beach', 'data-act="coast"') : ''])}
    <div id="pop-sv"></div>
    ${cardSection('fish', 'Fishing spots near here', spotsListHTML(list), { open: true })}
    ${cardSection('pin', 'Shops, servos &amp; toilets nearby', `<div class="small" id="pop-nearby">Loading…</div>`)}`,
    { title: `📍 ${name}`, state: 'half', onClose: () => { placeMarker?.remove(); placeMarker = null; } });
  if (tapMarker) { tapMarker.remove(); tapMarker = null; }
  wireSpotLinks(body, e => {
    if (e.target.closest('[data-act="coast"]') && sh) {
      const o = offshorePoint(sh.lat, sh.lng, 0.05) || sh;
      map.flyTo([o.lat, o.lng], 15, { duration: 0.6 }); map.once('moveend', () => onMapClick({ lat: o.lat, lng: o.lng }, `Beach nearest ${name}`));
    }
  });
  fillNearby(body, [lng, lat]);
  fillStreetView(body, lat, lng);
}

// Sandbar depth estimate (Penguin Island): the depth one field check measured, moved up or down with the tide
const BODY = [[0.65, 'thigh deep'], [0.9, 'hip deep'], [1.1, 'waist deep'], [1.35, 'chest deep'], [Infinity, 'over chest deep — you would be swimming']];
const bodyWord = m => BODY.find(([max]) => m < max)[1];
function barDepthHTML(loc, h) {
  const z = zoneHitsFor(state.data.zones, loc).find(x => x.depth_model);
  if (!z || h?.sea_level == null) return '';
  const m = z.depth_model, d = h.sea_level - m.ref_sea_level, lo = Math.max(0, m.min + d), hi = m.max + d;
  const words = bodyWord(lo) === bodyWord(hi) ? bodyWord(hi) : `${bodyWord(lo).replace(' deep', '')} to ${bodyWord(hi)}`;
  return `<div class="notice warn small bar-depth"><b>Sandbar depth at this time (estimate): about ${words}</b> (${lo.toFixed(1)}–${hi.toFixed(1)} m) for a ${m.person_cm} cm adult.
    <br><span class="muted">${esc(m.observed)} Moved with the forecast tide; the bar shifts and rips can form. People have drowned here — DBCA says take the ferry.</span></div>`;
}

function fmtDist(km) { return km < 1 ? `${Math.max(10, Math.round(km * 1000 / 10) * 10)} m` : `${km.toFixed(1)} km`; }

function tapHTML(loc, where, sh, exact) {
  const t = selectedTime();
  const [lng, lat] = loc.geometry.coordinates;
  const shore = evalFor(loc, 'shore'), spear = evalFor(loc, 'spear');
  const rs = hourAt(shore, t), rp = hourAt(spear, t);
  const h = rs?.hour ?? rp?.hour;
  const vis = rp?.hour ? visibilityEstimate(rp.hour, loc) : null;
  const moon = window.SunCalc.getMoonIllumination(new Date(t));
  const buoy = nearestBuoy(state.buoys, lat, lng);
  const legal = legalStatus(state.data.zones, loc, state.activity, { t });
  const pillFor = r => !r ? '<span class="pill unknown">Unknown</span>' : r.blocked ? blockPill(r.blockKind) : `<span class="pill ${band(r.score)}">${BAND_LABEL[band(r.score)]} ${r.score ?? ''}</span>`;
  const gmaps = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
  const ev = state.activity === 'spear' ? spear : shore;
  const hr = state.activity === 'spear' ? rp : rs;
  // the verdict already says it when a BOM warning drives it: don't show the same warning twice
  const bomInVerdict = [...(hr?.cautions || []), ...(hr?.blocks || [])].some(b => /^BOM/.test(b.reason));
  const v = verdict(ev, hr, legal, state.activity, t, warningsAt(state.bomWarn, lat, lng, t));
  const sec = [...[rs, rp].flatMap(r => r?.blocks ?? []).filter(b => b.kind !== 'legal').map(b => `<p class="dl-warn">⚠ ${esc(b.reason)}</p>`),
    ...(loc.safety_notes || []).filter(n => !/^Spearfishing is banned/.test(n)).map(n => `<p class="dl-warn">⚠ ${esc(n)}</p>`)].filter((x, i, arr) => arr.indexOf(x) === i).join('');
  const numbers = h ? `<h4 class="dl-h">The numbers</h4><dl class="dl">
        ${dlRow('Wind', `${esc(degToCompass(h.wind_direction) ?? '')} ${fmtWind(h.wind_speed)}${h.wind_gust != null ? `, gusts ${fmtWind(h.wind_gust)}` : ''}`)}
        ${dlRow('Waves', loc.estuary ? 'Sheltered — no ocean swell' : `${fmtHeight(h.wave_height)}${h.wave_period != null ? ` every ${Math.round(h.wave_period)} s` : ''}`, loc.estuary ? '' : 'Forecast about 1 km out to sea in front of this point.')}
        ${h.sst != null ? dlRow('Sea temperature', fmtTemp(h.sst)) : ''}
        ${!loc.estuary && h.current_speed != null ? (w => dlRow('Current', `<span class="cur-${w.key}">${w.label}</span>, ${h.current_speed.toFixed(1)} km/h${h.current_direction != null ? ` towards ${degToCompass(h.current_direction)}` : ''}`, `${esc(w.note.charAt(0).toUpperCase() + w.note.slice(1))}.<br>Forecast on an 8 km grid — the drift further out to sea, not rips at the beach.`))(currentWords(h.current_speed)) : ''}
        ${dlRow('Underwater visibility', vis ? esc(vis.label) : 'Unknown', vis?.sat ? 'From satellite.' : 'Estimate from swell, wind and rain — not measured.')}
        ${dlRow('Moon', `${moonName(moon.phase)}, ${Math.round(moon.fraction * 100)}% lit`)}
        ${buoy && !loc.estuary ? dlRow('Measured waves', `${fmtHeight(buoy.b.hs)}${buoy.b.tp != null ? ` every ${Math.round(buoy.b.tp)} s` : ''}`, `${esc(buoy.b.site)} wave buoy, ${buoy.d.toFixed(0)} km away — reading ${fmtAge(Date.parse(buoy.b.time))}.`) : ''}
        ${loc.estuary ? '' : dlRow('Water faces', esc(degToCompass(loc.facing) || '—'), 'The direction you look out to sea from here.')}
      </dl>
      <p class="dl-foot">${exact ? (loc.estuary ? 'Wind forecast for this exact point; tide from the nearest ocean point.' : 'Forecast for this exact point.') : 'Loading the forecast for this exact point — showing the nearest coast area for now.'}</p>` : '<p class="dl-foot">Forecast loading…</p>';
  return `
    ${bomInVerdict ? '' : warningHTML(state.bomWarn, lat, lng, t)}
    ${verdictBlock(v, hr && !hr.blocked ? hr.score : null)}
    ${cardActions([
      actBtn('route', 'Directions', `data-route-ll="${lat.toFixed(6)},${lng.toFixed(6)}" data-route-name="${esc(loc.name || where || 'this spot')}"`, true),
      actBtn('bookmark', store.isSavedPlace(lat, lng) ? 'Saved' : 'Save', `data-save-ll="${lat},${lng}" data-save-name="${esc(loc.name || where || 'Saved place')}" aria-pressed="${store.isSavedPlace(lat, lng)}"`),
      `<a class="cd-btn" href="#/diary" data-log-here="1">${icon('notebook')}<span>Log</span></a>`,
      `<a class="cd-btn" href="#/live/${encodeURIComponent(loc.id)}">${icon('list')}<span>Live</span></a>`,
      bomInVerdict ? `<a class="cd-btn" href="${esc(state.bomWarn?.link || 'https://www.bom.gov.au/wa/warnings/')}" target="_blank" rel="noopener">${icon('alert')}<span>BOM</span></a>` : ''])}
    <div class="rules-top">${legalStrip(legal)}</div>
    ${cardSection('scale', 'Rules — full detail', legalHTML(legal))}
    ${cardMeta([where || 'This point'], t, ev?.best)}
    ${whereHTML(lat, lng)}
    ${barDepthHTML(loc, h)}
    ${factsRow(h, loc, tideTurns(ev, t), t)}
    ${sec}
    ${cardSection('check', 'Conditions — why it\'s a good or bad time', conditionSummary(loc, rs?.hour ? rs : rp), { open: true })}
    ${cardSection('clock', 'When to go', `${hourStrip(ev, t)}<p class="small">${bestTimeText(ev, t) || ''}</p>`)}
    ${cardSection('waves', 'All conditions', glanceHTML(loc, h, vis, legal, ev, t, rs, rp, pillFor) + numbers)}
    ${loc.estuary ? '' : cardSection('tide', 'Tide — slide to any time', tideScrubHTML(ev, loc.id, t) || '<p class="small muted">No tide forecast for this point.</p>', { open: true })}
    ${cardSection('depth', 'Depth &amp; tide', '<div id="pop-depth"><p class="dl-foot">Checking the depth…</p></div>')}
    ${cardSection('pin', 'Nearby spots &amp; services', `<div class="small" id="pop-nearby">Loading…</div>
      <h4 class="dl-h">Nearest fishing spots</h4>${spotsListHTML(spotsNear(lat, lng, 15, 4))}
      <p class="small muted" style="margin:6px 0 0">Not a checked fishing spot — check access, cliffs and private land before you go.</p>`)}`;
}

// High and low tides in the next 24 h from the hourly model tide (already shifted to the official tables' timing),
// with a parabola through the 3 hours around each turn for a time between the hours.
export function tideTurns(ev, t) {
  // the whole forecast, so a stand isn't cut in half at the window edge; then the turns in the next 26 h
  const s = (ev?.hourly || []).filter(x => x.hour?.sea_level != null).map(x => [x.t, x.hour.sea_level]);
  return tideExtrema(s).filter(x => x.t >= t && x.t <= t + 26 * 3600e3);
}
const dayWordShort = (x, t) => new Date(x + 8 * 3600e3).getUTCDate() === new Date(t + 8 * 3600e3).getUTCDate() ? '' : 'tmrw ';

// The 5-line answer for beginners: plain words, one line per thing that matters. Numbers stay in "More detail".
function glanceHTML(loc, h, vis, legal, ev, t, rs, rp, pillFor) {
  const rows = [];
  const nowH = Math.floor(Date.now() / HOUR) * HOUR;
  rows.push(['🎣', 'Scores', `<span class="glance-pills">Shore ${pillFor(rs)} Spear ${pillFor(rp)}</span>`]);
  if (h) {
    const exp = exposureOf(h.wind_direction, loc.exposure);
    const sp = h.wind_speed, fc = h.forecastWind ?? sp;
    const strength = sp == null ? 'unknown' : sp < 10 ? 'Light' : sp < 20 ? 'Moderate' : sp < 30 ? 'Fresh' : 'Strong';
    const dirWords = exp === 'sheltered' ? 'blowing off the land — calmer at the shore' : exp === 'onshore' ? 'blowing onto the shore — choppier' : exp === 'cross' ? 'blowing along the shore' : '';
    // forecast wind is often off near the coast: show what a BOM station nearby is MEASURING right now
    const st = Math.abs(t - Date.now()) < 2 * 3600e3 ? nearestStation(state.bom, loc.geometry.coordinates[1], loc.geometry.coordinates[0], 40) : null;
    const meas = st && st.s.wind_kmh != null && Date.now() - Date.parse(st.s.time) < 3 * 3600e3
      ? `<br><span class="small muted">Measured now at ${esc(st.s.site)} (${st.d.toFixed(0)} km): ${Math.round(st.s.wind_kmh)} km/h${st.s.gust_kmh != null ? `, gusts ${Math.round(st.s.gust_kmh)}` : ''} · forecast ${Math.round(fc)} km/h${st.s.wind_kmh > fc * 1.4 && st.s.wind_kmh - fc >= 8 ? ' — <strong>windier than forecast</strong>' : ''}${h.measuredWind ? ' (the app is using the measured wind for now)' : ''}</span>` : '';
    // BOM's coastal waters forecast was stronger than the model for this hour: say so, with BOM's own words
    const bf = h.bomFloor, kn = v => Math.round(v / 1.852);
    const bomLine = bf ? `<br><span class="small muted">BOM forecast for ${esc(bf.zone)}: ${kn(bf.lo)}${bf.hi != null ? `–${kn(bf.hi)}` : '+'} knots (${Math.round(bf.lo)}${bf.hi != null ? `–${Math.round(bf.hi)}` : '+'} km/h) at this time · the model said ${Math.round(bf.model)} km/h, so the app uses ${bf.used >= bf.lo ? "BOM's lower end" : `${Math.round(bf.used)} km/h (at most double the model)`}${bf.text ? ` — “${esc(bf.text)}”` : ''}</span>` : '';
    rows.push(['💨', 'Wind', sp == null ? 'No forecast' : `${strength}${dirWords ? `, ${dirWords}` : ''}${h.wind_gust != null && h.wind_gust > 40 ? ' · <strong>gusty</strong>' : ''}${bomLine}${meas}`]);
    if (!loc.estuary) {
      const wh = h.wave_height ?? h.swell_height, per = h.wave_period ?? h.swell_period;
      rows.push(['🌊', 'Waves', wh == null ? 'No forecast' : `${fmtHeight(wh)} — ${waveWords(wh)}${per != null && per >= 12 ? ' · <strong>long swell: surges further up the beach and rocks than it looks</strong>' : ''}`]);
    } else rows.push(['🌊', 'Waves', 'Sheltered river/estuary water — no ocean swell']);
    if (!loc.estuary) {
      const w = currentWords(h.current_speed);
      rows.push(['🧭', 'Current', !w ? 'No forecast' : `<span class="cur-${w.key}">${w.label}</span>, ${h.current_speed.toFixed(1)} km/h${h.current_direction != null ? ` towards ${degToCompass(h.current_direction)}` : ''} — ${esc(w.note)}<br><span class="small muted">Forecast drift further out to sea (8 km grid) — not rips at the beach.</span>`]);
    }
  }
  const tides = tideTurns(ev, t);
  if (tides.length) rows.push(['🌗', 'Tide', `${h?.tide_rate == null ? '' : h.tide_rate > 0.012 ? 'Rising · ' : h.tide_rate < -0.012 ? 'Falling · ' : 'Barely moving · '}${tides.slice(0, 2).map(x => `${x.high ? 'high' : 'low'} ${dayWordShort(x.t, t)}${fmtClock(x.t)}`).join(', ')}<br><span class="small muted">From the tide model, timed against the official AHO tables — about ±30 min</span>`]);
  rows.push(['📏', 'Depth', '<span class="glance-depth">checking…</span>']);
  rows.push(['👁', 'Water', vis ? `${vis.score >= 70 ? 'Clear' : vis.score >= 45 ? 'Average' : 'Murky'}${vis.sat ? ` — satellite: ${vis.sat.band.vis} visibility` : ' (estimate)'}` : 'Unknown']);
  rows.push(['⭐', 'Best time', (bestTimeText(ev, t).replace('Best time in the next 24 h: ', '') || '—') + (ev?.best && !(t >= ev.best.start && t < ev.best.end) ? ` <button class="linkish small" data-tjump="${ev.best.start}">Show it</button>` : '')]);
  const extra = legal.zones?.filter(z => z.active && /✗/.test((z.details || []).join(' ')) || z.type === 'species' && z.active).length || 0;
  rows.push(['⚖️', 'Rules', legal.state === 'blocked' ? `<strong>Not allowed here</strong>` : legal.state === 'unchecked' ? 'Not checked — see the official rules'
    : `${legal.allow.shore ? 'Fishing ✓' : 'Fishing ✗'} · ${legal.allow.spear ? 'Spear ✓' : 'Spear ✗'}${extra ? ` · ${extra} extra rule${extra > 1 ? 's' : ''} (see More detail)` : ''}${legal.unverified ? ' · <strong>check the zone map</strong>' : ''}${legal.noTake?.length ? `<br><strong class="no-take-line">✗ Can't take: ${esc(legal.noTake.map(d => d.split(/\s[—(]/)[0]).join(' · '))}</strong>` : ''}`]);
  const IC = { '🎣': 'fish', '💨': 'wind', '🌊': 'waves', '🧭': 'current', '🌗': 'tide', '📏': 'depth', '👁': 'eye', '⭐': 'star', '⚖️': 'scale', '🕐': 'clock' };
  return `<ul class="glance">${rows.map(([ic, k, v]) => `<li><span class="g-ic" aria-hidden="true">${IC[ic] ? icon(IC[ic]) : ic}</span><span class="g-k">${k}</span><span class="g-v">${v}</span></li>`).join('')}</ul>`;
}

async function fillNearby(root, coords) {
  const n = await nearest(coords, 25);
  const el = root?.querySelector('#pop-nearby');
  if (!el) return;
  if (!n) { el.textContent = 'Nearby: shop/servo/toilet data not downloaded yet.'; return; }
  const item = (k, l) => n[k] ? `${l} ${n[k].d.toFixed(1)} km (${esc(n[k].f.properties.name || n[k].f.properties.brand || 'unnamed')})` : null;
  el.innerHTML = 'Nearby: ' + ([item('toilets', 'toilet'), item('fuel', 'servo'), item('tackle', 'tackle'), item('food24', '24/7 food')].filter(Boolean).join(' · ') || 'nothing within 25 km on OpenStreetMap');
}

export function moonName(phase) {
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return names[Math.round(phase * 8) % 8];
}

// ---- Time bar with play -----------------------------------------------------
function buildTimeBar() {
  const bar = document.getElementById('timebar');
  const wrap = bar.closest('.timebar-wrap');
  if (wrap && window.ResizeObserver) new ResizeObserver(() => { if (!wrap.classList.contains('tb-docked')) document.documentElement.style.setProperty('--tb-h', `${Math.ceil(wrap.getBoundingClientRect().height)}px`); }).observe(wrap);
  bar.innerHTML = `<button id="tb-play" class="tb-btn" aria-label="Play forecast">▶</button>
    <input id="tb-range" type="range" min="0" max="${MAX_H}" step="1" value="0" aria-label="Forecast time">
    <button id="tb-label" type="button" class="small tb-label-btn" aria-expanded="false" aria-controls="tb-pick" title="Tap to pick an exact time"></button>
    <div id="tb-pick" class="tb-pick" hidden>
      <button type="button" class="tb-step" data-step="-1" aria-label="One hour earlier">−1 h</button>
      <select id="tb-hour" aria-label="Pick the hour"></select>
      <button type="button" class="tb-step" data-step="1" aria-label="One hour later">+1 h</button>
    </div>
    <div id="tb-days" class="tb-days" role="group" aria-label="Jump to a day"></div>`;
  // exact time without dragging (Chloe, 18 Dec: "some users' fingers are not sensitive"): tap the time label for an
  // hour list for the chosen day, and ±1 hour buttons
  const setOffset = o => { offset = Math.max(0, Math.min(+range.max, o)); range.value = offset; userMovedTime = true; timeMoved(); };
  const pick = bar.querySelector('#tb-pick'), lbl = bar.querySelector('#tb-label');
  lbl.addEventListener('click', () => { pick.hidden = !pick.hidden; lbl.setAttribute('aria-expanded', String(!pick.hidden)); fillHours(); });
  pick.addEventListener('click', e => { const b = e.target.closest('[data-step]'); if (b) setOffset(offset + +b.dataset.step); });
  bar.querySelector('#tb-hour').addEventListener('change', e => setOffset(+e.target.value));
  // day buttons: a 7-day slider is fiddly on a phone, so jump straight to a day (same hour of the day; 6 am when coming from Now)
  bar.querySelector('#tb-days').addEventListener('click', e => {
    const b = e.target.closest('[data-day]'); if (!b) return;
    const now = Math.floor(Date.now() / HOUR) * HOUR, start = +b.dataset.day;
    const hod = offset === 0 ? (start <= now ? 0 : 6) : perthHour(selectedTimeRaw());
    const t = start + hod * HOUR;
    offset = Math.max(0, Math.min(+(document.getElementById('tb-range')?.max ?? MAX_H), Math.round((t - now) / HOUR)));
    range.value = offset; userMovedTime = true; timeMoved();
  });
  const range = bar.querySelector('#tb-range');
  range.addEventListener('input', () => { offset = +range.value; userMovedTime = true; timeMoved(); });
  bar.querySelector('#tb-play').addEventListener('click', e => {
    if (playing) { clearInterval(playing); playing = null; e.currentTarget.textContent = '▶'; return; }
    e.currentTarget.textContent = '❚❚';
    playing = setInterval(() => {
      offset = (offset + 1) % (+range.max + 1); range.value = offset; userMovedTime = true; timeMoved();
    }, 800);
  });
}

function updateTimeLabel() {
  const el = document.getElementById('tb-label');
  if (!el) return;
  const dark = autoJumped && offset;
  el.textContent = (dark ? '🌙 Dark now — showing spearfishing from ' : '') + (offset === 0 ? 'Now' : fmtDateTime(selectedTime())) + (state.coast.fetchedAt ? '' : ' · loading coast…');
  el.classList.toggle('long', el.textContent.length > 16);
  const tbtn = document.getElementById('time-btn-label');
  if (tbtn) {   // short, two lines when a time is picked ("Tue" over "11 pm") so the Fishing/Spear switch keeps its room
    if (offset === 0) tbtn.textContent = 'Now';
    else { const f = fmtDateTime(selectedTime()).replace(/:00(?= ?[ap]m)/, ''), i = f.indexOf(' '); tbtn.innerHTML = `<small>${f.slice(0, i)}</small>${f.slice(i + 1)}`; }
    document.getElementById('time-btn')?.classList.toggle('moved', offset !== 0);
  }   // long text gets its own line so the slider keeps its width
  // the slider ends at the last hour the coast forecast covers (7 days ahead minus the hours since local midnight)
  const range = document.getElementById('tb-range'), s = state.coast?.byId && Object.values(state.coast.byId).find(a => a?.length);
  if (range && s) {
    const last = Math.max(24, Math.min(MAX_H, Math.floor((s[s.length - 1].t - Math.floor(Date.now() / HOUR) * HOUR) / HOUR)));
    if (+range.max !== last) { range.max = last; if (offset > last) { offset = last; range.value = last; } }
  }
  drawDays();
  fillHours();
}

const hourName = h => h === 0 ? '12 am (midnight)' : h === 12 ? '12 pm (noon)' : h < 12 ? `${h} am` : `${h - 12} pm`;
function fillHours() {
  const sel = document.getElementById('tb-hour'), pick = document.getElementById('tb-pick');
  if (!sel || pick?.hidden) return;
  const now = Math.floor(Date.now() / HOUR) * HOUR, day = perthDayStart(selectedTimeRaw()), max = +(document.getElementById('tb-range')?.max ?? MAX_H);
  const opts = [];
  for (let h = 0; h < 24; h++) {
    const off = Math.round((day + h * HOUR - now) / HOUR);
    if (off < 0 || off > max) continue;
    opts.push(`<option value="${off}"${off === offset ? ' selected' : ''}>${off === 0 ? 'Now' : hourName(h)}</option>`);
  }
  const key = day + '|' + offset + '|' + max;
  if (sel.dataset.key !== key) { sel.innerHTML = opts.join(''); sel.dataset.key = key; }
  pick.querySelector('[data-step="-1"]').disabled = offset <= 0;
  pick.querySelector('[data-step="1"]').disabled = offset >= max;
}

// Perth is UTC+8 all year (no daylight saving)
const PERTH = 8 * HOUR;
const perthDayStart = t => Math.floor((t + PERTH) / (24 * HOUR)) * 24 * HOUR - PERTH;
const perthHour = t => Math.floor(((t + PERTH) % (24 * HOUR)) / HOUR);
const wd = new Intl.DateTimeFormat('en-AU', { weekday: 'short', timeZone: 'Australia/Perth' });
function drawDays() {
  const box = document.getElementById('tb-days'); if (!box) return;
  const now = Math.floor(Date.now() / HOUR) * HOUR, sel = selectedTimeRaw(), selDay = perthDayStart(sel);
  const days = [];
  for (let i = 0; i < 7; i++) days.push(perthDayStart(now) + i * 24 * HOUR);
  const key = days[0] + '|' + selDay;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = days.map((d, i) => `<button type="button" data-day="${d}" aria-pressed="${d === selDay}"${i >= 4 ? ' class="tb-far" title="4+ days ahead: a rough guide, check again closer to the day"' : ''}>${i === 0 ? 'Today' : wd.format(new Date(d + 12 * HOUR))}</button>`).join('');
}

// ---- Windy animated view (official embed, free with logo visible) -----------
let openWindyFn = null;
export function openWindy() { openWindyFn?.(); }
function buildWindy() {
  const panel = document.getElementById('windy-panel');
  const load = overlay => {
    const c = map.getCenter();
    const z = Math.max(5, Math.min(11, map.getZoom()));
    panel.querySelector('iframe').src = `https://embed.windy.com/embed2.html?lat=${c.lat.toFixed(3)}&lon=${c.lng.toFixed(3)}&detailLat=${c.lat.toFixed(3)}&detailLon=${c.lng.toFixed(3)}&zoom=${z}&level=surface&overlay=${overlay}&product=ecmwf&menu=&message=true&marker=&calendar=now&pressure=&type=map&location=coordinates&detail=&metricWind=km%2Fh&metricTemp=%C2%B0C&radarRange=-1`;
  };
  openWindyFn = () => {
    panel.hidden = false;
    load(panel.querySelector('[aria-pressed="true"]').dataset.overlay);
  };
  panel.querySelector('#windy-close').addEventListener('click', () => { panel.hidden = true; panel.querySelector('iframe').src = 'about:blank'; });
  panel.querySelectorAll('[data-overlay]').forEach(b => b.addEventListener('click', () => {
    panel.querySelectorAll('[data-overlay]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    load(b.dataset.overlay);
  }));
}

// colour scales shared with the map key: waves green (small) -> red (big); sea temperature blue (cold) -> red (warm)
export function waveColor(m) { return m < 0.5 ? '#7ee2c8' : m < 1 ? '#a3e635' : m < 1.5 ? '#facc15' : m < 2.5 ? '#fb923c' : '#f87171'; }
export function sstColor(c) {
  const stops = [[14, [70, 110, 230]], [17, [60, 180, 230]], [19, [80, 200, 140]], [21, [240, 200, 70]], [24, [240, 90, 60]]];
  if (c <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) if (c <= stops[i][0]) {
    const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = (c - a) / (b - a);
    return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * f)).join(',')})`;
  }
  return `rgb(${stops[stops.length - 1][1]})`;
}

// measured tide vs forecast at the nearest gauge (Hillarys / Esperance)
export function measuredTide(lat, lng) {
  return tideCheck(state.tides, lat, lng, (la, ln) => {
    const k = Math.cos(la * Math.PI / 180);
    const p = state.coast.points.reduce((b, q) => { const d = Math.hypot((q.geometry.coordinates[0] - ln) * k, q.geometry.coordinates[1] - la); return !b || d < b.d ? { q, d } : b; }, null);
    return p ? state.coast.byId?.[p.q.id] : null;
  });
}
