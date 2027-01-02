import { boxes } from './declutter.js';
import { warningHTML, warningsAt } from './bomwarn.js';
import { CONFIG, REGIONS, TYPE_LABELS } from './config.js';
import { state, evalFor, visibleLocations, syncToggles, rerender } from './app.js';
import * as store from './storage.js';
import { esc, pill, windowText, confText, chanceIcon, blockPill, bestTimeText, scoreBadge, comboKeys, coordsLine } from './ui.js';
import { band, BAND_LABEL } from './scoring/score.js';
import { fmtDateTime } from './units.js';
import { fmtWind, fmtHeight, fmtTemp } from './units.js';
import { degToCompass } from './scoring/geo.js';
import { AMENITY_TYPES, loadAmenities } from './amenities.js';
import { initCoastMap, refreshCoastMap, selectedTime, setSelectedTime, waveColor, sstColor, measuredTide, onTimeChange, bestStretches , dockInCard } from './coastmap.js';
import { tideCheckText, clarityImage, CLARITY_BANDS, clarityBand } from './ocean.js';
import { verdict, verdictHTML, hourStrip } from './verdict.js';
import { icon } from './icons.js';
import { whereHTML } from './where.js';
import { tideScrubHTML, setTideBed } from './tidescrub.js';
import { verdictBlock, factsRow, cardMeta, cardActions, actBtn, cardSection } from './card.js';
import { plainify } from './plain.js';
import { setDraft } from './diary.js';
import { currentColor } from './flow.js';
import { CURRENT_BANDS } from './units.js';
import { loadShore, nearestShore, shoreData, riverWaterAt } from './shore.js';
import { nearestCoastPoint } from './coast.js';
import { buildClarityForecast, MAX_AHEAD_H } from './clarity-forecast.js';
import { search as searchNames, loadPlaceIndex, placeIndex, nearestTown } from './search.js';
import { fourChecks } from './checks.js';
import { conditionSummary } from './summary.js';
import { openSheet, closeSheet, setState as setSheetState, sheetState } from './sheet.js';
import { renderLocation } from './views/location.js';
import { likelyTargets, targetsData, LEVEL_LABEL } from './targets.js';
import { legalStatus, legalHTML, legalStrip } from './zones.js';
import { openWindy, placeReport, tideTurns } from './coastmap.js';
import { makeDepthLayer, loadDepthIndex, depthAt, depthText, depthRows, DEPTH_BANDS, tideDay } from './depth.js';
import { offshorePoint } from './shore.js';

let openWater = () => false, S2, OPEN_KM;
let poolLayer = null, poolsDrawn = '';
let map, markerLayer, zoneLayer, zoneHalo, zoneStyledFor = null, zoneLabels, amenityLayer, zonesDrawn = null, sheetRefresher = null, clarityLayer = null;
export const FISH_SVG = '<svg viewBox="0 0 32 20" width="26" height="16"><path d="M2 10c5-7 14-8 20-3l7-5v16l-7-5c-6 5-15 4-20-3z" fill="#56b4e9" stroke="#fff" stroke-width="1.5"/><circle cx="8" cy="9" r="1.6" fill="#04121f"/></svg>';
export const SPEAR_SVG = '<svg viewBox="0 0 32 20" width="26" height="16"><path d="M1 10h24" stroke="#fff" stroke-width="2.2"/><path d="M25 5l6 5-6 5z" fill="#ffd166"/><path d="M3 6l4 4-4 4" stroke="#ffd166" stroke-width="1.6" fill="none"/></svg>';
const baseLayers = {};
const overlays = {};

// ---- Base maps ------------------------------------------------------------
const BASES = [
  { id: 'satellite', label: 'Satellite (Sentinel-2, free)', note: '10 m imagery — reef, weed and sand show in clear shallow water' },
  { id: 'esri', label: 'Satellite HD', note: CONFIG.ESRI_API_KEY ? 'Sharp Esri World Imagery (Maxar and others) at every zoom — uses more data' : 'Sharp WA Government (Landgate) aerial photos from zoom 12 on top of Sentinel-2 — uses more data' },
  { id: 'street', label: 'Street map', note: 'Roads, tracks and car parks (OpenStreetMap)' }
].filter(b => b.id !== 'esri' || CONFIG.ESRI_API_KEY);   // without an Esri key, "HD" was just Satellite + the aerial photos below: one switch is enough

// ---- Overlays ---------------------------------------------------------------
const LAYERS = [
  { group: 'Background', id: 'aerial', label: 'Sharp aerial photos when zoomed in', note: 'WA Government (Landgate) aerial photos on top of the satellite map once you zoom in a little — reefs, rocks and tracks in detail. Photos are at least about a year old. Turn off to save data.' },
  { group: 'Fishing', id: 'spots', label: 'Fishing spots & scores', note: 'Checked spots plus OpenStreetMap spots (zoom in for more)' },
  { group: 'Fishing', id: 'pools', label: '🪨 Rock pools & reef walks', note: 'Places a source says have rock pools or a reef platform you can walk at low tide (off until you tick it; zoom in to see them). Pins with a point sit on the rock itself (seabed survey or a field visit); faded pins mark the general area. Tap one for who says so and when the tide is lowest. Collecting rules still apply — the card checks them.' },
  { group: 'Fishing', id: 'coast', label: 'Coast colour (conditions)', note: 'Conditions every ~8 km of coast at the chosen time — tap the coast for details' },
  { group: 'Rules & hazards', id: 'zones', label: 'Marine parks, sanctuaries & closures', note: 'Red striped = not allowed for what you picked (Fishing or Spear), with a yellow band ~100 m either side of the line — stay clear of it. Orange dashed = special rules (or the other activity is banned), green = spearfishing area, purple dashed = special purpose zone (fishing allowed, extra care), purple dotted = gear or species rules (official DPIRD orders and DBCA zoning maps). Tap inside any zone for exactly what is allowed.' },
  { group: 'Rules & hazards', id: 'incidents', label: 'Past shark incidents', note: 'Australian Shark-Incident Database (Taronga). Skull = fatal, ! = injury, grey = no injury.' },
  { group: 'Marine conditions', id: 'buoys', label: 'Wave buoys (measured)', note: 'Transport WA buoys; green < 1 h old, orange 1–3 h, red older' },
  { group: 'Marine conditions', id: 'windFlow', label: 'Wind animation', note: 'Forecast — streaks follow the wind (white light → red strong)' },
  { group: 'Marine conditions', id: 'swellFlow', label: 'Swell lines', note: 'Forecast — sea tinted by swell height, slow crests show its direction, labels e.g. 1.8 m · 13 s SW (zoom in)' },
  { group: 'Marine conditions', id: 'currentFlow', label: 'Water movement (currents)', note: 'Forecast — streaks follow the ocean current: green slow, yellow moderate, orange strong, red too strong to dive. In Spear, the Weather pill switches it on. Offshore drift only — rips near the beach are too small for any forecast.' },
  { group: 'Marine conditions', id: 'wind', label: 'Wind speed labels', note: 'Forecast km/h with direction (zoom in)' },
  { group: 'Marine conditions', id: 'waves', label: 'Wave height labels', note: 'Forecast metres with direction (zoom in)' },
  { group: 'Marine conditions', id: 'sst', label: 'Sea temperature', note: 'Coloured dots with °C all along the coast (blue cold → red warm). Forecast model.' },
  { group: 'Under the water', id: 'clarity', label: 'Water clarity (satellite)', note: 'How far you could see underwater on the latest satellite pass (NASA, ~1 km squares near the coast; 4 km where cloud hid it). Blue = clear, red = murky. Right at the shore it can differ — swell and rain since then make it murkier.' },
  { group: 'Under the water', id: 'habitat', label: 'Seabed habitat', note: 'Reef, seagrass and sand where mapped (Seamap Australia); patchy near shore' },
  { group: 'Under the water', id: 'depth', label: 'Water depth (colour bands)', note: 'Detailed near shore where Transport WA surveyed (zoom in); general depth when zoomed out. Tap the water for the depth in metres. Not for navigation.' },
  { group: 'Facilities', id: 'tackle', label: 'Tackle & bait shops', note: '' },
  { group: 'Facilities', id: 'fuel', label: 'Servos', note: 'Bait not confirmed — call ahead' },
  { group: 'Facilities', id: 'toilets', label: 'Public toilets', note: 'Within 30 km of the coast' },
  { group: 'Facilities', id: 'food24', label: '24/7 food', note: 'Within 10 km of the coast' },
  { group: 'Facilities', id: 'parking', label: 'Car parks near the coast', note: '' },
  { group: 'Getting there', id: 'roads', label: '🚗 Road surface (2WD)', note: 'Roads within ~20 km of the coast (zoom in): white = sealed, brown = gravel/dirt (2WD usually OK when dry), purple = sand or 4WD only, dashed = surface not recorded (purple dashed track: treat as 4WD). Tap a road for its name. From OpenStreetMap — can be missing or out of date, and rain changes gravel fast. Town streets are sealed and not drawn.' }
];
const DEFAULTS = { base: 'esri', aerial: true, pools: false, currentFlow: null, spots: true, coast: true, buoys: false, food24: false, parking: false, incidents: false, windFlow: false, swellFlow: false, wind: false, waves: false, sst: false, clarity: false, habitat: false, depth: false, zones: true, tackle: false, fuel: false, toilets: false, roads: false };
export const layerOn = () => {
  const saved = store.get('layers', {});
  // v2: facilities (bait/tackle, servos, toilets) on by default — switch them on once for people with saved settings
  // v3: facilities are off until the user picks what they want (too many pins otherwise)
  if (!store.get('layersV3')) { store.set('layersV3', 1); Object.assign(saved, { tackle: false, fuel: false, toilets: false, food24: false, parking: false }); store.set('layers', saved); }
  // v4: calmer map — wind/swell animation live in the Weather view; shark history is opt-in
  if (!store.get('layersV4')) { store.set('layersV4', 1); Object.assign(saved, { windFlow: false, swellFlow: false, incidents: false }); store.set('layers', saved); }
  if (!store.get('layersV5')) { store.set('layersV5', 1); if (!saved.base || saved.base === 'satellite') { saved.base = 'esri'; store.set('layers', saved); } }
  // v6: "Satellite HD" (without an Esri key) merged into Satellite + the sharp aerial photos switch
  if (!store.get('layersV6')) { store.set('layersV6', 1); if (saved.base === 'esri' && !CONFIG.ESRI_API_KEY) { saved.base = 'satellite'; saved.aerial = true; } store.set('layers', saved); }
  // v7 (Dec 2026): calmer default map — wave buoy boxes off (still one tap away in LAYERS → Wave buoys)
  if (!store.get('layersV7')) { store.set('layersV7', 1); saved.buoys = false; store.set('layers', saved); }
  // Chloe, 17 Dec: rock pool pins only when the Rock pools layer is ticked — off for everyone until they turn it on
  if (!store.get('layersV8')) { store.set('layersV8', 1); saved.pools = false; store.set('layers', saved); }
  const out = { ...DEFAULTS, ...saved };
  let seen = false;
  for (const k of WATER_TINTS) { if (out[k] === true) { if (seen) out[k] = false; seen = true; } }
  return out;
};
// What is actually drawn: the Weather view swaps spots for wind, swell and buoys.
export const isWeatherView = () => state.mapView === 'weather';
const lite = () => !!store.get('lite');
const HIDPI = (window.devicePixelRatio || 1) >= 1.5;   // phone and Retina screens
export const viewOn = () => lite() ? { ...viewOnFull(), windFlow: false, swellFlow: false, currentFlow: false } : viewOnFull();
// currents: on in Spear unless the user switched them off (null = not chosen yet)
const viewOnFull = () => { const on = layerOn(); return isWeatherView()
  ? { ...on, coast: false, zones: false, incidents: false, tackle: false, fuel: false, toilets: false, food24: false, parking: false, roads: false,
      windFlow: true, swellFlow: true, wind: true, waves: true, buoys: true, sst: true, currentFlow: on.currentFlow === true }
  : { ...on, currentFlow: on.currentFlow === true }; };   // 1 Dec 2026: off by default in Spear too (quick 'Weather' pill)
// Chloe, 2 Jan: "so many colours overlay with different functions". Seabed, depth, clarity and the swell tint all
// colour the water — two at once can't be read — so only one of them is on at a time. Turning one on turns the others off.
const WATER_TINTS = ['habitat', 'depth', 'clarity', 'swellFlow'];
const TINT_NAME = { habitat: 'Seabed', depth: 'Water depth', clarity: 'Water clarity', swellFlow: 'Swell lines' };
function setLayers(patch) {
  const cur = layerOn(), next = { ...cur, ...patch };
  const turnedOn = WATER_TINTS.find(k => patch[k] === true && !cur[k]);
  if (turnedOn) {
    const off = WATER_TINTS.filter(k => k !== turnedOn && next[k]);
    off.forEach(k => { next[k] = false; });
    if (off.length) toast(`Showing ${TINT_NAME[turnedOn]} — ${off.map(k => TINT_NAME[k]).join(' and ')} turned off (one water colour at a time).`);
  }
  store.set('layers', next);
}
const setLayer = (k, v) => setLayers({ [k]: v });

// All map keys (seabed, clarity, urchin/squid line, roads) sit in one stack, so they never cover each other.
export function keyDock() {
  let d = document.getElementById('keydock');
  if (!d) {
    d = document.createElement('div'); d.id = 'keydock'; d.className = 'keydock'; d.setAttribute('aria-label', 'Map keys');
    const anchor = document.getElementById('habitat-legend');
    (anchor?.parentElement || document.getElementById('map-wrap') || document.body).appendChild(d);
  }
  return d;
}

export function getMap() { return map; }

// Touching the map to move or zoom it must never pick a spot (Chloe, 24 Dec: "as soon as I touch the screen a location
// is already selected"). A tap counts only if it was one finger, moved less than 8 px, lasted under 0.6 s, and the map
// wasn't moving or zooming just before. Anything else (a drag, a pinch, a twist, the end of a fling) has its click
// swallowed before Leaflet sees it, so neither the coast nor a pin gets selected.
function guardTaps(el) {
  let x0 = 0, y0 = 0, t0 = 0, multi = false, moved = false, lastMove = 0;
  const now = () => performance.now();
  el.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;
    if (!e.isPrimary) { multi = true; return; }
    x0 = e.clientX; y0 = e.clientY; t0 = now(); multi = false; moved = false;
  }, true);
  el.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' || !e.isPrimary || moved) return;
    if (Math.hypot(e.clientX - x0, e.clientY - y0) > 8) moved = true;
  }, true);
  el.addEventListener('touchstart', e => { if (e.touches.length > 1) multi = true; }, { capture: true, passive: true });
  map?.on?.('movestart zoomstart move zoom', () => { lastMove = now(); });
  el.addEventListener('click', e => {
    if (e.pointerType === 'mouse' || (e.detail === 0 && !t0)) return;   // mouse and keyboard clicks: unchanged
    const longPress = now() - t0 > 600, settling = t0 - lastMove < 250 && t0 - lastMove > -1e9;
    if (t0 && (multi || moved || longPress || settling)) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}

// phones: the controls stack at the bottom; tell CSS how tall it is so the map buttons sit above it
function trackMapTopHeight() {
  const el = document.querySelector('.map-top');
  if (!el || !window.ResizeObserver) return;
  const set = () => document.documentElement.style.setProperty('--maptop-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
  new ResizeObserver(set).observe(el); set();
  // chips at the top (Weather view, species filter, motion note): legends and messages go under them
  const top = document.querySelector('.mx-top');
  if (top) { const st = () => { const h = top.getBoundingClientRect().height; document.documentElement.style.setProperty('--mxtop-h', h > 4 ? `${Math.ceil(h) + 8}px` : '0px'); }; new ResizeObserver(st).observe(top); st(); }
}

// ---- zone styling ------------------------------------------------------------------------------------------
const todayMd = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(5, 10);   // Perth date, MM-DD
const bannedFor = (p, act) => p.zone_type === 'sanctuary' || (p.prohibits || []).includes(act) || (p.closed_md || []).some(([a, b]) => todayMd() >= a && todayMd() <= b);
let hatchCache = {};
function hatch(color, tint = 'rgba(255,59,48,.2)') {   // diagonal stripes, so "not allowed" reads at a glance even on satellite photos
  const key = color + tint; if (hatchCache[key]) return hatchCache[key];
  const c = document.createElement('canvas'); c.width = c.height = 10;
  const g = c.getContext('2d');
  g.fillStyle = tint; g.fillRect(0, 0, 10, 10);   // a red tint under the stripes, so it doesn't read like wind streaks
  g.strokeStyle = color; g.lineWidth = 2.4;
  g.beginPath(); g.moveTo(-2, 12); g.lineTo(12, -2); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(8, 12); g.lineTo(12, 8); g.stroke();
  return (hatchCache[key] = g.createPattern(c, 'repeat'));
}
// Spear map is kept clean (1 Dec 2026): compact status dots, clusters when zoomed out, see-through zones, no text on the water
const spearClean = () => state.activity === 'spear' && !isWeatherView();
// largest side of a zone's bounding box in metres (cached on the feature) — small zones wait until you zoom in
function extentM(f) {
  if (f._ext != null) return f._ext;
  let a = 90, b = -90, c = 180, d = -180;
  const walk = x => { if (typeof x[0] === 'number') { a = Math.min(a, x[1]); b = Math.max(b, x[1]); c = Math.min(c, x[0]); d = Math.max(d, x[0]); } else x.forEach(walk); };
  walk(f.geometry?.coordinates || []);
  return (f._ext = Math.max((b - a) * 111e3, (d - c) * 111e3 * Math.cos((a + b) / 2 * Math.PI / 180)));
}
function zoneStyle(f) {
  const p = f.properties || {}, act = state.activity;
  if (spearClean()) {
    const z = map ? map.getZoom() : 10, small = extentM(f) < 800;
    if (p.marina) return z >= 14 ? { stroke: true, color: '#f5a524', weight: 1, opacity: 0.85, fillColor: '#f5a524', fillOpacity: 0.12, dashArray: '3 3' } : { stroke: false, fill: false };
    if (p.quiet || (small && z < 14)) return { stroke: false, fill: false };
    if (p.danger && !bannedFor(p, act)) return { stroke: true, color: '#ffd60a', weight: 1.5, opacity: 0.9, fillColor: '#ffd60a', fillOpacity: 0.12, dashArray: '6 4' };
    // council beach strips and no-swimming areas follow the shore (the coast line is already red/purple there): fill only, no ladder of edges
    if (bannedFor(p, act) && p.local_law_id && p.zone_type === 'restricted') return { stroke: false, fillColor: '#ff3b30', fillOpacity: 0.12 };
    if (bannedFor(p, act)) return { stroke: true, color: '#ff3b30', weight: 1.5, opacity: 0.9, fillColor: '#ff3b30', fillOpacity: 0.12, dashArray: p.approx ? '6 4' : null };
  }
  if (p.quiet) return { stroke: false, fill: false };   // rules-not-checked placeholders: in the tap card only, not on the map
  if (p.danger && !bannedFor(p, act)) return { stroke: true, color: '#ffd60a', weight: 3, opacity: 0.95, fillColor: hatch('rgba(255,214,10,.8)', 'rgba(255,214,10,.15)'), fillOpacity: 1, dashArray: '6 4' };   // drowning risk (Penguin Island sandbar)
  if (bannedFor(p, act)) return { stroke: true, color: '#ff3b30', weight: 3, opacity: 0.95, fillColor: hatch('rgba(255,59,48,.85)'), fillOpacity: 1, dashArray: p.approx ? '8 5' : null };
  if (map && map.getZoom() < 12) return { stroke: false, fill: false };   // zoomed out: only the not-allowed and danger zones (calmer map)
  if ((p.prohibits || []).length) return { color: '#f5a524', weight: 1.5, opacity: 0.8, fillOpacity: 0, dashArray: '5 5' };   // bans only the other activity
  if (p.zone_type === 'permit') return { color: '#30d158', weight: 2, fillOpacity: 0.06, dashArray: '8 5' };
  if (p.zone_type === 'special_purpose') return { color: '#a970ff', weight: 1.5, fillOpacity: 0.08, dashArray: '5 4' };
  if (p.zone_type === 'restricted') return { color: '#f5a524', weight: 1.5, fillOpacity: 0.05, dashArray: '5 4' };
  if (p.zone_type === 'gear' || p.zone_type === 'species') return { color: '#b37feb', weight: 1.2, fillOpacity: 0, dashArray: '2 5' };
  return { color: '#4e79a7', weight: 1, fillOpacity: 0, dashArray: '6 6' };
}
function zoneHaloStyle(f) {
  const p = f.properties || {};
  if (!map || !bannedFor(p, state.activity) || map.getZoom() < 12) return { stroke: false, fill: false };
  if (spearClean()) return { stroke: false, fill: false };   // Spear: no stay-clear band over the reef — the tap card still warns within 100 m of an edge
  const c = map.getCenter(), mpp = 40075016.686 * Math.cos(c.lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8);
  const w = Math.min(90, Math.max(4, 2 * (p.approx ? 250 : 100) / mpp));   // the stroke is centred on the edge: half outside, half inside
  return { stroke: true, color: '#ffd60a', weight: w, opacity: 0.3, fill: false, lineJoin: 'round' };
}

export function initMap() {
  trackMapTopHeight();
  const L = window.L;
  // keep popups clear of the search bar/legend at the top and the time bar at the bottom
  L.Popup.mergeOptions({ autoPanPaddingTopLeft: L.point(10, 215), autoPanPaddingBottomRight: L.point(70, 160), maxWidth: 300 });
  // Gestures: Leaflet handles pinch, drag and double-tap on the map itself; the overlays get
  // touch-action rules in CSS so a pinch on a button can't zoom the whole web page.
  // Rotation was too touchy and made pinching laggy (Chloe, 15 Dec). Two-finger twist now only starts turning the map
  // after a deliberate 25° twist (so a normal pinch-zoom never tilts it), moves are drawn at most once per frame,
  // and a map left within 8° of north snaps back to north.
  const TG = L.Map.TouchGestures?.prototype;
  if (TG && !TG._wafiPatched) {
    TG._wafiPatched = true;
    const TH = 25 * Math.PI / 180, start = TG._onTouchStart, move = TG._onTouchMove, end = TG._onTouchEnd;
    TG._onTouchStart = function (e) {
      this._rotUnlocked = false; cancelAnimationFrame(this._wafiRaf);
      if (e.touches?.length === 2) this._wafiNeg = e.touches[0].clientY - e.touches[1].clientY < 0;
      return start.call(this, e);
    };
    TG._onTouchMove = function (e) {
      if (!e.touches || e.touches.length !== 2) return move.call(this, e);
      if (e.cancelable) e.preventDefault();
      const t = [...e.touches].map(x => ({ clientX: x.clientX, clientY: x.clientY }));
      cancelAnimationFrame(this._wafiRaf);
      this._wafiRaf = requestAnimationFrame(() => {
        const ev = { touches: t, cancelable: false, preventDefault() {}, stopPropagation() {} };
        if (this._rotating && !this._rotUnlocked && this._startTheta != null) {
          const a = t[0], b = t[1], dx = a.clientX - b.clientX, dy = a.clientY - b.clientY;
          let d = Math.atan(dx / dy) - this._startTheta + Math.PI * ((dy < 0) - (this._wafiNeg ? 1 : 0));
          d = Math.atan2(Math.sin(d), Math.cos(d));
          if (Math.abs(d) < TH) { this._rotating = false; move.call(this, ev); this._rotating = true; return; }
          this._rotUnlocked = true; this._startTheta += Math.sign(d) * TH;   // start turning from here, no jump
        }
        move.call(this, ev);
      });
    };
    TG._onTouchEnd = function (e) {
      cancelAnimationFrame(this._wafiRaf);
      const r = end.call(this, e);
      const m = this._map, b = m.getBearing?.();
      if (b != null && Math.abs(((b + 540) % 360) - 180) > 172) setTimeout(() => m.setBearing(0), 0);
      return r;
    };
  }
  map = L.map('map', {
    zoomControl: false, attributionControl: true, preferCanvas: true, minZoom: 5, maxZoom: 20,   /* no zoom 21: no photo is sharper than zoom 20, so it was only a blurry blow-up (Chloe, 24 Dec) */ zoomSnap: 1, zoomDelta: 1,   /* whole zoom levels only: at 12.5 every photo is stretched 1.4x and looks soft */
    bounceAtZoomLimits: false, tapTolerance: 15, wheelPxPerZoomLevel: 90,
    // Rotate (Chloe, 15 Dec): two-finger twist on phones, Shift + drag on a computer; compass button resets to north
    rotate: true, touchRotate: true, shiftKeyRotate: true, rotateControl: false, bearing: 0,
    maxBoundsViscosity: 0.7   // maxBounds set after the first view: the rotate plugin checks it before the map has a centre
  });
  guardTaps(map.getContainer());
  const saved = store.get('mapView');
  if (saved && Number.isFinite(saved.lat)) map.setView([saved.lat, saved.lng], saved.z, { animate: false });
  else map.fitBounds(COAST_BOUNDS, { animate: false });
  map.setMaxBounds([[-40, 106], [-26, 130]]);
  // Credits line (Leaflet · Open-Meteo · Esri…) hidden on the map (Chloe: "hide the white bar"); it is shown at the
  // bottom of the Layers panel instead, so the licences' credit is still there.
  map.attributionControl?.getContainer()?.classList.add('attr-hidden');
  // Our own layers (coast colours, depth, clarity, wind/current arrows) turn with the map; the wind-flow canvas is drawn
  // in screen pixels, so it stays in the normal pane.
  if (map._rotatePane) {
    const mk = map.createPane.bind(map);
    map.createPane = (name, container) => mk(name, container || (name === 'flow' ? map._mapPane : map._rotatePane));
  }

  baseLayers.satellite = L.tileLayer('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', {
    maxNativeZoom: 14, maxZoom: 21, detectRetina: HIDPI,   // phones: tiles one zoom sharper at half size
    attribution: '<a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)'
  });
  // Open water (see EsriHD below and the Landgate aerial layer): one consistent picture, not a patchwork
  OPEN_KM = 1.5;
  S2 = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`;
  openWater = (c, size = 256, minZ = 14) => {   // 9 points across the square: all at sea and all at least OPEN_KM from the shore
      if (c.z < minZ || !shoreData()) return false;
      for (const fy of [0, 0.5, 1]) for (const fx of [0, 0.5, 1]) {
        const ll = map.unproject([(c.x + fx) * size, (c.y + fy) * size], c.z);
        const n = nearestShore(ll.lat, ll.lng, 25);
        if (!n || n.onLand || n.km < OPEN_KM) return false;
      }
      return true;
    };
  if (CONFIG.ESRI_API_KEY) {
    // Over open water Esri has no detailed photo past about zoom 14-16 and sends a blank dark tile (~1 KB), so the sea
    // went black when zoomed in. For those tiles use the WA Government (Landgate) aerial photo of the same square, which
    // covers the coast and nearshore water; failing that, cut the piece out of the closest zoomed-out Esri tile.
    // Zoom 20-21 (Chloe, 14 Dec: "blurry at max zoom"): Esri has sharper photos than zoom 19 in some places. Ask for
    // them with blankTile=false so a missing square comes back as an error (not a grey "no data" picture) and the
    // tile falls back to the stretched zoom-19 photo as before.
    // blankTile=false from zoom 15: where Esri has no photo it returns an error instead of a grey "Map data not yet
    // available" picture (those can be over 1.6 KB, so the size check let some through).
    const ESRI = (z, x, y) => `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${CONFIG.ESRI_API_KEY}${z >= 15 ? '&blankTile=false' : ''}`;
    const LANDGATE = (c, px = 256) => {
      const a = L.CRS.EPSG3857.project(map.unproject([c.x * 256, c.y * 256], c.z)), b = L.CRS.EPSG3857.project(map.unproject([(c.x + 1) * 256, (c.y + 1) * 256], c.z));
      return `https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Locate/MapServer/export?bbox=${a.x.toFixed(1)},${b.y.toFixed(1)},${b.x.toFixed(1)},${a.y.toFixed(1)}&bboxSR=3857&imageSR=3857&size=${px},${px}&format=jpg&transparent=false&f=image`;
    };
    const inWA = c => { const ll = map.unproject([c.x * 256 + 128, c.y * 256 + 128], c.z); return ll.lat > -35.6 && ll.lat < -13.6 && ll.lng > 112.9 && ll.lng < 129.1; };
    const blobs = new Map();   // url -> Promise<Blob|null>, shared by neighbouring tiles that fall back to the same parent
    const getBlob = url => { if (!blobs.has(url)) { blobs.set(url, fetch(url).then(r => r.ok ? r.blob() : null).catch(() => null)); if (blobs.size > 400) blobs.delete(blobs.keys().next().value); } return blobs.get(url); };
    // a "no data" picture is flat light grey: check a 16x16 shrink for almost no colour and almost no contrast
    const looksBlank = async b => {
      try {
        const bmp = await createImageBitmap(b), cv = document.createElement('canvas'); cv.width = cv.height = 16;
        const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, 16, 16);
        const d = g.getImageData(0, 0, 16, 16).data; let sum = 0, sum2 = 0, sat = 0;
        for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += l; sum2 += l * l; sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); }
        const n = d.length / 4, mean = sum / n, sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
        return mean > 170 && sd < 12 && sat / n < 10;
      } catch { return false; }
    };
    const real = async b => b && b.size >= EMPTY && !(await looksBlank(b));
    const EMPTY = 1600;   // bytes: Esri's no-data sea tiles are 0.1-1.1 KB; real photos, even of calm water, are 2 KB+
    // Open water: past zoom 13 the sharp sources are a patchwork offshore (Esri photos from different dates, Landgate
    // flight strips with sun glare, blank tiles), so neighbouring squares never matched. A square that is all water and
    // at least OPEN_KM from the shore is drawn from ONE source instead: the 2024 Sentinel-2 cloud-free mosaic (same as
    // the Satellite base, native to zoom 14). Squares near the coast keep the sharp photos for reefs and beaches.
    // Which photo is sharper close in (Chloe, 15 Dec: "still blurry when zoomed in"). Measured 15 Dec at six coast spots:
    // around Perth Esri's photos are a little sharper, but at Lancelin, Gracetown and Esperance Esri stops at zoom 17-18
    // and its last levels are blown-up copies, while Landgate's aerial photos stay sharp to zoom 19-20. So from zoom 16
    // each ~2.4 km block (a zoom-14 square) compares the two at zoom 17 once and uses the sharper source for the whole
    // block, so neighbouring squares match.
    const edge = async b => {
      try {
        const bmp = await createImageBitmap(b), cv = document.createElement('canvas'); cv.width = cv.height = 128;
        const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, 128, 128);
        const d = g.getImageData(0, 0, 128, 128).data; let s = 0;
        for (let y = 0; y < 127; y++) for (let x = 0; x < 127; x++) { const i = (y * 128 + x) * 4, l = d[i] + d[i + 1] + d[i + 2]; s += Math.abs(l - d[i + 4] - d[i + 5] - d[i + 6]) + Math.abs(l - d[i + 512] - d[i + 513] - d[i + 514]); }
        return s / (127 * 127 * 6);
      } catch { return 0; }
    };
    const pick = new Map();   // zoom-14 block -> Promise<'esri'|'landgate'>
    const sourceFor = c => {
      const d = c.z - 14, key = `${c.x >> d}/${c.y >> d}`;
      if (!pick.has(key)) pick.set(key, (async () => {
        const d17 = c.z - 17, sx = d17 >= 0 ? c.x >> d17 : (c.x >> d) * 8 + 4, sy = d17 >= 0 ? c.y >> d17 : (c.y >> d) * 8 + 4;   // this tile's zoom-17 square
        const cx = (c.x >> d) * 8 + 4, cy = (c.y >> d) * 8 + 4;   // and the middle of the block
        let e = 0, l = 0;
        for (const [x, y] of sx === cx && sy === cy ? [[cx, cy]] : [[sx, sy], [cx, cy]]) {
          const [eb, lb] = await Promise.all([getBlob(ESRI(17, x, y)), getBlob(LANDGATE({ x, y, z: 17 }, 256))]);
          e += eb && eb.size >= EMPTY ? await edge(eb) : 0; l += lb && lb.size >= EMPTY ? await edge(lb) : 0;
        }
        return l > e * 1.1 ? 'landgate' : 'esri';   // Esri unless Landgate is clearly sharper
      })());
      return pick.get(key);
    };
    const EsriHD = L.TileLayer.extend({
      createTile(c, done) {
        // Phones have 2-3 screen pixels per CSS pixel, so a 256 px photo tile looked soft close in. From zoom 14 on
        // such screens the tile is drawn from the four photos one zoom level sharper (Esri stops at 19), and the
        // Landgate fallback is asked for at 512 px. Leaflet still shows the canvas at 256 CSS px.
        // Was only from zoom 14, so the map looked soft at the zooms people use most (10-13). Now at every zoom.
        const R = HIDPI && c.z >= 3 ? 2 : 1, W = 256 * R;
        const tile = document.createElement('canvas'); tile.width = tile.height = W;
        const draw = async (b, sx = 0, sy = 0, w = 256) => { const bmp = await createImageBitmap(b); tile.getContext('2d').drawImage(bmp, sx, sy, w, w, 0, 0, W, W); done(null, tile); };
        (async () => {
          if (c.z >= 16 && inWA(c) && !openWater(c) && await sourceFor(c) === 'landgate') {
            const lg = await getBlob(LANDGATE(c, W));
            if (lg && lg.size >= EMPTY) { tile.dataset.src = 'landgate-sharper'; return draw(lg, 0, 0, W); }
          }
          if (R === 2 && c.z < 21 && !openWater(c)) {
            const kids = await Promise.all([0, 1, 2, 3].map(i => getBlob(ESRI(c.z + 1, c.x * 2 + (i & 1), c.y * 2 + (i >> 1)))));
            if (kids.every(k => k && k.size >= EMPTY) && (c.z < 19 || (await Promise.all(kids.map(real))).every(Boolean))) {
              const g = tile.getContext('2d'), bmps = await Promise.all(kids.map(k => createImageBitmap(k)));
              bmps.forEach((bmp, i) => g.drawImage(bmp, (i & 1) * 256, (i >> 1) * 256, 256, 256));
              tile.dataset.src = 'esri-x2'; return done(null, tile);
            }
          }
          if (openWater(c)) {
            const d = c.z - 14, x = c.x >> d, y = c.y >> d, b = await getBlob(S2(14, x, y));
            if (b) { const w = 256 / (1 << d); tile.dataset.src = 's2-open-water'; return draw(b, (c.x - (x << d)) * w, (c.y - (y << d)) * w, w); }
          }
          const own = await getBlob(ESRI(c.z, c.x, c.y));
          if (own && c.z >= 20 ? await real(own) : own && (own.size >= EMPTY || c.z <= 12)) { if (c.z >= 20) tile.dataset.src = 'esri-native-' + c.z; return draw(own); }
          if (c.z >= 20) {   // no sharper Esri photo here: stretch the zoom-19 one (or 20 for 21), as before
            for (let d = 1; d <= c.z - 19; d++) {
              const z = c.z - d, x = c.x >> d, y = c.y >> d, b = await getBlob(ESRI(z, x, y));
              if (z >= 20 ? await real(b) : b && b.size >= EMPTY) { const w = 256 / (1 << d); tile.dataset.overzoom = d; return draw(b, (c.x - (x << d)) * w, (c.y - (y << d)) * w, w); }
            }
          }
          if (c.z >= 13 && inWA(c)) { const lg = await getBlob(LANDGATE(c, W)); if (lg && lg.size >= EMPTY) { tile.dataset.src = 'landgate'; return draw(lg, 0, 0, W); } }
          for (let d = 1; d <= 6 && c.z - d >= 3; d++) {
            const z = c.z - d, x = c.x >> d, y = c.y >> d, b = await getBlob(ESRI(z, x, y));
            if (!b || (b.size < EMPTY && z > 12 && d < 6)) continue;
            const w = 256 / (1 << d); tile.dataset.overzoom = d;
            return draw(b, (c.x - (x << d)) * w, (c.y - (y << d)) * w, w);
          }
          if (own) return draw(own);
          done(new Error('no imagery'), tile);
        })().catch(e => done(e, tile));
        return tile;
      }
    });
    baseLayers.esri = new EsriHD('', {
      maxNativeZoom: 21, maxZoom: 21, attribution: 'Powered by <a href="https://www.esri.com">Esri</a> | Esri, Maxar, Earthstar Geographics, and the GIS User Community | Sea close-ups © <a href="https://www.landgate.wa.gov.au">Landgate</a>'
    });
  }
  // Sharp aerial photos from zoom 15: Landgate's free whole-of-WA imagery (SLIP 'Locate'), drawn as 512 px
  // tiles on top of Sentinel-2 so the 10 m picture shows instantly while the sharp one loads.
  const Aerial = L.TileLayer.extend({
    createTile(c, done) {
      if (openWater(c, 512, 12)) { const t = document.createElement('div'); setTimeout(() => done(null, t), 0); return t; }   // open sea: Landgate's flight strips don't match each other
      return L.TileLayer.prototype.createTile.call(this, c, done);
    },
    getTileUrl(c) {
      const nw = this._map.unproject([c.x * 512, c.y * 512], c.z), se = this._map.unproject([(c.x + 1) * 512, (c.y + 1) * 512], c.z);
      const a = L.CRS.EPSG3857.project(nw), b = L.CRS.EPSG3857.project(se);
      const px = HIDPI && c.z >= 14 ? 1024 : 512;   // sharp on phone screens close in (shown at 512 CSS px)
      return `https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Locate/MapServer/export?bbox=${a.x.toFixed(1)},${b.y.toFixed(1)},${b.x.toFixed(1)},${a.y.toFixed(1)}&bboxSR=3857&imageSR=3857&size=${px},${px}&format=jpg&transparent=false&f=image`;
    }
  });
  overlays.aerialHD = new Aerial('', { tileSize: 512, minZoom: 12, maxZoom: 21, maxNativeZoom: 20, zIndex: 2, keepBuffer: 1, updateWhenZooming: false,
    bounds: [[-35.6, 112.9], [-13.6, 129.1]], attribution: 'Aerial photos © <a href="https://www.landgate.wa.gov.au">Landgate</a> (WA Government, SLIP)' });
  overlays.aerial = new Aerial('', { tileSize: 512, minZoom: 15, maxZoom: 21, maxNativeZoom: 20, zIndex: 2, keepBuffer: 1, updateWhenZooming: false,
    bounds: [[-35.6, 112.9], [-13.6, 129.1]], attribution: 'Aerial photos © <a href="https://www.landgate.wa.gov.au">Landgate</a> (WA Government, SLIP)' });
  baseLayers.street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 19, maxZoom: 21, detectRetina: HIDPI, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  });

  map.createPane('underwater'); map.getPane('underwater').style.zIndex = 350;
  map.createPane('depthPane'); map.getPane('depthPane').style.zIndex = 360;   // above seabed habitat
  map.createPane('clarity'); map.getPane('clarity').style.zIndex = 370; map.getPane('clarity').style.pointerEvents = 'none';
  overlays.depth = L.tileLayer.wms('https://wms.gebco.net/mapserv?', {
    layers: 'GEBCO_LATEST', format: 'image/png', transparent: true, opacity: 0.55, pane: 'underwater', maxZoom: 10,
    attribution: 'Depth: <a href="https://www.gebco.net">GEBCO Compilation Group</a>'
  });
  // detailed nearshore depth (Transport WA surveys) from zoom 11; GEBCO above covers the zoomed-out view
  overlays.depthDetail = makeDepthLayer(L);
  // quick feedback while depth tiles load, and a hint when zoomed out too far for survey detail
  overlays.depthDetail.on('loading', () => { if (map.getZoom() >= 11) toast('Loading water depth…', 4000); });
  overlays.depthDetail.on('load', () => { const t = document.getElementById('toast'); if (t.textContent.startsWith('Loading water depth')) t.hidden = true; });
  loadDepthIndex();
  // Seabed habitat: tiles pre-rendered from Seamap Australia (pipeline/fetch_habitat.py) and served from this site —
  // fast, and only tiles that actually contain mapped habitat are requested.
  // Both read an index.json so only tiles that exist are requested. The estimate layer (pipeline/fetch_nearshore_habitat.py)
  // fills Seamap's gaps within ~1 km of the shore from the satellite photo, drawn dotted.
  const idxLayer = (dir, opts) => {
    let idx = null;
    const ready = fetch(`${dir}/index.json`).then(r => r.json()).then(j => { idx = new Set(Object.entries(j.tiles).flatMap(([z, v]) => v.map(k => `${z}/${k}`))); }).catch(() => { idx = new Set(); });
    const T = L.TileLayer.extend({
      createTile(c, done) {
        const img = document.createElement('img');
        img.alt = ''; img.setAttribute('role', 'presentation');
        ready.then(() => {
          if (!idx.has(`${c.z}/${c.x}/${c.y}`)) { done(null, img); return; }
          img.onload = () => done(null, img); img.onerror = () => done(null, img);
          img.src = `${dir}/${c.z}/${c.x}/${c.y}.png`;
        });
        return img;
      }
    });
    return new T('', opts);
  };
  overlays.habitat = idxLayer('data/habitat', { minNativeZoom: 8, maxNativeZoom: 13, minZoom: 7, maxZoom: 21, opacity: 0.7, pane: 'underwater', keepBuffer: 3,
    attribution: 'Habitat: <a href="https://seamapaustralia.org">Seamap Australia</a> (UTAS, CC BY 4.0)' });
  overlays.habitatEst = idxLayer('data/habitat-est', { minNativeZoom: 13, maxNativeZoom: 14, minZoom: 12, maxZoom: 21, opacity: 0.85, pane: 'underwater', keepBuffer: 2,
    attribution: 'Nearshore habitat estimate from <a href="https://cloudless.eox.at">EOxCloudless 2024</a> (CC BY-NC-SA)' });

  map.attributionControl.addAttribution('Forecasts: <a href="https://open-meteo.com/">Open-Meteo</a>');
  // Every official zone is drawn (tap inside one for its exact rules):
  //  red = no fishing · orange dashed = special rules · green dashed = spearfishing allowed area (Marmion)
  //  blue dashed = marine park edge · purple dotted = gear or species rules (lobster pots, wire trace, closures)
  // Zones are styled for what you're doing (Fishing or Spear): where it's NOT allowed the area is red, hatched, with a
  // solid edge; a soft yellow band runs ~100 m either side of that edge ("stay clear — the line isn't marked on the water").
  // Zones that only ban the other activity are a thin dashed outline.
  zoneHalo = L.geoJSON(null, { interactive: false, style: zoneHaloStyle }).addTo(map);
  zoneLayer = L.geoJSON(null, { interactive: false, style: zoneStyle }).addTo(map);
  map.on('zoomend', () => syncClarity(viewOn()));
  onTimeChange(() => { if (viewOn().clarity) syncClarity(viewOn()); });   // clarity estimate follows the time bar   // swap the clarity picture for the shoreline-cut version at zoom 11
  let zoneZ = null;
  map.on('zoomend', () => { if (zonesDrawn) { zoneHalo.setStyle(zoneHaloStyle); const z = map.getZoom(), band = spearClean() ? z : z >= 12; if (band !== zoneZ) { zoneZ = band; zoneLayer.setStyle(zoneStyle); } } });
  zoneLabels = L.layerGroup().addTo(map);
  amenityLayer = L.layerGroup().addTo(map);
  poolLayer = L.layerGroup().addTo(map);
  // rock-pool pins only from zoom 11 in: zoomed out they pile up around Perth
  const poolZoom = () => { const show = map.getZoom() >= 11; if (show && !map.hasLayer(poolLayer)) map.addLayer(poolLayer); if (!show && map.hasLayer(poolLayer)) map.removeLayer(poolLayer); };
  map.on('zoomend', poolZoom); poolZoom();
  initCoastMap(map);
  window.__wafiMap = map; // handy for debugging in the browser console
  markerLayer = L.layerGroup().addTo(map);

  applyLayers();
  buildControls();
  buildSearch(); buildHelp();
  buildSpeciesPicker();
  buildLegend();
  refreshMap();
  // One debounced redraw after the map stops moving (was: a full rebuild on every move event)
  let t = null;
  map.on('moveend', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const c = map.getCenter(); store.set('mapView', { lat: +c.lat.toFixed(5), lng: +c.lng.toFixed(5), z: map.getZoom() });
      renderAmenities();
      if (state.osmSpots.length) refreshMap(); else import('./legalline.js').then(m => m.drawLegalLine(map));
    }, 180);
  });
  // the map must re-measure itself whenever its box changes (rotation, address bar, keyboard, tabs)
  if ('ResizeObserver' in window) new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(document.getElementById('map'));
}

// Geraldton → Esperance coverage
const COAST_BOUNDS = [[-35.3, 114.0], [-28.6, 122.3]];   // Geraldton to Esperance

// ---- Floating controls: zoom, my location, whole coast, layers, previous view ----------
let prevView = null, meMarker = null, meCircle = null;
function rememberView() {
  const c = map.getCenter(); prevView = { c, z: map.getZoom() };
  const b = document.getElementById('back-view'); b.hidden = false;
  clearTimeout(b._t); b._t = setTimeout(() => { b.hidden = true; }, 15000);
}
export function toast(msg, ms = 3500) {
  const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(t._t); t._t = setTimeout(() => { t.hidden = true; }, ms);
}
function buildControls() {
  const L = window.L;
  document.getElementById('zoom-in').addEventListener('click', () => map.zoomIn(1));
  const north = document.getElementById('north-btn');
  if (north && map.setBearing) {
    const showNorth = () => { const b = map.getBearing(); north.hidden = Math.abs(b) < 0.5; north.firstElementChild.style.transform = `rotate(${b}deg)`; };
    map.on('rotate', showNorth); showNorth();
    north.addEventListener('click', () => map.setBearing(0));
  }
  document.getElementById('zoom-out').addEventListener('click', () => map.zoomOut(1));
  document.getElementById('home-btn').addEventListener('click', () => { rememberView(); map.flyToBounds(COAST_BOUNDS, { duration: 0.8 }); });
  document.getElementById('back-view').addEventListener('click', e => {
    if (!prevView) return;
    const here = { c: map.getCenter(), z: map.getZoom() };
    map.flyTo(prevView.c, prevView.z, { duration: 0.7 }); prevView = here;
  });
  document.getElementById('locate-btn').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('Location is not available on this device.');
    toast('Finding your location…', 8000);
    navigator.geolocation.getCurrentPosition(pos => {
      const ll = [pos.coords.latitude, pos.coords.longitude];
      rememberView();
      meMarker?.remove(); meCircle?.remove();
      meCircle = L.circle(ll, { radius: pos.coords.accuracy, color: '#4fd1ff', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
      meMarker = L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'me-pin', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map);
      map.flyTo(ll, Math.max(map.getZoom(), 13), { duration: 0.8 });
      document.getElementById('toast').hidden = true;
    }, err => toast(err.code === 1 ? 'Location permission was declined — you can allow it in your browser settings.' : 'Could not find your location right now.'),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
  document.getElementById('layers-btn').addEventListener('click', openLayersSheet);
  document.getElementById('top-chip')?.addEventListener('click', openTopSheet);
  // time: one button in the bottom row; the slider, play and day buttons open above it on phones
  const tbtn = document.getElementById('time-btn'), wrapEl = document.getElementById('map-wrap');
  tbtn?.addEventListener('click', () => { const on = !wrapEl.classList.contains('time-open'); wrapEl.classList.toggle('time-open', on); tbtn.setAttribute('aria-expanded', String(on)); });
  // time buttons inside cards (‹ 1 h · Now · 1 h › · Best time): move the same time bar the map uses
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-tstep], [data-tjump]'); if (!b || b.disabled) return;
    const now = Math.floor(Date.now() / 3600e3) * 3600e3, cur = selectedTime();
    const t = b.dataset.tjump ? +b.dataset.tjump : b.dataset.tstep === 'now' ? now : cur + (+b.dataset.tstep) * 3600e3;
    setSelectedTime(Math.max(now, t));
  });
  // "Log what you see here" in a tap report: hand the exact point (and the chosen hour) to the diary
  document.addEventListener('click', e => {
    if (!e.target.closest('[data-log-here]')) return;
    const r = document.querySelector('[data-route-ll]'), loc = state.tapLoc;
    if (!r || !loc) return;
    const [lat, lng] = r.dataset.routeLl.split(',').map(Number);
    setDraft({ point: { lat, lng, name: r.dataset.routeName || 'Tapped point', loc }, act: state.activity, t: selectedTime() });
  });
  // any "Directions" button elsewhere (tap report, Pipis, Live): data-route-ll="lat,lng" data-route-name="…"
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-route-ll]'); if (!b) return;
    e.preventDefault();
    const [lat, lng] = b.dataset.routeLl.split(',').map(Number);
    if (!(location.hash || '#/map').startsWith('#/map')) location.hash = '#/map';
    setTimeout(() => import('./directions.js').then(m => m.openDirections({ lat, lng, name: b.dataset.routeName || 'here' })), 150);
  });
}

// ---- LAYERS panel: big labelled tiles for the common choices, the full list (every layer) under "All layers" ----------
const IC = {
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  waves: '<path d="M2 9c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 15c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  current: '<path d="M3 7h13l-3-3M3 7h13l-3 3M21 17H8l3-3M21 17H8l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  temp: '<path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0V4Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="17" r="1.6" fill="currentColor"/>',
  buoy: '<path d="M12 3v4M8 21l1.5-10h5L16 21M7 21h10M9 11h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="8" r="1.5" fill="currentColor"/>',
  weather: '<path d="M7 17a4 4 0 1 1 1-7.9A5 5 0 0 1 18 10a3.5 3.5 0 0 1-.5 7H7Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  spots: '<path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="11" r="2" fill="currentColor"/>',
  coast: '<path d="M4 20c1-4 4-5 6-9s1-6 4-7M14 20c1-2 3-3 6-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  zones: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="m9 12 2 2 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  clarity: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/>',
  depth: '<path d="M12 3v14M7 12l5 5 5-5M4 21h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  seabed: '<path d="M3 20h18M6 20c0-4 1-7 0-11M10 20c0-3 2-5 1-9M15 20c0-5 2-7 1-12M19 20c0-3-1-5 0-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  shark: '<path d="M2 16c4 0 6-2 9-9 1 4 3 7 11 9-6 1-13 1-20 0Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
};
const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg>`;
// tiles: one tap switches a whole feature (e.g. "Wind" = streaks + km/h labels); every single layer stays in "All layers"
const TILES = {
  conditions: [
    { k: 'wind', name: 'Wind', sub: 'Streaks + km/h', ids: ['windFlow', 'wind'] },
    { k: 'waves', name: 'Waves', sub: 'Swell + height', ids: ['swellFlow', 'waves'] },
    { k: 'current', name: 'Currents', sub: 'Water flow', ids: ['currentFlow'] },
    { k: 'temp', name: 'Sea temp', sub: '°C by the coast', ids: ['sst'] },
    { k: 'buoy', name: 'Wave buoys', sub: 'Measured now', ids: ['buoys'] },
    { k: 'weather', name: 'Weather only', sub: 'Hides spots', view: 'weather' }
  ],
  fishing: [
    { k: 'spots', name: 'Spots & scores', sub: 'Tap a pin', ids: ['spots'] },
    { k: 'coast', name: 'Coast colour', sub: 'Conditions', ids: ['coast'] },
    { k: 'zones', name: 'Rules & zones', sub: 'Parks, closures', ids: ['zones'] }
  ],
  water: [
    { k: 'clarity', name: 'Water clarity', sub: 'Satellite', ids: ['clarity'] },
    { k: 'depth', name: 'Depth', sub: 'Colour bands', ids: ['depth'] },
    { k: 'seabed', name: 'Seabed', sub: 'Reef, weed, sand', ids: ['habitat'] },
    { k: 'shark', name: 'Shark history', sub: 'Past incidents', ids: ['incidents'] }
  ]
};
const BASE_NAMES = { satellite: ['Satellite', 'sw-satellite'], esri: ['Satellite HD', 'sw-esri'], street: ['Street', 'sw-street'] };

function openLayersSheet() {
  const btn = document.getElementById('layers-btn');
  dismissLayersHint();
  const tileOn = t => t.view ? isWeatherView() : t.ids.some(id => viewOn()[id]);
  const tile = (t, wx) => {
    const off = wx && !t.view;   // the Weather-only view picks its own layers
    return `<button class="ly-tile" data-tile="${t.k}" aria-pressed="${tileOn(t)}" ${off ? 'disabled' : ''}>
      <span class="ly-ic">${svg(t.k)}</span><span class="ly-check" aria-hidden="true">✓</span>
      <span class="ly-name">${t.name}</span><span class="ly-sub">${t.sub}</span></button>`;
  };
  const draw = () => {
    const on = layerOn(), wx = isWeatherView();
    const sp = state.targetSpecies && speciesList().find(x => x.id === state.targetSpecies);
    const aerialRow = on.base === 'satellite' && LAYERS.some(l => l.id === 'aerial')
      ? `<div class="ly-row"><div class="grow"><b>Sharp aerial photos</b><small>WA Government photos once you zoom in</small></div>
          <button class="switch" role="switch" data-layer-switch="aerial" aria-checked="${!!on.aerial}" aria-label="Sharp aerial photos when zoomed in"></button></div>` : '';
    const groups = [...new Set(LAYERS.map(l => l.group))];
    return `<div class="ly">
      <section class="ly-sec"><h3 class="eyebrow">Map style</h3>
        <div class="ly-grid" role="radiogroup" aria-label="Map style">${BASES.map(b => `<button class="ly-tile ly-base" role="radio" data-base="${b.id}" aria-checked="${on.base === b.id}">
          <span class="ly-swatch ${BASE_NAMES[b.id][1]}" aria-hidden="true"></span><span class="ly-check" aria-hidden="true">✓</span><span class="ly-name">${BASE_NAMES[b.id][0]}</span></button>`).join('')}</div>
        ${aerialRow}
      </section>
      <section class="ly-sec"><h3 class="eyebrow">Conditions</h3>
        <div class="ly-grid">${TILES.conditions.map(t => tile(t, wx)).join('')}</div>
        ${wx ? '<p class="ly-note" style="margin-top:8px">Weather only: wind, swell, buoys and sea temperature. Tap <b>Weather only</b> again, or Fishing / Spearfishing under the search box, to get spots back.</p>' : ''}
      </section>
      <section class="ly-sec"><h3 class="eyebrow">${state.activity === 'spear' ? 'Spearfishing' : 'Fishing'}</h3>
        <div class="ly-grid">${TILES.fishing.map(t => tile(t, wx)).join('')}</div>
        <button class="ly-species ${sp ? 'on' : ''}" data-act="species" style="margin-top:8px" ${wx ? 'disabled' : ''}><span aria-hidden="true" style="font-size:1.3rem">🎯</span>
          <span class="grow"><b>${sp ? esc(sp.name) : 'Target species'}</b><small>${sp ? 'Only spots where it’s likely now · tap to change' : 'All species — tap to pick one'}</small></span><span class="go" aria-hidden="true">›</span></button>
      </section>
      <section class="ly-sec"><h3 class="eyebrow">Under the water & safety</h3><p class="ly-note" style="margin:0 0 6px">Seabed, depth and clarity colour the water — one at a time, so the colours stay readable.</p>
        <div class="ly-grid two">${TILES.water.map(t => tile(t, wx)).join('')}</div>
      </section>
      <section class="ly-sec"><h3 class="eyebrow">Getting there</h3>
        <div class="ly-row"><span aria-hidden="true" style="font-size:1.3rem">🚗</span><div class="grow"><b>Road surface (2WD)</b><small>White sealed · brown gravel · purple sand/4WD only · dashed = not recorded</small></div>
          <button class="switch" role="switch" data-layer-switch="roads" aria-checked="${!!on.roads}" aria-label="Road surface (2WD)" ${wx ? 'disabled' : ''}></button></div>
      </section>
      <details class="ly-more"><summary>Facilities — bait, servos, toilets, food, parking</summary><div class="body">
        ${LAYERS.filter(l => l.group === 'Facilities').map(l => `<div class="ly-row"><span class="am am-${l.id}" aria-hidden="true">${AMENITY_TYPES[l.id]?.short || ''}</span>
          <div class="grow"><b>${l.label}</b>${l.note ? `<small>${l.note}</small>` : ''}</div>
          <button class="switch" role="switch" data-layer-switch="${l.id}" aria-checked="${!!on[l.id]}" aria-label="${l.label}" ${wx ? 'disabled' : ''}></button></div>`).join('')}
      </div></details>
      <details class="ly-more"><summary>Map key — what the colours mean</summary><div class="body"><div class="legend">${document.getElementById('legend')?.innerHTML || ''}</div></div></details>
      <details class="ly-more"><summary>All layers, one by one</summary><div class="body">
        ${groups.map(g => `<h3 class="eyebrow" style="margin:10px 0 2px">${g}</h3>${LAYERS.filter(l => l.group === g).map(l => `
          <label class="tog"><input type="checkbox" data-layer="${l.id}" ${(l.id === 'currentFlow' ? viewOn()[l.id] : on[l.id]) ? 'checked' : ''} ${wx ? 'disabled' : ''}>
            <span><span class="tog-l">${l.label}</span>${l.note ? `<small>${l.note}</small>` : ''}</span></label>`).join('')}`).join('')}
      </div></details>
      <div class="ly-foot">
        <button class="btn" data-act="windy">Animated wind & waves (Windy)</button>
        <button class="btn ghost" data-act="mytabs">📌 My species tabs</button>
        <button class="btn ghost" data-act="guide">How to use</button>
        <button class="btn ghost" data-act="reset">Reset layers</button>
      </div>
      <p class="ly-credits small muted">Map &amp; data: ${map.attributionControl?.getContainer()?.innerHTML || ''}</p></div>`;
  };
  const body = openSheet(draw(), { title: 'Layers', state: 'half', onClose: () => btn?.setAttribute('aria-expanded', 'false') });
  btn?.setAttribute('aria-expanded', 'true');
  const redraw = () => {   // keep open sections and the scroll position
    const open = [...body.querySelectorAll('details')].map(d => d.open), top = body.scrollTop;
    body.innerHTML = draw();
    body.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
    body.scrollTop = top;
  };
  const apply = () => { applyLayers(); refreshMap(); redraw(); };
  body.onchange = e => {
    if (!e.target.dataset.layer) return;
    setLayer(e.target.dataset.layer, e.target.checked); apply();
  };
  body.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.base) { setLayer('base', b.dataset.base); applyLayers(); redraw(); body.querySelector(`[data-base="${b.dataset.base}"]`)?.classList.add('just'); return; }
    if (b.dataset.layerSwitch) { setLayer(b.dataset.layerSwitch, b.getAttribute('aria-checked') !== 'true'); apply(); return; }
    if (b.dataset.tile) {
      const t = Object.values(TILES).flat().find(x => x.k === b.dataset.tile);
      if (t.view) { state.mapView = isWeatherView() ? 'spots' : 'weather'; syncToggles(); rerender(); redraw(); return; }
      const v = !tileOn(t);
      setLayers(Object.fromEntries(t.ids.map(id => [id, v])));
      apply(); body.querySelector(`[data-tile="${t.k}"]`)?.classList.add('just'); return;
    }
    if (b.dataset.act === 'species') { document.getElementById('species-btn').click(); return; }
    if (b.dataset.act === 'guide') { openGuide(); return; }
    if (b.dataset.act === 'mytabs') { import('./pins.js').then(m => m.openAddSheet()); return; }
    if (b.dataset.act === 'reset') { store.set('layers', {}); apply(); toast('Layers reset to the defaults.'); return; }
    if (b.dataset.act === 'windy') { closeSheet(); openWindy(); }
  };
}

// ---- "★ Best now" chip (top of the map) and its list -------------------------------------------------------
const whenWord = () => { const t = selectedTime(), now = Math.floor(Date.now() / 3600e3) * 3600e3; return Math.abs(t - now) < 3600e3 ? 'now' : fmtDateTime(t); };
function topWhat() {
  const sp = state.targetSpecies && speciesList().find(s => s.id === state.targetSpecies);
  return sp ? sp.name : state.activity === 'spear' ? 'spearfishing' : 'fishing';
}
function renderTopChip() {
  const el = document.getElementById('top-chip'); if (!el) return;
  const ts = state.topSpots || {}, on = viewOn();
  if (isWeatherView() || !on.spots) { el.hidden = true; return; }
  let txt;
  if (ts.zoomedOut) { const b = bestStretches(); txt = b.length ? `<b>★ Best ${esc(topWhat())} ${esc(whenWord())}</b> near ${esc(b[0].p.near || 'here')} · ${b[0].r.score}` : null; }
  else { const t = ts.list?.[0]; txt = t ? `<b>★ Best ${esc(topWhat())} ${esc(whenWord())}</b> ${esc(t.loc.name)} · ${t.hr.score}` : !ts.inView ? null : `No good ${esc(topWhat())} spots here ${esc(whenWord())} — try another time`; }
  el.hidden = !txt; if (!txt) return;
  el.innerHTML = `<span class="tc-txt">${txt}</span><span class="x" aria-hidden="true">›</span>`;
}
function openTopSheet() {
  const ts = state.topSpots || {};
  if (ts.zoomedOut) {
    const b = bestStretches();
    const body = openSheet(`<p class="lede small" style="margin:0 0 10px">The best stretches of coast for ${esc(topWhat())} ${esc(whenWord())}. Zoom in on one to see its best spots, numbered 1–3 on the map.</p>
      <ol class="top-list">${b.map(({ p, r }, i) => `<li><button class="top-row" data-i="${i}"><span class="top-n">${i + 1}</span><span class="grow"><b>Near ${esc(p.near || 'coast')}</b><small>about 8 km of coast</small></span>${scoreBadge({ band: band(r.score), score: r.score })}</button></li>`).join('')}</ol>`,
      { title: `Best ${topWhat()} ${whenWord()}`, state: 'half' });
    body.onclick = e => { const x = e.target.closest('[data-i]'); if (!x) return; const { p, r } = b[+x.dataset.i]; map.flyTo([p.geometry.coordinates[1], p.geometry.coordinates[0]], 12, { duration: 0.8 }); closeSheet(); };
    return;
  }
  const list = ts.list || [];
  const body = openSheet(`<p class="lede small" style="margin:0 0 10px">${list.length ? `Best ${esc(topWhat())} spots in view ${esc(whenWord())}, best first — they're numbered on the map.` : `No spots in view are good for ${esc(topWhat())} ${esc(whenWord())}.`} Score = conditions (wind, waves, tide, light)${state.targetSpecies ? ' — only spots where the seasonal guide says it\'s likely' : ''}.</p>
    <ol class="top-list">${list.map(({ loc, hr, sp, ev }, i) => `<li class="top-item">
      <button class="top-row" data-open="${esc(loc.id)}"><span class="top-n${i < 3 ? '' : ' dim'}">${i + 1}</span>
        <span class="grow"><b>${esc(loc.name)}</b><small>${esc(TYPE_LABELS[loc.type] ?? loc.type ?? '')}${loc.osm ? ' · not checked on site' : ''}${sp ? ` · ${esc(LEVEL_LABEL[sp.level] || '')}` : ''}</small></span>
        ${scoreBadge({ band: band(hr.score), score: hr.score })}</button>
      <div class="top-acts"><button class="btn primary" data-open="${esc(loc.id)}">Open</button><button class="btn" data-route="${esc(loc.id)}">Directions</button></div></li>`).join('')}</ol>
    <p class="small muted">Not checked on site = position and access from OpenStreetMap — look before you go in.</p>`,
    { title: `Best ${topWhat()} ${whenWord()}`, state: 'half' });
  body.onclick = e => {
    const o = e.target.closest('[data-open]'), r = e.target.closest('[data-route]');
    const id = o?.dataset.open || r?.dataset.route; if (!id) return;
    const loc = list.find(x => x.loc.id === id)?.loc; if (!loc) return;
    if (r) { import('./directions.js').then(m => m.openDirections(loc)); return; }
    map.flyTo([loc.geometry.coordinates[1], loc.geometry.coordinates[0]], Math.max(map.getZoom(), 14), { duration: 0.6 });
    map.once('moveend', () => openSpotSheet(loc));
  };
}

// First visit: point at LAYERS once. Gone for good after it's opened or dismissed.
function dismissLayersHint() {
  document.getElementById('ly-hint')?.remove();
  store.set('layersHintSeen', 1);
}
function showLayersHint(tries = 0) {
  if (store.get('layersHintSeen') || document.getElementById('ly-hint')) return;
  const onMap = (location.hash || '#/map').startsWith('#/map');
  if (!onMap || sheetState() || document.getElementById('ack')?.open) { if (tries < 40) setTimeout(() => showLayersHint(tries + 1), 3000); return; }
  const el = document.createElement('div');
  el.id = 'ly-hint'; el.className = 'ly-hint'; el.setAttribute('role', 'status');
  el.innerHTML = '<b>Tip:</b> tap <b>LAYERS</b> to show wind, waves, water clarity, depth, rules and more. <button aria-label="Close tip">✕</button>';
  el.querySelector('button').addEventListener('click', dismissLayersHint);
  document.getElementById('map-wrap').appendChild(el);
}

// ---- Species picker (top bar) — filters the map without moving it ------------------
const CATS = [['all', 'All'], ['fish', 'Finfish'], ['crab', 'Crabs'], ['lobster', 'Lobster'], ['urchin', 'Urchins'], ['shellfish', 'Shellfish'], ['squid', 'Squid'], ['spear', 'Spearfishing']];
const catOf = t => t.group || (t.id === 'southern_calamari' ? 'squid' : 'fish');
function speciesList() {
  const seen = new Map();
  for (const t of targetsData()?.targets || []) {
    const e = seen.get(t.id) || { id: t.id, name: t.name, acts: new Set(), why: t.why, cat: catOf(t) };
    e.acts.add(t.activity); seen.set(t.id, e);
  }
  return [...seen.values()];
}
function syncSpeciesChip() {
  const id = state.targetSpecies;
  const sp = id && speciesList().find(s => s.id === id);
  document.getElementById('species-label').textContent = sp ? sp.name : 'All species';
  document.getElementById('species-btn').classList.toggle('on', !!sp);
  document.getElementById('species-wrap').hidden = !sp;   // the picker lives in LAYERS; the chip only shows an active filter, with ✕ to clear it
  // a friend's review (19 Dec): "find a place by species" wasn't obvious — the picker was only in LAYERS
  const ff = document.getElementById('find-fish'); if (ff) ff.hidden = !!sp;
}
export function setTargetSpecies(id) {
  if (id !== state.targetSpecies) import('./wheretocatch.js').then(m => m.clearLayer(state.targetSpecies));
  // urchins and lobster are taken snorkelling/diving: switch the map to Spear if the species isn't in the current mode
  const ts = (targetsData()?.targets || []).filter(t => t.id === id);
  if (id && ts.length && !ts.some(t => t.activity === state.activity)) import('./app.js').then(m => m.setActivity(ts[0].activity));
  state.targetSpecies = id || null;
  state.species = id || '';   // the Forecast list follows the same species
  store.set('targetSpecies', state.targetSpecies);
  if (id) store.set('recentSpecies', [id, ...store.get('recentSpecies', []).filter(x => x !== id)].slice(0, 4));
  syncSpeciesChip();
  // filter only — the map view is left exactly where it is. When the map is hidden (picked on Best spots or the Fish
  // tab) it catches up in a spare moment instead of holding up the page.
  const onMap = (location.hash || '#/map').startsWith('#/map');
  if (onMap) refreshMap(); else (window.requestIdleCallback || (f => setTimeout(f, 300)))(() => refreshMap());
}
function buildSpeciesPicker() {
  state.targetSpecies = store.get('targetSpecies', null);
  state.species = state.targetSpecies || '';
  syncSpeciesChip();
  document.getElementById('species-clear').addEventListener('click', () => { setTargetSpecies(null); toast('Showing all species.'); });
  document.getElementById('find-fish')?.addEventListener('click', () => document.getElementById('species-btn').click());
  document.getElementById('saved-btn')?.addEventListener('click', () => import('./saved.js').then(m => m.openSavedSheet()));
  import('./saved.js').then(m => m.drawSavedPins());
  document.getElementById('species-btn').addEventListener('click', () => {
    let cat = 'all', q = '';
    const favs = new Set(store.get('favSpecies', []));
    const list = () => {
      const all = speciesList();
      const rec = store.get('recentSpecies', []).map(id => all.find(s => s.id === id)).filter(Boolean);
      const items = all.filter(s => (cat === 'all' || (cat === 'spear' ? s.acts.has('spear') : s.cat === cat)) && (!q || s.name.toLowerCase().includes(q)))
        .sort((a, b) => (favs.has(b.id) - favs.has(a.id)) || a.name.localeCompare(b.name));
      const row = s => `<li class="sp-row ${state.targetSpecies === s.id ? 'on' : ''}"><button class="sp-pick" data-id="${s.id}"><span class="sp-thumb" data-sci="${s.id}" aria-hidden="true"></span><span><strong>${esc(s.name)}</strong><small>${esc(s.why || '')}</small></span></button>
        <button class="sp-star" data-star="${s.id}" aria-pressed="${favs.has(s.id)}" aria-label="${favs.has(s.id) ? 'Remove from' : 'Add to'} favourite species">${favs.has(s.id) ? '★' : '☆'}</button></li>`;
      return `${rec.length && !q ? `<div class="chips-row">${rec.map(s => `<button class="chip" data-id="${s.id}">${esc(s.name)}</button>`).join('')}</div>` : ''}
        <ul class="sp-list">${items.map(row).join('') || '<li class="muted small">No match.</li>'}</ul>
        <p class="small muted">The map filter uses the seasonal guide (season, habitat, time of day) and spots named in reports — not catch data. Urchins and lobster are taken by hand when snorkelling or diving, so they show in Spear mode.</p>`;
    };
    const html = `<input id="sp-q" type="search" class="sp-q" placeholder="Search species" aria-label="Search species">
      <div class="chips-row wrap" role="tablist">${CATS.map(([k, l]) => `<button class="chip ${k === cat ? 'on' : ''}" data-cat="${k}">${l}</button>`).join('')}</div>
      ${state.targetSpecies ? `<div class="chips-row"><button class="btn primary" data-rank style="margin:6px 0">📍 Ranked places for ${esc(speciesList().find(s => s.id === state.targetSpecies)?.name || '')}</button><button class="btn ghost" data-clear style="margin:6px 0">✕ Show all species</button></div>` : ''}
      <div id="sp-list">${list()}</div>`;
    const body = openSheet(html, { title: 'Target species', state: 'half' });
    const redraw = () => { body.querySelector('#sp-list').innerHTML = list(); hydrateThumbs(body); };
    hydrateThumbs(body);
    body.querySelector('#sp-q').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); redraw(); });
    body.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.cat) { cat = b.dataset.cat; body.querySelectorAll('[data-cat]').forEach(x => x.classList.toggle('on', x === b)); redraw(); return; }
      if (b.dataset.star) { favs.has(b.dataset.star) ? favs.delete(b.dataset.star) : favs.add(b.dataset.star); store.set('favSpecies', [...favs]); redraw(); return; }
      if (b.hasAttribute('data-clear')) { setTargetSpecies(null); closeSheet(); toast('Showing all species.'); return; }
      if (b.hasAttribute('data-rank')) { const id = state.targetSpecies; closeSheet(); import('./wheretocatch.js').then(m => m.openWhereToCatch(id)); return; }
      if (b.dataset.id) {
        setTargetSpecies(b.dataset.id); closeSheet();
        const n = document.querySelectorAll('.leaflet-marker-pane .mk, .leaflet-marker-pane .sp-dot').length, nm = speciesList().find(s => s.id === b.dataset.id)?.name;
        const c = map.getCenter(), north = c.lat > -31.6;
        toast(n ? `${nm}: ${n} spot${n === 1 ? '' : 's'} where it's likely at this time${state.topSpots?.list?.length ? ' — the numbered ones are the best' : ''}. Zoom in for more.`
          : north ? `${nm}: the seasonal guide only covers Two Rocks to Esperance so far.` : `${nm}: not likely anywhere in view at this time — try dawn or dusk, or zoom out.`);
      }
    };
  });
}
async function hydrateThumbs(root) {
  const { speciesPhoto, speciesGallery } = await import('./wiki.js');
  const sp = state.data?.species?.species || [];
  for (const el of root.querySelectorAll('.sp-thumb:not([data-done])')) {
    el.dataset.done = '1';
    const s = sp.find(x => x.id === el.dataset.sci); if (!s) continue;
    (async () => {
      const src = (await speciesGallery(s.scientific, 1, s.name).catch(() => []))[0]?.src || (await speciesPhoto(s.wiki).catch(() => null))?.src;   // the animal first, not a range map
      if (src) el.style.backgroundImage = `url("${src}")`;
    })();
  }
}

// ---- Spot card (bottom sheet) ------------------------------------------------------
function poolBox(loc, ev) {
  const tp = loc.tidepool; if (!tp) return '';
  const t = selectedTime(), day = tideDay(ev, t);
  const clock = x => new Date(x).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' });
  const head = tp.access === 'snorkel_high' ? '🤿 Reef for snorkelling at high tide' : tp.access === 'swim' ? '🌊 Wave-filled rock pool' : '🪨 Rock pools / reef walk at low tide';
  return `<div class="about-box small"><div class="about-h">${head}</div><p>${esc(tp.note)}</p>
    ${day && tp.access === 'walk' ? `<p><b>Lowest that day:</b> about ${esc(clock(day.minT))} (forecast sea level ${day.min.toFixed(2)} m; high ${day.max.toFixed(2)} m about ${esc(clock(day.maxT))}). WA tides are small, so pools don't drain every day.</p>` : ''}
    ${tp.swell_warning ? '<p class="dl-warn">⚠ Waves surge through these rocks — stay off them in any real swell.</p>' : ''}
    ${tp.pins ? `<p>📍 <b>Pin${tp.pins.length > 1 ? 's' : ''} on the rock:</b> ${tp.pins.map(([a, b]) => `<a href="https://www.google.com/maps/search/?api=1&query=${a},${b}" target="_blank" rel="noopener">${a.toFixed(5)}, ${b.toFixed(5)}</a>`).join(' · ')}<br><span class="muted">${esc(tp.pin_source || '')}</span></p>` : tp.pins_approx ? '<p class="muted">📍 The pin marks the general area: there\'s no seabed survey here to find the exact rock, so look for the rock platform when you arrive.</p>' : ''}
    <p class="muted">Who says so: ${tp.sources.map(x => x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>` : esc(x.source)).join(' · ')}. Wear shoes and don't trample the reef; taking anything still follows the rules below.</p>
    <button class="btn ghost small pool-hide" type="button" data-pools-off>Hide rock pool pins on the map</button></div>`;
}

export function openSpotSheet(loc, { back = null } = {}) {
  state.selectedId = loc.id;
  const fav = store.favourites().has(loc.id);
  const [lng, lat] = loc.geometry.coordinates;
  // the parts that change with the time slider
  const parts = () => {
    const ev = evalFor(loc), hr = hourRow(ev), t = selectedTime();
    const ls = legalStatus(state.data.zones, loc, state.activity, { t });
    const tg = ls.state === 'blocked' || ev.applicable === false ? [] : likelyTargets(loc, hr?.hour, state.activity, { max: 3, zones: state.data.zones }).filter(x => x.level === 'good' || x.level === 'possible');
    const v = verdict(ev, hr, ls, state.activity, t, warningsAt(state.bomWarn, lat, lng, t));
    const warnBox = warningHTML(state.bomWarn, lat, lng, t);
    const score = verdictBlock(v, hr && !hr.blocked ? hr.score : null);   // shown in the sticky top of the card, with the time bar
    const top = `${warnBox}
      ${cardMeta([REGIONS[loc.region]?.name ?? loc.region ?? '', TYPE_LABELS[loc.type] ?? loc.type, state.activity === 'spear' ? 'Spearfishing' : 'Fishing'], t, ev.applicable === false ? null : ev.best)}
      ${ev.applicable === false ? '' : factsRow(hr?.hour, loc, tideTurns(ev, t), t)}
      ${whereHTML(lat, lng)}`;
    const when = ev.applicable === false ? '<p class="small muted">Not rated for this activity.</p>' : `${hourStrip(ev, t)}
      ${ls.state === 'blocked' ? '' : `<p class="small">${bestTimeText(ev, t)}</p>`}`;
    const fish = tg.length ? `<ul class="cd-list">${tg.map(x => `<li>${icon('fish')}<b>${esc(x.name)}</b><span class="muted small">${esc(x.level === 'good' ? 'good chance' : 'possible')}</span></li>`).join('')}</ul><p class="small muted">From the seasonal guide for this area, habitat and time of day.</p>`
      : '<p class="small muted">No species stand out for this spot at this time.</p>';
    const half = plainify(`${ev.applicable === false ? '' : fourChecks(loc, ev, hr, state.data.zones, state.activity)}`);
    const sum = conditionSummary(loc, hr?.hour ? hr : hourRow(evalFor(loc, state.activity === 'spear' ? 'shore' : 'spear')));   // a shore-only spot still gets the summary
    return { score: plainify(score), top: plainify(top), when, fish, half, sum, pool: poolBox(loc, ev), rules: legalHTML(ls), strip: legalStrip(ls), hr };
  };
  const p0 = parts();
  const html = `${back ? `<button class="btn ghost back-btn" data-act="back">${esc(back.label)}</button>` : ''}
    <div class="card-sticky"><div data-score>${p0.score}</div><div class="card-tb-slot"></div></div>
    ${cardActions([actBtn('route', 'Directions', 'data-act="route"', true), actBtn('bookmark', fav ? 'Saved' : 'Save', `data-act="fav" aria-pressed="${fav}"`),
      `<a class="cd-btn" href="#/diary" data-act="log">${icon('notebook')}<span>Log</span></a>`, `<a class="cd-btn" href="#/measure">${icon('ruler')}<span>Measure</span></a>`])}
    <div class="rules-top"><div data-strip>${p0.strip}</div></div>
    ${cardSection('scale', 'Rules — full detail', `<div data-rules>${p0.rules}</div>`)}
    <div class="spot-sum"><div data-top>${p0.top}</div></div>
    ${cardSection('check', 'Conditions — why it\'s a good or bad time', `<div data-sum>${p0.sum}</div>`, { open: true })}
    ${p0.pool ? `<details class="cd-sec" open><summary><span aria-hidden="true" class="pool-sum-ic">🪨</span><span>Rock pools here</span>${icon('chevron', 'cd-chev')}</summary><div class="cd-body" data-pool>${p0.pool}</div></details>` : ''}
    ${cardSection('clock', 'When to go', `<div data-when>${p0.when}</div>`)}
    ${cardSection('fish', 'Fish likely here', `<div data-fish>${p0.fish}</div>`)}
    ${cardSection('check', 'Why this answer', `<div data-half>${p0.half}</div>`)}
    ${loc.estuary ? '' : cardSection('tide', 'Tide — slide to any time', tideScrubHTML(evalFor(loc), loc.id, selectedTime()) || '<p class="small muted">No tide forecast for this spot.</p>')}
    ${cardSection('depth', 'Depth &amp; tide', '<div id="spot-depth"><p class="dl-foot">Checking the depth…</p></div>')}
    ${cardSection('list', 'Full forecast &amp; spot details', '<div data-full><p class="dl-foot">Loading…</p></div>', { id: 'sec-full' })}
    `;
  const body = openSheet(html, {
    title: loc.name, state: 'half', onBack: back?.fn || null,
    onClose: () => { undock(); state.selectedId = null; sheetRefresher = null; markSelected(); back?.onClose?.(); }
  });
  const undock = dockInCard(body.querySelector('.card-tb-slot'));
  body.querySelector('#sec-full')?.addEventListener('toggle', e => {
    const box = body.querySelector('[data-full]');
    if (e.target.open && box && !box.dataset.done) { box.dataset.done = '1'; box.innerHTML = ''; renderLocation(box, loc.id); }
  });
  sheetRefresher = () => {
    const p = parts();
    for (const [k, v] of [['score', p.score], ['strip', p.strip], ['top', p.top], ['when', p.when], ['fish', p.fish], ['half', p.half], ['sum', p.sum], ['pool', p.pool], ['rules', p.rules]]) { const el = body.querySelector(`[data-${k}]`); if (el) el.innerHTML = v; }
  };
  body.onclick = e => {
    const c = e.target.closest('[data-t]');
    if (c) { setSelectedTime(+c.dataset.t); return; }
    if (e.target.closest('[data-act="log"]')) { setDraft({ loc: loc.id, act: state.activity, t: selectedTime() }); return; }
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'back' && back) { back.fn(); return; }
    if (b.dataset.act === 'route') { import('./directions.js').then(m => m.openDirections(loc)); return; }
    if (b.dataset.act === 'fav') { const on = store.toggleFavourite(loc.id); b.querySelector('span').textContent = on ? 'Saved' : 'Save'; b.setAttribute('aria-pressed', String(on)); }
  };
  // depth ~60 m out from the spot (the pin itself sits on the shoreline)
  const off = loc.estuary ? { lat, lng } : (offshorePoint(lat, lng, 0.06) || { lat, lng });
  const depthP = depthAt(off.lat, off.lng);
  // redrawn when the time slider moves, so the depth follows the tide
  const fillDepth = () => depthP.then(d => {
    if (d && !d.coarse && Number.isFinite(d.value)) setTideBed(body, d.value);
    const el = body.querySelector('#spot-depth'); if (!el) return;
    const ev = evalFor(loc), t = selectedTime();
    const tc = measuredTide(lat, lng), sl = hourRow(ev)?.hour?.sea_level;
    el.innerHTML = depthRows(d, sl != null && tc && tc.ageH < 6 && Math.abs(tc.offset) >= 0.05 ? sl + tc.offset : sl, tc, loc.estuary ? 'Depth here' : 'Depth 60 m out', null, tideDay(ev, t));
  });
  fillDepth();
  const refresh0 = sheetRefresher;
  sheetRefresher = () => { refresh0?.(); fillDepth(); };
  markSelected();
  // keep the chosen spot visible above the sheet without changing the zoom
  const pt = map.latLngToContainerPoint([lat, lng]), h = map.getSize().y;
  if (pt.y > h * 0.62) map.panBy([0, pt.y - h * 0.4], { animate: true });
}
const tick = (cls, label, val) => `<div class="tick t-${cls}"><span>${label}</span><b>${cls === 'yes' ? '✓' : cls === 'no' ? '✗' : cls === 'care' ? '⚠' : '?'} ${esc(val)}</b></div>`;
export function setSheetRefresher(fn) { sheetRefresher = fn; }
function markSelected() {
  document.querySelectorAll('.leaflet-marker-pane .mk-wrap').forEach(w => w.classList.toggle('selected', w.dataset.loc === state.selectedId));
}

const spearStatusCache = new Map();   // OSM spot id|Perth day -> ok/care/ban (zones don't change within a day)
function spearDot({ loc, ev, st, dim, rank }) {
  const L = window.L, [lng, lat] = loc.geometry.coordinates;
  const label = { ok: 'spearfishing allowed', care: 'check the rules first', ban: 'no spearfishing' }[st];
  const m = L.marker([lat, lng], { locId: loc.id, keyboard: true, zIndexOffset: 1000, title: `${loc.name}: ${label}${dim ? ' — not safe / dark at this time' : ''}`, alt: loc.name,
    icon: L.divIcon({ className: `${loc.osm ? 'mk-wrap osm' : 'mk-wrap'}${rank ? ` top top-${rank}` : ''}`, html: `<div class="sp-dot st-${st}${dim ? ' dim' : ''}" aria-hidden="true"></div>${rank ? `<span class="mk-rank" aria-hidden="true">${rank}</span>` : ''}`, iconSize: [22, 22], iconAnchor: [11, 11] }) });
  m.on('click', () => openSpotSheet(loc));
  m.on('add', () => { const el = m.getElement(); if (el) { el.dataset.loc = loc.id; el.classList.toggle('selected', loc.id === state.selectedId); } });
  return m;
}

function applyLayers() {
  const on = viewOn();
  // Satellite = Sentinel-2, plus Landgate aerial photos from zoom 12 when "Sharp aerial photos" is on
  // Offline mode: Satellite HD (Esri) and Street can't be saved, so the saved Sentinel-2 satellite map is used
  const base = store.get('offlineMode') ? 'satellite' : baseLayers[on.base] ? on.base : 'satellite';
  for (const [id, layer] of Object.entries(baseLayers)) {
    if (id === base) { if (!map.hasLayer(layer)) layer.addTo(map); } else map.removeLayer(layer);
  }
  document.getElementById('map').classList.toggle('osm-dark', base === 'street');
  map.removeLayer(overlays.aerial);
  if (base === 'satellite' && on.aerial && !lite()) { if (!map.hasLayer(overlays.aerialHD)) overlays.aerialHD.addTo(map); } else map.removeLayer(overlays.aerialHD);
  syncClarity(on);
  if (on.habitat) overlays.habitatEst.addTo(map); else map.removeLayer(overlays.habitatEst);
  for (const id of ['depth', 'habitat']) {
    if (on[id]) overlays[id].addTo(map); else map.removeLayer(overlays[id]);
  }
  if (on.depth) overlays.depthDetail.addTo(map); else map.removeLayer(overlays.depthDetail);
  document.getElementById('habitat-legend').hidden = !on.habitat;
  if (on.clarity && state.clarity && !lite()) clarityLegend(true);
  if (on.roads || roadsOn) import('./roads.js').then(m => { roadsOn = !!on.roads; m.syncRoads(map, roadsOn); }).catch(() => {});
  renderAmenities();
}
let roadsOn = false;

export function showMap(show) {
  document.getElementById('map-wrap').hidden = !show;
  if (show && map) setTimeout(() => map.invalidateSize(), 0);
}


export function hourRow(ev) {
  if (!ev?.hourly) return null;
  const t = selectedTime();
  return ev.hourly.find(h => h.t === t) ?? null;
}
function timeLabel() {
  const t = selectedTime();
  return t === Math.floor(Date.now() / 3600e3) * 3600e3 ? 'Now' : fmtDateTime(t);
}

function subLabel(loc, ev, on) {
  const h = ev?.current?.hour;
  if (!h) return '';
  const bits = [];
  if (on.sst) bits.push(h.sst != null ? fmtTemp(h.sst) : 'SST ?');
  return bits.length ? `<span class="mk-sub">${esc(bits.join(' · '))}</span>` : '';
}

let lastView = 'spots';
const scored = new Set(); let scoredGen = '', moreTimer = null;
export function refreshMap() {
  import('./legalline.js').then(m => m.drawLegalLine(map));   // sea urchin legal line along the shore (when picked)
  if (!map) return;
  const L = window.L;
  const on = viewOn();
  renderPools(on);
  updateLegend(on);
  syncClarity(on);
  if (lastView !== (state.mapView || 'spots')) { lastView = state.mapView || 'spots'; renderAmenities(); }
  markerLayer.clearLayers();
  const zoom = map.getZoom();
  const bounds = map.getBounds().pad(0.2);
  // Declutter: checked spots first, then the best-scoring OSM spots; skip a pin that would overlap one
  // already placed (zoom in to see more). Bigger fish = better score, so the best ones win.
  const placed = [];
  const pinsLL = [];   // where pins ended up — the coast labels (arrows, sea temp, best stretch, buoys) keep clear of them
  state.pinsPlaced = pinsLL;
  // Score the OSM spots in view a batch at a time (~40 ms), then let the map breathe and carry on: the first look at a
  // busy area used to freeze the phone for a few seconds while every pin was scored at once.
  const gen = `${state.activity}|${state.species}|${state.coast?.fetchedAt}|${state.cond?.fetchedAt}|${state.bomWarn?.fetched_at || ''}|${state.buoys?.generated_at || ''}`;
  if (gen !== scoredGen) { scoredGen = gen; scored.clear(); }
  const t0 = performance.now();
  let deferred = 0;
  const cand = visibleLocations()
    .filter(loc => !loc.osm || (zoom >= (lite() ? 13 : 12) && bounds.contains([loc.geometry.coordinates[1], loc.geometry.coordinates[0]])))
    .filter(loc => { if (!loc.osm || scored.has(loc.id) || performance.now() - t0 < 40) return true; deferred++; return false; })
    .map(loc => { const ev = evalFor(loc); scored.add(loc.id); return { loc, ev, hr: hourRow(ev) }; })
    .sort((a, b) => (a.loc.osm ? 1 : 0) - (b.loc.osm ? 1 : 0) || (b.hr?.score ?? -1) - (a.hr?.score ?? -1));
  const spear = spearClean(), clusters = [];
  // ---- the 3 best spots in view right now (or for the picked species) — the one clear answer on the map ----
  const speciesOf = (loc, hr) => state.targetSpecies ? likelyTargets(loc, hr?.hour, state.activity, { max: 20, zones: state.data.zones }).find(x => x.id === state.targetSpecies) : null;
  const vbTop = map.getBounds(), topIds = new Map();
  let top = [];
  if (!isWeatherView() && on.spots && zoom >= 11) {
    top = cand.filter(x => x.ev.applicable !== false && x.hr && !x.hr.blocked && x.hr.score != null && x.hr.score >= 55 && !x.hr.cautions?.length
        && vbTop.contains([x.loc.geometry.coordinates[1], x.loc.geometry.coordinates[0]])
        && (!spear || legalStatus(state.data.zones, x.loc, 'spear', { t: selectedTime() }).state === 'ok'))
      .map(x => ({ ...x, sp: speciesOf(x.loc, x.hr) }))
      .filter(x => !state.targetSpecies || (x.sp && (x.sp.level === 'good' || x.sp.level === 'possible')))
      .sort((a, b) => ((b.sp?.level === 'good') - (a.sp?.level === 'good')) || (b.hr.score - a.hr.score));
    const picked = [];   // spread out: no two within ~600 m (same beach)
    for (const x of top) {
      const [ln, la] = x.loc.geometry.coordinates;
      if (picked.every(y => Math.hypot((y.loc.geometry.coordinates[0] - ln) * 0.85, y.loc.geometry.coordinates[1] - la) * 111 > 0.6)) picked.push(x);
      if (picked.length === 5) break;
    }
    top = picked;
    top.slice(0, 3).forEach((x, i) => topIds.set(x.loc.id, i + 1));
    cand.sort((a, b) => (topIds.get(a.loc.id) || 99) - (topIds.get(b.loc.id) || 99));   // the top 3 are drawn first, never hidden behind others
  }
  const inView = cand.filter(x => x.ev.applicable !== false && vbTop.contains([x.loc.geometry.coordinates[1], x.loc.geometry.coordinates[0]])).length;
  state.topSpots = { list: top, zoomedOut: zoom < 11, inView, species: state.targetSpecies, activity: state.activity };
  for (const { loc, ev, hr } of cand) {
    if (isWeatherView() || !on.spots) break;   // Weather view or spots switched off: no spot pins
    if (ev.applicable === false) continue;   // e.g. beach spots in Spear mode: don't clutter the map
    if (state.targetSpecies) {   // species filter: only spots where it's likely now (seasonal guide)
      const t = likelyTargets(loc, hr?.hour, state.activity, { max: 20, zones: state.data.zones }).find(x => x.id === state.targetSpecies);
      if (!t || !(t.level === 'good' || t.level === 'possible')) continue;
    }
    const pt = map.latLngToContainerPoint([loc.geometry.coordinates[1], loc.geometry.coordinates[0]]);
    if (spear) {   // compact status dot: green allowed · amber rules to check (marinas, councils) · red banned; faded = not safe / dark now
      const ls = legalStatus(state.data.zones, loc, 'spear', { t: selectedTime() });
      const st = ls.state === 'blocked' || hr?.blockKind === 'legal' ? 'ban' : ls.state === 'caution' ? 'care' : 'ok';
      if (st === 'ban') continue;   // Chloe, 15 Dec: in Spear mode, places you can't spear aren't shown at all (the red zones still are)
      const dim = !!hr && hr.blocked && hr.blockKind !== 'legal';
      const item = { loc, ev, hr, st, dim, pt };
      if (zoom < 12) {   // zoomed out: group pins within ~56 px into one bubble with a count (tap to zoom in)
        const c = clusters.find(c => Math.abs(c.pt.x - pt.x) < 56 && Math.abs(c.pt.y - pt.y) < 56);
        if (c) { c.items.push(item); continue; }
        clusters.push({ pt, items: [item] }); continue;
      }
      item.rank = topIds.get(loc.id);
      if (!item.rank && placed.some(q => Math.abs(q.x - pt.x) < 22 && Math.abs(q.y - pt.y) < 22) && zoom < 16) continue;
      placed.push(pt);
      pinsLL.push([loc.geometry.coordinates[1], loc.geometry.coordinates[0], 22, false]);
      markerLayer.addLayer(spearDot(item));
      continue;
    }
    const rank = topIds.get(loc.id);
    if (!rank && (loc.osm ? zoom < 16 : zoom < 12) && placed.some(q => Math.abs(q.x - pt.x) < 40 && Math.abs(q.y - pt.y) < 40 + (on.sst ? 16 : 0))) continue;
    placed.push(pt);
    pinsLL.push([loc.geometry.coordinates[1], loc.geometry.coordinates[0], loc.osm ? 30 : 38, !!(on.sst && ev?.current?.hour)]);
    const [lng, lat] = loc.geometry.coordinates;
    // the pin shows the score at the hour on the time slider (so it changes as you scrub / press play)
    const cls = ev.applicable === false ? 'na' : !hr ? 'unknown' : hr.blocked ? `blocked blk-${hr.blockKind || 'safety'}` : hr.score != null ? band(hr.score) : 'unknown';
    const text = ev.applicable === false ? '–' : !hr ? '?' : hr.blocked ? ({ legal: '⛔', safety: '⚠', dark: '🌙' }[hr.blockKind] || '✕') : hr.score ?? '?';
    const icon = L.divIcon({
      className: `${loc.osm ? 'mk-wrap osm' : 'mk-wrap'}${rank ? ` top top-${rank}` : ''}`,
      html: `<div class="mk ${cls}${hr && !hr.blocked && hr.cautions?.length ? ' care' : ''} conf-${ev.confidence?.level ?? 'low'}" aria-hidden="true">${text}</div>${rank ? `<span class="mk-rank" aria-hidden="true">${rank}</span>` : ''}${subLabel(loc, ev, on)}`,
      iconSize: [38, 38], iconAnchor: [19, 19]
    });
    const m = L.marker([lat, lng], { locId: loc.id, icon, title: `${rank ? `No. ${rank} best now — ` : ''}${loc.name}: ${ev.applicable === false ? 'not rated for this activity' : ev.band}`, alt: loc.name, keyboard: true, zIndexOffset: rank ? 2000 - rank : 1000 });
    m.on('click', () => openSpotSheet(loc));
    m.on('add', () => { const el = m.getElement(); if (el) { el.dataset.loc = loc.id; el.classList.toggle('selected', loc.id === state.selectedId); } });
    markerLayer.addLayer(m);
  }
  // Spear zoomed out (zoom 8-11): OpenStreetMap spearfishing spots go into the bubbles too (rules check only, no forecast
  // score per spot — the bubble is about where you may spear; tap in to see each spot's conditions)
  if (spear && on.spots && zoom < 12 && zoom >= 8 && !state.targetSpecies) {
    const vb = map.getBounds().pad(0.1), day = new Date(selectedTime() + 8 * 3600e3).toISOString().slice(0, 10);
    for (const loc of state.osmSpots || []) {
      if (!loc.activities?.includes('spear')) continue;
      const [lng, lat] = loc.geometry.coordinates; if (!vb.contains([lat, lng])) continue;
      const k = `${loc.id}|${day}`;
      let st = spearStatusCache.get(k);
      if (!st) { const ls = legalStatus(state.data.zones, loc, 'spear', { t: selectedTime() }); st = ls.state === 'blocked' ? 'ban' : ls.state === 'caution' ? 'care' : 'ok'; spearStatusCache.set(k, st); }
      if (st === 'ban') continue;   // not allowed: no pin and not counted in the bubbles
      const pt = map.latLngToContainerPoint([lat, lng]), item = { loc, st, dim: false, pt };
      const c = clusters.find(c => Math.abs(c.pt.x - pt.x) < 56 && Math.abs(c.pt.y - pt.y) < 56);
      if (c) c.items.push(item); else clusters.push({ pt, items: [item] });
    }
  }
  for (const c of clusters) {   // Spear, zoomed out
    if (c.items.length === 1) { markerLayer.addLayer(spearDot(c.items[0])); continue; }
    const n = c.items.length, best = ['ok', 'care', 'ban'].find(s => c.items.some(i => i.st === s));
    const ll = map.containerPointToLatLng([c.items.reduce((a, i) => a + i.pt.x, 0) / n, c.items.reduce((a, i) => a + i.pt.y, 0) / n]);
    const counts = ['ok', 'care', 'ban'].map(s => c.items.filter(i => i.st === s).length);
    const m = L.marker(ll, { keyboard: true, zIndexOffset: 1000, title: `${n} spots: ${counts[0]} allowed, ${counts[1]} check rules, ${counts[2]} not allowed — tap to zoom in`,
      // a group, not a score or a rank: "3 spots" with a dot in the best colour in the group
      icon: L.divIcon({ className: 'mk-wrap', html: `<div class="sp-group" aria-hidden="true"><i class="st-${best}"></i>${n} spots</div>`, iconSize: [74, 26], iconAnchor: [37, 13] }) });
    m.on('click', () => map.flyTo(ll, Math.min(zoom + 2, 13), { duration: 0.6 }));
    markerLayer.addLayer(m);
    pinsLL.push([ll.lat, ll.lng, 40, false]);
  }
  zoneLabels.clearLayers();
  const zkey = on.zones && state.data?.zones?.features?.length ? state.data.zones : null;
  if (zkey !== zonesDrawn) {   // polygons only redrawn when they change
    zoneLayer.clearLayers(); zoneHalo.clearLayers();
    if (zkey) { zoneLayer.addData(zkey); zoneHalo.addData({ type: 'FeatureCollection', features: zkey.features.filter(f => !f.properties?.no_halo && (f.properties?.zone_type === 'sanctuary' || (f.properties?.prohibits || []).length)) }); }   // no_halo: a zone drawn inside a bigger one (Penguin Island)
    zonesDrawn = zkey; zoneStyledFor = state.activity;
  } else if (zkey && zoneStyledFor !== state.activity) { zoneLayer.setStyle(zoneStyle); zoneHalo.setStyle(zoneHaloStyle); zoneStyledFor = state.activity; }
  if (zkey) {
    // names on the water when zoomed in, so you can see exactly which zone you are looking at
    if (map.getZoom() >= 13 && !spearClean()) {   // Spear: no names on the water — tap the zone for its card
      const vb = map.getBounds();
      const zroom = boxes(2), seenLbl = new Set();
      // the search bar, buttons, time slider and key float over the map — keep zone names out from under them
      const mr = map.getContainer().getBoundingClientRect();
      for (const el of document.querySelectorAll('#map-wrap .topbar, #map-wrap .act-switch, #map-wrap .mx-chip:not([hidden]), #map-wrap .map-ctrl, #map-wrap .timebar-wrap, #back-view, #ly-hint, .habitat-legend:not([hidden]), .leaflet-control-attribution')) {
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
        zroom.add(r.left - mr.left + r.width / 2, r.top - mr.top + r.height / 2, r.width, r.height);
      }
      for (const [la, ln, d, sub] of pinsLL) { const q = map.latLngToContainerPoint([la, ln]); zroom.add(q.x, q.y, d, d); if (sub) zroom.add(q.x, q.y + d / 2 + 9, 52, 16); }
      for (const f of [...state.data.zones.features].sort((a, b) => !!b.properties?.danger - !!a.properties?.danger)) {   // danger labels get first pick of the space
        const p = f.properties || {};
        if (!['sanctuary', 'restricted', 'permit', 'special_purpose'].includes(p.zone_type)) continue;
        const c = labelPoint(f.geometry); if (!c || !vb.contains(c)) continue;
        const base = p.name.replace(/\s+Area$/, ''); if (seenLbl.has(base)) continue; seenLbl.add(base);   // e.g. 'Saxon Ranger Wreck Site' and '… Site Area' are the same place
        const ban = bannedFor(p, state.activity);
        const shutNow = (p.closed_md || []).some(([a, b]) => todayMd() >= a && todayMd() <= b);
        const ic = p.danger && !ban ? '⚠ Danger ·' : shutNow ? '⛔ Closed now ·' : ban ? `⛔ No ${p.zone_type === 'sanctuary' || ['shore', 'spear'].every(a => (p.prohibits || []).includes(a)) ? 'fishing' : state.activity === 'spear' ? 'spearfishing' : 'line fishing'} ·` : p.zone_type === 'permit' ? '🔱✓' : '⚠';
        const short = p.name.replace(/\s*\((Ngari Capes|Marmion|Shoalwater Islands) Marine Park\)/, '').replace(/\s*\(Rottnest Island\)/, '');
        // keep zone names clear of spot pins and of each other (nudge up/down, or skip — the zone is still drawn and tappable)
        // on a phone the label is capped (the rest is '…') and slid sideways so it never runs off-screen or under the buttons
        const W = map.getSize().x, maxW = Math.min(230, Math.round(W * 0.62));
        const q = map.latLngToContainerPoint(c), w = Math.min(maxW, 18 + (short.length + (ban ? 22 : 0)) * 6.2);
        const dx = Math.round(Math.min(Math.max(q.x, 10 + w / 2), W - 70 - w / 2) - q.x);
        const o = zroom.place(q.x + dx, q.y, w, 20, [[0, 0], [0, -26], [0, 26], [0, -52], [0, 52]]);
        if (!o) continue;
        L.marker(c, { interactive: false, keyboard: false, icon: L.divIcon({ className: `zone-label zl-${ban ? 'banned' : p.danger ? 'danger' : p.zone_type}`, html: `<span style="max-width:${maxW}px">${ic} ${esc(short)}</span>`, iconSize: [maxW, 20], iconAnchor: [maxW / 2 - o[0] - dx, 10 - o[1]] }) }).addTo(zoneLabels);
      }
    }
  }
  refreshCoastMap();
  renderTopChip();
  if (sheetRefresher && sheetState()) sheetRefresher();   // the open card follows the time slider / play
  clearTimeout(moreTimer);
  if (deferred) moreTimer = setTimeout(refreshMap, 30);   // more pins still to score: next batch
}

// Servos and 24/7 food only within 10 km of the sea, toilets within 30 km (Dec 7: Chloe wanted toilets further inland);
// otherwise far too many inland pins. Bait & tackle shops are kept wherever they are; car parks are already ~2.5 km of the shore.
const COAST_KM = { toilets: 30 };
let coastalCache = null;
async function coastalAmenities() {
  if (coastalCache) return coastalCache;
  const [data] = await Promise.all([loadAmenities(), loadShore()]);
  if (!data) return null;
  const near = f => { const lim = COAST_KM[f.properties.kind] ?? 10; const [lng, lat] = f.geometry.coordinates; const n = nearestShore(lat, lng, lim); return !!n && (n.km <= lim); };
  coastalCache = { ...data, features: data.features.filter(f => f.properties.kind === 'tackle' || near(f)) };
  return coastalCache;
}

// Rock pools / reef walks (Chloe, 13 Dec): every sourced pool on the map, whatever species is picked
document.addEventListener('click', e => {   // "Hide rock pool pins" on a pool card (Chloe, 16 Dec)
  if (!e.target.closest('[data-pools-off]')) return;
  setLayer('pools', false); renderPools(); toast('Rock pool pins hidden. Turn them back on in LAYERS → Rock pools.');
});
function renderPools(on = viewOn()) {
  if (!poolLayer) return;
  const pools = (state.osmSpots || []).filter(l => l.tidepool && l.tidepool.access !== 'snorkel_high');
  const key = on.pools && !isWeatherView() ? state.activity + ':' + pools.map(l => l.id).join() : '';
  if (key === poolsDrawn) return;
  poolsDrawn = key; poolLayer.clearLayers();
  if (!key) return;
  const L = window.L;
  for (const loc of pools) {
    if (state.activity === 'spear' && legalStatus(state.data.zones, loc, 'spear').state === 'blocked') continue;   // Spear: no pins where spearfishing isn't allowed
    // exact rock-platform pins where we know them (LiDAR survey or Chloe's own visits), else the spot, marked approximate
    const tp = loc.tidepool, pins = tp.pins?.length ? tp.pins : [[loc.geometry.coordinates[1], loc.geometry.coordinates[0]]];
    const approx = !tp.pins?.length;
    for (const [lat, lng] of pins) L.marker([lat, lng], { zIndexOffset: 4000, keyboard: false, title: `Rock pools: ${loc.name}${approx ? ' (general area)' : ' (on the rock)'} — tap for details`,
      icon: L.divIcon({ className: `pool-pin${approx ? ' approx' : ''}`, html: `<span class="pp-ic" aria-hidden="true">🪨</span><i class="pp-tip"></i>`, iconSize: [30, 38], iconAnchor: [15, 38] }) })
      .on('click', () => openSpotSheet(loc)).addTo(poolLayer);
  }
}

async function renderAmenities() {
  if (!map) return;
  const L = window.L;
  const on = viewOn();
  amenityLayer.clearLayers();
  const wanted = Object.keys(AMENITY_TYPES).filter(k => on[k]);
  const note = document.getElementById('amenity-note');
  if (!wanted.length) { note.hidden = true; return; }
  const data = await coastalAmenities();
  if (!data) { note.textContent = 'Bait shops, servos and toilets are still downloading (weekly update) — check back soon.'; note.hidden = false; return; }
  if (map.getZoom() < 11) { note.textContent = 'Zoom in to see bait shops, servos and toilets.'; note.hidden = false; return; }
  note.hidden = true;
  const b = map.getBounds().pad(0.2);
  for (const f of data.features) {
    const t = f.properties.kind;
    if (!wanted.includes(t)) continue;
    const [lng, lat] = f.geometry.coordinates;
    if (!b.contains([lat, lng])) continue;
    const def = AMENITY_TYPES[t];
    const icon = L.divIcon({ className: 'am-wrap', html: `<div class="am am-${t}" aria-hidden="true">${def.short}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
    const p = f.properties;
    L.marker([lat, lng], { icon, title: p.name || def.label, keyboard: true })
      .bindPopup(`<strong>${esc(p.name || def.label)}</strong><br><span class="muted small">${esc(def.label)}</span>
        ${p.opening_hours ? `<div class="small">Hours: ${esc(p.opening_hours)}</div>` : ''}
        ${t === 'fuel' ? '<div class="small muted">Bait availability not confirmed — call ahead.</div>' : ''}
        ${p.access && t === 'toilets' ? `<div class="small">Access: ${esc(p.access)}</div>` : ''}
        <p style="margin:6px 0 0"><a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener">Directions →</a></p>
        <div class="small muted">Data © OpenStreetMap contributors</div>`)
      .addTo(amenityLayer);
  }
}

// Contextual legend: only what is on the map right now
function updateLegend(on) {
  const parts = [];
  const dot = (c, t) => `<span><i class="dot ${c}"></i>${t}</span>`;
  if (on.spots && spearClean()) parts.push('<div class="lg-h">Spearfishing spots (tap one for name, rules and score)</div>'
    + '<span><i class="dot" style="background:#30d158"></i>Allowed</span><span><i class="dot" style="background:#f5a524"></i>Check rules (marina, council)</span><span><i class="dot" style="background:#ff3b30"></i>Not allowed</span>'
    + '<span class="muted">faded = not safe or dark at this time · numbers = several spots, tap to zoom in · ★ = best stretch</span>');
  else if (on.spots && !isWeatherView()) parts.push('<div class="lg-h">Spots & coast</div>' + [['good', 'Good 70+'], ['fair', 'Fair 40–69'], ['poor', 'Poor &lt;40'], ['blk-legal', 'Not allowed'], ['blk-safety', 'Not safe'], ['unknown', 'Unknown']].map(([c, t]) => dot(c, t)).join('') + '<span class="muted">dashed pin = lower confidence</span>');
  if (on.zones && spearClean()) parts.push('<div class="lg-h">Zones (tap inside for the exact rules)</div><span><i class="dot" style="background:rgba(255,59,48,.35);border:1px solid #ff3b30;border-radius:2px"></i>No spearfishing</span><span><i class="dot" style="background:rgba(245,165,36,.3);border:1px dashed #f5a524;border-radius:2px"></i>Marina (zoom in)</span><span class="muted">small zones appear when you zoom in</span>');
  else if (on.zones) parts.push('<div class="lg-h">Rules (tap inside for the exact rules)</div><span><i class="key-zone sanct" style="width:16px;height:10px"></i> No fishing</span><span><i class="key-zone restr" style="width:16px;height:10px"></i> Special rules</span><span><i class="key-zone permit" style="width:16px;height:10px"></i> Spearfishing area</span><span><i class="key-zone gear" style="width:16px;height:10px"></i> Gear / species rules</span><span><i class="key-zone park" style="width:16px;height:10px"></i> Marine park edge</span>');
  if (on.buoys) parts.push('<div class="lg-h">Buoys (measured)</div><span style="color:#30d158">■ under 1 h old</span><span style="color:#f5a524">■ 1–3 h</span><span style="color:#e5484d">■ older — not current</span>');
  if (on.depth) parts.push('<div class="lg-h">Water depth</div>' + DEPTH_BANDS.map(([max, c], i) => `<span><i class="dot" style="background:rgb(${c.join(',')});border-radius:2px"></i>${i ? DEPTH_BANDS[i - 1][0] : 0}${max === Infinity ? '+' : '–' + max} m</span>`).join('') + '<span class="muted">zoom in for survey detail</span>');
  if (on.waves) parts.push('<div class="lg-h">Wave height (arrows point where waves go)</div>' + [[0.3, 'under 0.5 m calm'], [0.7, '0.5–1 m small'], [1.2, '1–1.5 m moderate'], [2, '1.5–2.5 m big'], [3, '2.5 m+ very big']].map(([v, t]) => `<span><i class="dot" style="background:${waveColor(v)}"></i>${t}</span>`).join(''));
  if (on.clarity) parts.push('<div class="lg-h">Water clarity (satellite' + (state.clarity?.date ? ', ' + new Date(state.clarity.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : ' — loading') + ')</div>' + CLARITY_BANDS.map(b => `<span><i class="dot" style="background:${b.color}"></i>${b.label} · ${b.vis}</span>`).join(''));
  if (on.sst) parts.push('<div class="lg-h">Sea temperature</div>' + [14, 17, 19, 21, 24].map(v => `<span><i class="dot" style="background:${sstColor(v)}"></i>${v} °C</span>`).join(''));
  if (on.windFlow) parts.push('<div class="lg-h">Wind streaks</div><span>white light · blue moderate · yellow fresh · red strong</span>');
  if (on.currentFlow) parts.push('<div class="lg-h">Water movement (current)</div>' + CURRENT_BANDS.map(b => `<span><i class="dot" style="background:${currentColor(b.max === Infinity ? 9 : b.max - 0.5)}"></i>${b.label} ${b.max === Infinity ? '3+' : (b.max - 1) + '–' + b.max} km/h</span>`).join('') + '<span class="muted">offshore forecast — not rips</span>');
  if (state.targetSpecies) parts.push(`<div class="lg-h">Species filter</div><span>Only spots where it's likely now</span>`);
  parts.push('<a href="#/key" class="small">Full key →</a>');
  document.getElementById('legend').innerHTML = parts.join('');
}

function clarityLegend(show) {
  let el = document.getElementById('clarity-legend');
  if (!el) { el = document.createElement('div'); el.id = 'clarity-legend'; el.className = 'habitat-legend clarity-legend'; keyDock().appendChild(el); }
  el.hidden = !show;
  if (!show || !state.clarity) return;
  const fine = state.clarity.fine;
  const d = new Date(fine?.newest || state.clarity.date), age = Math.max(0, Math.round((Date.now() - d) / 864e5));
  const key = `${state.clarity.date}|${fine?.newest || ''}|${clarityT}|${clarityEstOn()}`;
  if (el.dataset.k === key) return;
  el.dataset.k = key;
  const when = `${d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}${age ? ` (${age} day${age === 1 ? '' : 's'} ago)` : ' (today)'}`;
  el.innerHTML = `<button type="button" class="hab-toggle" aria-expanded="false"><strong class="small">Clarity</strong><span class="hab-mini">${CLARITY_BANDS.map(b => `<i style="background:${b.color}" title="${b.vis}"></i>`).join('')}</span><span class="hab-chev" aria-hidden="true">▾</span></button>
    <div class="hab-body"><strong class="small">How far you can see underwater</strong><div class="hab-key">${CLARITY_BANDS.map(b => `<span><i style="background:${b.color};opacity:${b.alpha}"></i>${b.vis} · ${b.label.toLowerCase()}</span>`).join('')}</div>
    ${clarityT != null ? `<span class="small"><strong>Estimate for ${esc(fmtDateTime(clarityT))}</strong>: the satellite photo of ${when}, made murkier (or slowly clearer) by the forecast swell, onshore wind and rain since. A guess — the water can differ.</span>`
      : `<span class="small">${clarityEstOn() ? 'Satellite photo (no forecast for this hour, or more than 3 days ahead).' : '<strong>Satellite photo only</strong>.'}</span>`}
    <span class="small muted">${fine ? `Satellite ${when}. Squares ≈ 1 km. Fainter squares = filled in where cloud hid the water.` : `Satellite ${when}. Squares ≈ 4 km.`} Blank = no data.</span>
    <button class="linkish small" data-clarity-mode>${clarityEstOn() ? 'Show the satellite photo only' : 'Show the estimate for the time-bar hour'}</button></div>`;
  let open = false; try { open = localStorage.getItem('wafi.clarKeyOpen') === '1'; } catch {}
  const setOpen = o => { el.classList.toggle('open', o); el.querySelector('.hab-toggle').setAttribute('aria-expanded', String(o)); try { localStorage.setItem('wafi.clarKeyOpen', o ? '1' : '0'); } catch {} };
  setOpen(open);
  el.querySelector('.hab-toggle').addEventListener('click', e => { e.stopPropagation(); setOpen(!el.classList.contains('open')); });
  el.querySelector('[data-clarity-mode]')?.addEventListener('click', () => { store.set('clarityEst', !clarityEstOn()); syncClarity(viewOn()); });
}

function buildLegend() {
  const hl = document.getElementById('habitat-legend');
  keyDock().appendChild(hl);
  const k = [['#02DC00', 'Seagrass'], ['#2D9624', 'Seaweed / kelp'], ['#640000', 'Rocky reef'], ['#CC6600', 'Reef + sand'], ['#FFF9A5', 'Sand'], ['#1AA3FF', 'Mixed life'], ['#FF99E6', 'Sponges']];
  // Compact by default (a one-line strip of colour swatches) so it doesn't cover the map; tap to open the full key.
  hl.innerHTML = `<button type="button" class="hab-toggle" aria-expanded="false" title="Show/hide the seabed key">
      <strong class="small">Seabed</strong><span class="hab-mini">${k.map(([c, n]) => `<i style="background:${c}" title="${n}"></i>`).join('')}</span><span class="hab-chev" aria-hidden="true">▾</span></button>
    <div class="hab-body"><div class="hab-key">${k.map(([c, n]) => `<span><i style="background:${c}"></i>${n}</span>`).join('')}</div>
    <span class="small"><i class="hab-dots"></i> Dotted = estimated from the satellite photo, within ~1 km of shore (zoom in). Sand vs reef/weed is usually right; seagrass vs reef less so.</span>
    <span class="small muted">No colour = not mapped (not "no reef"). <a href="#/key">All colours →</a></span></div>`;
  let open = false; try { open = localStorage.getItem('wafi.habKeyOpen') === '1'; } catch {}
  const set = o => { hl.classList.toggle('open', o); hl.querySelector('.hab-toggle').setAttribute('aria-expanded', String(o)); try { localStorage.setItem('wafi.habKeyOpen', o ? '1' : '0'); } catch {} };
  set(open);
  hl.querySelector('.hab-toggle').addEventListener('click', e => { e.stopPropagation(); set(!hl.classList.contains('open')); });
}

function buildHelp() {
  document.getElementById('help-btn')?.addEventListener('click', openGuide);
  let seen = null; try { seen = localStorage.getItem('wafi.guide'); } catch {}
  if (!seen) setTimeout(() => { if (!sheetState() && (location.hash || '#/map').startsWith('#/map')) openGuide(); }, 2500);
  setTimeout(() => showLayersHint(), seen ? 1500 : 4000);
}

function buildSearch() {
  const input = document.getElementById('search');
  const list = document.getElementById('search-results');
  let timer = null, drawTimer = null, seq = 0, lastPlaces = [];
  // while searching, the search box sits above every other map control (on phones it moves to the top of the screen,
  // clear of the keyboard, and results open downwards)
  const top = input.closest('.map-top');
  const setSearching = on => top?.classList.toggle('searching', on);
  const close = () => { list.hidden = true; list.innerHTML = ''; if (document.activeElement !== input) setSearching(false); };
  input.addEventListener('focus', () => { setSearching(true); loadPlaceIndex().then(() => { if (input.value.trim().length >= 2) draw(input.value.trim(), lastPlaces || [], false); }); });
  input.addEventListener('blur', () => setTimeout(() => { if (list.hidden && document.activeElement !== input) setSearching(false); }, 150));
  document.getElementById('search-cancel')?.addEventListener('click', e => { e.stopPropagation(); input.value = ''; input.blur(); close(); setSearching(false); });
  top?.querySelector('.search-backdrop')?.addEventListener('click', () => { input.blur(); close(); setSearching(false); });
  // fish names (and other names for them) in the search box → "Where to catch …" (the ranked list of places)
  const fishItems = () => {
    const ids = new Set((targetsData()?.targets || []).map(t => t.id));
    return state.data.species.species.map(s => ({ kind: ids.has(s.id) ? 'fish' : 'fishcard', id: s.id, name: s.name, alt: [s.scientific, ...(s.aka || [])].filter(Boolean).join(';'), sub: ids.has(s.id) ? 'Where to catch it — best places ranked' : 'Fish library: what it is, rules, where it lives', rank: ids.has(s.id) ? -3 : -2 }));
  };
  const row = i => `<li><button data-kind="${i.kind}" data-id="${esc(i.id ?? '')}" data-lat="${i.lat ?? ''}" data-lng="${i.lng ?? ''}" data-name="${esc(i.name)}">${i.kind === 'place' ? '📍 ' : i.kind === 'region' ? '🗺 ' : i.kind === 'fish' ? '🐟 Where to catch ' : i.kind === 'fishcard' ? '🐟 ' : '🎣 '}${esc(i.name)}<small>${esc(i.sub ?? '')}</small></button></li>`;
  const draw = (q, places, loading) => {
    // offline and typo-tolerant (js/search.js): areas, coast towns, fishing spots and the weekly OpenStreetMap place list
    const regions = Object.entries(REGIONS).map(([id, r]) => ({ kind: 'region', id, name: r.name, sub: 'Area', rank: -2 }));
    const spotsAll = [...state.data.locations.map(l => ({ l, rank: 2 })), ...(state.osmSpots || []).filter(l => !/^(Beach|Jetty|Groyne|Reef|Rock|Point)$/.test(l.name)).map(l => ({ l, rank: 9 }))]
      .map(({ l, rank }) => ({ kind: 'spot', id: l.id, name: l.name, sub: `Fishing spot · ${REGIONS[l.region]?.name ?? ''}`, rank }));
    const towns = [], seenT = new Set(), townNames = new Set(placeIndex().filter(p => p.rank <= 1).map(p => p.name.toLowerCase()));
    for (const c of state.coast?.points || []) {
      const n = c.near || ''; if (!n || seenT.has(n.toLowerCase()) || townNames.has(n.toLowerCase())) continue;   // already a Town/Suburb in the place list
      seenT.add(n.toLowerCase());
      const [lng, lat] = c.geometry.coordinates; towns.push({ kind: 'place', name: n, sub: 'Coast town', lat, lng, rank: -1 });
    }
    const fish = searchNames(fishItems(), q, 3);
    const local = [...fish, ...searchNames([...regions, ...towns, ...spotsAll, ...placeIndex()], q, 8 - fish.length)].map(i => {
      if (i.kind !== 'place' || i.sub === 'Coast town') return i;
      const near = nearestTown(i.lat, i.lng) || nearestCoastPoint(i.lat, i.lng, 40)?.p.near;
      return { ...i, sub: i.sub + (near && near.toLowerCase() !== i.name.toLowerCase() ? ` · near ${near}` : '') };
    });
    const have = new Set(local.map(i => i.name.toLowerCase()));
    const online = places.filter(p => !have.has(p.name.toLowerCase()));
    const fuzzy = local.length && local.every(i => i.fuzzy);
    const items = [...local, ...online];
    list.innerHTML = (fuzzy ? '<li class="muted small" style="padding:6px 10px">Did you mean…</li>' : '') + items.map(row).join('') +
      (loading ? '<li class="muted small" style="padding:10px">Searching places…</li>' : !items.length ? '<li class="muted small" style="padding:10px">Nothing found — try a town or beach name.</li>' : '') +
      (online.length ? '<li class="muted small" style="padding:6px 10px">More places from OpenStreetMap (Nominatim)</li>' : '');
    list.hidden = false;
  };
  // Places (campgrounds, towns, beaches, boat ramps…) from OpenStreetMap's free search, limited to WA.
  // Waits until you stop typing (fair use: max ~1 request a second).
  const lookPlaces = async (q, my) => {
    try {
      const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=au&viewbox=112.5,-13.5,129.1,-35.4&bounded=1&accept-language=en&q=${encodeURIComponent(q)}`;
      const res = await fetch(u, { headers: { Accept: 'application/json' } }).then(r => (r.ok ? r.json() : []));
      if (my !== seq) return;
      lastPlaces = res.map(r => {
        const parts = String(r.display_name || '').split(',').map(x => x.trim());
        return { kind: 'place', name: r.name || parts[0], sub: parts.slice(1, 3).join(', '), lat: +r.lat, lng: +r.lon };
      }).filter(p => Number.isFinite(p.lat));
      draw(q, lastPlaces, false);
    } catch { if (my === seq) draw(q, [], false); }
  };
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    clearTimeout(timer); seq++;
    if (q.length < 2) return close();
    clearTimeout(drawTimer); drawTimer = setTimeout(() => draw(q, [], q.length >= 3), 90);   // short pause: phones stay smooth while typing
    if (q.length >= 3) { const my = seq; timer = setTimeout(() => lookPlaces(input.value.trim(), my), 600); }
  });
  comboKeys(input, list, { onEscape: () => { close(); input.blur(); } });
  list.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    rememberView();
    if (b.dataset.kind === 'fish') { input.value = ''; input.blur(); close(); setSearching(false); import('./wheretocatch.js').then(m => m.openWhereToCatch(b.dataset.id)); return; }
    if (b.dataset.kind === 'fishcard') { input.value = ''; input.blur(); close(); setSearching(false); location.hash = '#/fish/' + encodeURIComponent(b.dataset.id); return; }
    if (b.dataset.kind === 'spot') {
      const loc = [...state.data.locations, ...(state.osmSpots || [])].find(l => l.id === b.dataset.id);
      const [lng, lat] = loc.geometry.coordinates;
      map.flyTo([lat, lng], Math.max(map.getZoom(), 14), { duration: 0.8 });
      map.once('moveend', () => openSpotSheet(loc));
    } else if (b.dataset.kind === 'place') {
      const lat = +b.dataset.lat, lng = +b.dataset.lng, name = b.dataset.name;
      map.flyTo([lat, lng], 14, { duration: 0.9 });
      map.once('moveend', () => placeReport(lat, lng, name));
    } else {
      let locs = state.data.locations.filter(l => l.region === b.dataset.id);
      if (!locs.length) locs = (state.coast?.points || []).filter(l => l.region === b.dataset.id);   // areas without starter spots (e.g. Geraldton)
      if (locs.length) map.flyToBounds(locs.map(l => [l.geometry.coordinates[1], l.geometry.coordinates[0]]), { maxZoom: 12, padding: [40, 40] });
    }
    input.value = ''; close(); input.blur();
  });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) { close(); if (document.activeElement !== input) setSearching(false); } });
}

// a point inside a zone polygon for its name label: area centroid, or the middle of the widest inside stretch
// along that latitude when the shape is curved (e.g. Marmion's offshore band)
function labelPoint(g) {
  const rings = g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [];
  if (!rings.length) return null;
  const big = rings.reduce((a, r) => (r.length > a.length ? r : a));
  let A = 0, cx = 0, cy = 0;
  for (let i = 0, j = big.length - 1; i < big.length; j = i++) {
    const f = big[j][0] * big[i][1] - big[i][0] * big[j][1];
    A += f; cx += (big[j][0] + big[i][0]) * f; cy += (big[j][1] + big[i][1]) * f;
  }
  if (!A) return null;
  cx /= 3 * A; cy /= 3 * A;
  const xs = [];
  for (let i = 0, j = big.length - 1; i < big.length; j = i++) {
    const [x1, y1] = big[j], [x2, y2] = big[i];
    if ((y1 > cy) !== (y2 > cy)) xs.push(x1 + (cy - y1) * (x2 - x1) / (y2 - y1));
  }
  xs.sort((a, b) => a - b);
  let best = null;
  for (let k = 0; k + 1 < xs.length; k += 2) if (!best || xs[k + 1] - xs[k] > best[1] - best[0]) best = [xs[k], xs[k + 1]];
  if (best && !(cx > best[0] && cx < best[1]) && !xs.some((x, k) => k % 2 === 0 && cx > x && cx < xs[k + 1])) cx = (best[0] + best[1]) / 2;
  return [cy, cx];
}

// From other pages (Forecast list): go to the map, fly to the spot and open its card
export function showSpotOnMap(id) {
  const l = [...state.data.locations, ...(state.osmSpots || [])].find(x => x.id === id);
  if (!l) return;
  if (location.hash !== '#/map') location.hash = '#/map';
  setTimeout(() => {
    map.invalidateSize();
    map.setView([l.geometry.coordinates[1], l.geometry.coordinates[0]], Math.max(map.getZoom(), 14), { animate: false });
    openSpotSheet(l);
  }, 120);
}
export function showPlaceOnMap(p) {
  if (location.hash !== '#/map') location.hash = '#/map';
  setTimeout(() => { map.invalidateSize(); map.setView([p.lat, p.lng], 13, { animate: false }); placeReport(p.lat, p.lng, p.name); }, 120);
}

// "How to use" — the whole workflow in 3 plain steps. Shown once on first visit, then from the ? button.
export function openGuide() {
  setSheetRefresher(null);
  const b = openSheet(`
    <ol class="guide">
      <li><b>1 · Where?</b> Type your town, campsite or beach in the search box — or just move the map and tap the water or a numbered pin.
        <span>Pick <b>Fishing</b> (rod and line from shore) or <b>Spearfishing</b> with the switch at the bottom left — swipe it or tap it. <b>Layers</b> (bottom right) chooses what the map shows.</span></li>
      <li><b>2 · When?</b> Tap <b>Now</b> at the bottom to open the time bar, then drag it, tap a day, or press ▶ — every pin and the open card change to that hour.
        <span>In a spot card, the coloured bar shows the next 48 hours: green good · orange fair · striped take care · grey not safe · dark = night. Tap an hour to jump there.</span></li>
      <li><b>3 · Go or not?</b> The top of every card gives one answer:
        <span>✅ <b>Good time to go</b> · 👌 OK · ⚠ <b>Take care</b> (allowed, but close to a safety limit — experienced people only) · 🚫 <b>Not safe</b> (with the next safer time) · ⛔ <b>Not allowed</b> (no-fishing area or banned activity).</span>
        <span>Underneath: <b>Allowed?</b> (official rules) · <b>Safe?</b> (waves, wind, current against safety limits) · <b>Conditions</b> (score 0–100 — how good the weather and water are, not a fish count).</span></li>
    </ol>
    <p class="small muted">Always look at the water yourself before you go in — forecasts can be wrong. Signs on site beat the app.</p>
    <div class="row" style="gap:8px"><button class="btn" data-g="ok">Got it</button><a class="btn ghost" href="#/key">More help (Learn)</a></div>`,
    { title: 'How to use — 3 steps', state: 'half' });
  b.onclick = e => { if (e.target.closest('[data-g]')) closeSheet(); };
  try { localStorage.setItem('wafi.guide', '1'); } catch {}
}

// Zoomed in (z11+): draw the ~1 km clarity squares at screen resolution, cut exactly at the shoreline, and carry the
// nearest water square's value into squares the satellite called "land" (mixed beach/sea squares) — so the colour
// reaches the beach instead of stopping up to ~1 km short of it.
let clarityShore = null;
// Estimate for the time-bar hour (clarity-forecast.js) — on by default; "satellite photo only" switches it off
let clarityFc = null, clarityFcKey = '', clarityKdFn = null, clarityT = null, clarityRedrawTimer = null;
const clarityEstOn = () => store.get('clarityEst', true);
function clarityEstimateFor(t) {
  const f = state.clarity?.fine;
  if (!clarityEstOn() || !f?.idx?.length || !state.coast?.byId) return null;
  const k = `${f.newest}|${state.coast.fetchedAt}|${state.coast.points?.length}`;
  if (k !== clarityFcKey) { clarityFc = buildClarityForecast(state.coast, state.clarity); clarityFcKey = k; }
  if (!clarityFc || t > Date.now() + MAX_AHEAD_H * 3600e3 || t < clarityFc.tPass - 3600e3) return null;
  return n => clarityFc.kdAt(n, t);
}
function makeClarityShore(c) {
  const L = window.L, f = c.fine;
  if (!f?.idx?.length) return null;
  const m = new Map(); f.idx.forEach((k, n) => m.set(k, n));
  const fade = [1, 0.8, 0.5];
  // is this ~1 km square all sea? (centre more than the square's half-diagonal from the shoreline, on the sea side) — then
  // every pixel in it is drawn without asking the shoreline again. Only squares across the beach are checked per pixel.
  const allSea = new Map(), half = f.d * 111 * 0.75;
  const cellAllSea = (i, j) => {
    const k = i * f.nx + j;
    if (!allSea.has(k)) {
      const la = f.lat0 + (i + 0.5) * f.d, lo = f.lon0 + (j + 0.5) * f.d;
      const sh = nearestShore(la, lo, 2), river = !!riverWaterAt(la, lo, half);
      allSea.set(k, { all: !river && (!sh || (!sh.onLand && sh.km > half)), river });
    }
    return allSea.get(k);
  };
  const cellAt = (lat, lng) => {
    const i = Math.floor((lat - f.lat0) / f.d), j = Math.floor((lng - f.lon0) / f.d);
    const n = m.get(i * f.nx + j);
    if (n != null) { const c = cellAllSea(i, j); return { n, ext: false, sea: c.all, river: c.river }; }
    let best = null;   // a mixed beach square: borrow from the nearest water square next to it (freshest first)
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const k = m.get((i + di) * f.nx + (j + dj));
      if (k != null && (best == null || (f.q?.[k] ?? 0) < (f.q?.[best] ?? 0))) best = k;
    }
    return best == null ? null : { n: best, ext: true, river: cellAllSea(i, j).river };
  };
  // which satellite square each pixel block shows, after the land/sea test — worked out once per map tile and kept,
  // so moving the time bar only repaints colours (the shoreline doesn't change hour to hour)
  const masks = new Map();
  const maskFor = t => {
    const key = `${t.z}/${t.x}/${t.y}`;
    let m = masks.get(key);
    if (m) return m;
    const S = t.z >= 16 ? 4 : 8, B = 256 / S;   // 8 px blocks: the shoreline edge is ~150 m at zoom 13, ~40 m at 15
    const lngs = [], lats = [];
    for (let p = 0; p < 256; p += S) {
      lngs.push(map.unproject([t.x * 256 + p + S / 2, 0], t.z).lng);
      lats.push(map.unproject([0, t.y * 256 + p + S / 2], t.z).lat);
    }
    const cellOf = new Int32Array(B * B).fill(-1), ext = new Uint8Array(B * B);
    let lastK = -1, lastHit = null;
    for (let r = 0; r < B; r++) for (let q = 0; q < B; q++) {
      const lat = lats[r], lng = lngs[q];
      const k = Math.floor((lat - f.lat0) / f.d) * f.nx + Math.floor((lng - f.lon0) / f.d);
      const hit = k === lastK ? lastHit : (lastHit = cellAt(lat, lng), lastK = k, lastHit);
      if (!hit) continue;
      if (!hit.sea) {
        // sea side of the coastline, or inside a mapped river/estuary; > 2 km from the coastline and no river nearby = open water
        const sh = nearestShore(lat, lng, 2);
        const water = (sh && !sh.onLand) || (hit.river && riverWaterAt(lat, lng)) || (!sh && !hit.river && !hit.ext);
        if (!water) continue;
      }
      cellOf[r * B + q] = hit.n; ext[r * B + q] = hit.ext ? 1 : 0;
    }
    m = { S, B, cellOf, ext };
    masks.set(key, m);
    if (masks.size > 600) masks.delete(masks.keys().next().value);
    return m;
  };
  const Layer = L.GridLayer.extend({
    createTile(t, done) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 256;
      // each tile in its own small task, so a fresh area doesn't freeze the map while the land/sea masks are worked out
      setTimeout(() => { paint(cv, t); done(null, cv); }, 0);
      return cv;
    }
  });
  const paint = (cv, t) => {
    {
      const ctx = cv.getContext('2d'), { S, B, cellOf, ext } = maskFor(t);
      const bandOf = new Map();
      for (let r = 0; r < B; r++) for (let q = 0; q < B; q++) {
        const n = cellOf[r * B + q];
        if (n < 0) continue;
        let b = bandOf.get(n);
        if (!b) bandOf.set(n, b = clarityBand(clarityKdFn ? clarityKdFn(n) : f.kd[n]));
        ctx.globalAlpha = b.alpha * (fade[f.q?.[n] ?? 0] ?? 1) * (ext[r * B + q] ? 0.9 : 1);
        ctx.fillStyle = b.color; ctx.fillRect(q * S, r * S, S, S);
      }
    }
  };
  return new Layer({ pane: 'clarity', minZoom: 11, maxZoom: 21, opacity: 1, interactive: false, updateWhenZooming: false, keepBuffer: 1 });
}

function syncClarity(on) {
  // satellite clarity picture (rebuilt when a new satellite day arrives); from zoom 11 the shoreline-cut version;
  // shifted to the time-bar hour by the forecast swell, wind and rain unless "satellite photo only" is picked
  const tHour = Math.floor(selectedTime() / 3600e3) * 3600e3;
  const kdFn = on.clarity && state.clarity ? clarityEstimateFor(tHour) : null;
  // skip repainting when no square changes colour from the last hour shown (most time-bar steps)
  let sig = 'photo';
  if (kdFn) { const f = state.clarity.fine; let h = 0; for (let n = 0; n < f.idx.length; n++) h = (h * 31 + Math.round(kdFn(n) * 1000)) | 0; sig = 'e' + h; }
  const estKey = sig;
  clarityT = kdFn ? tHour : null;
  const zoomedIn = map.getZoom() >= 11 && state.clarity?.fine?.idx?.length && shoreData();
  if (on.clarity && state.clarity && !lite() && zoomedIn) {
    const ck = `${state.clarity.fine.newest}|${state.clarity.fine.idx.length}`;
    if (clarityShore?._key !== ck) { clarityShore?.remove(); clarityKdFn = kdFn; clarityShore = makeClarityShore(state.clarity); if (clarityShore) { clarityShore._key = ck; clarityShore._est = estKey; } }
    if (clarityLayer && map.hasLayer(clarityLayer)) map.removeLayer(clarityLayer);
    if (clarityShore && clarityShore._est !== estKey) {   // new hour on the time bar: repaint (short pause while dragging)
      clarityKdFn = kdFn; clarityShore._est = estKey;
      clearTimeout(clarityRedrawTimer); clarityRedrawTimer = setTimeout(() => clarityShore?.redraw(), 250);
    }
    if (clarityShore && !map.hasLayer(clarityShore)) clarityShore.addTo(map);
    clarityLegend(true);
    return;
  }
  if (clarityShore && map.hasLayer(clarityShore)) map.removeLayer(clarityShore);
  if (on.clarity && state.clarity && !lite()) {
    const ck = `${state.clarity.date}|${state.clarity.fine?.newest || ''}|${state.coast?.points?.length || 0}|${sig}`;
    if (clarityLayer?._key !== ck) {
      clarityLayer?.remove();
      const im = clarityImage(state.clarity, state.coast?.points || [], 12, kdFn);
      clarityLayer = window.L.imageOverlay(im.url, im.bounds, { opacity: 1, pane: 'clarity', className: 'clarity-img', interactive: false, attribution: /NASA/.test(state.clarity?.dataset || '') ? 'Water clarity: NASA OB.DAAC (VIIRS Kd490)' : 'Water clarity: NOAA CoastWatch (VIIRS/OLCI Kd490)' });
      clarityLayer._key = ck;
    }
    if (!map.hasLayer(clarityLayer)) clarityLayer.addTo(map);
    clarityLegend(true);
  } else { if (clarityLayer) map.removeLayer(clarityLayer); clarityLegend(false); }
}
