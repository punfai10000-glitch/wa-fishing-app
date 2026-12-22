import { loadStatic, loadConditions } from './data.js';
import { loadShore, snapPinsToShore } from './shore.js';
import { evaluate } from './engine.js';
import * as store from './storage.js';
import { fmtAge } from './units.js';
import { esc } from './ui.js';
import { initMap, refreshMap, showMap } from './map.js';
import { initActSwipe } from './actswipe.js';
import { initTabbar } from './tabbar.js';
import { initSheet, closeSheet } from './sheet.js';
import { renderLocation } from './views/location.js';
import { loadCoastPoints, loadCoastConditions, nearestCoastPoint, liveJson } from './coast.js';
import { loadBuoys, loadBomObs, nearestStation, nearestBuoy } from './buoys.js';
import { loadBomWarnings, warningsAt, loadLiveStatus, loadBomCwf, bomForecastWind } from './bomwarn.js';
import { loadTides, loadClarity, clarityAt } from './ocean.js';
import { loadTargets, seasonGuide, guideCovers } from './targets.js';
import { zoneHitsFor, legalStatus } from './zones.js';
import { loadOsmSpots, loadSpeciesSpots } from './osmspots.js';
import { setCoastPoints } from './amenities.js';

export const state = {
  data: null,
  cond: { byId: {}, fetchedAt: null, stale: true, errors: [] },
  coast: { points: [], byId: {}, fetchedAt: null, errors: [] },
  buoys: null,
  bom: null,
  bomCwf: null,
  osmSpots: [],
  tapLoc: null, tapCond: null,
  showOsm: store.get('showOsm', true),
  activity: store.get('activity', 'shore'),
  species: '',
  region: '',
  favOnly: false,
  loading: true,
  evalCache: new Map()
};

const sunFn = (d, lat, lng) => window.SunCalc.getTimes(d, lat, lng);

export function getLoc(id) {
  if (state.tapLoc && state.tapLoc.id === id) return state.tapLoc;
  return state.data.locations.find(l => l.id === id) || state.osmSpots.find(p => p.id === id) || state.coast.points.find(p => p.id === id) || null;
}

export function evalFor(loc, activity = state.activity, { fullHistory = false } = {}) {
  let src = loc.tap && state.tapCond ? state.tapCond : loc.virtual || loc.condFrom ? state.coast : state.cond;
  let id = loc.condFrom || loc.id;
  // a spot's own forecast didn't load (e.g. Open-Meteo limiting this device): use the nearest coast point's hourly file
  if (src === state.cond && !state.cond.byId?.[loc.id]?.length && state.coast?.byId) {
    const n = nearestCoastPoint(loc.geometry.coordinates[1], loc.geometry.coordinates[0], 15);
    if (n && state.coast.byId[n.p.id]?.length) { src = state.coast; id = n.p.id; }
  }
  // a forecast point that the hourly job hasn't fetched yet (newly added): use the nearest point that has data
  if (src === state.coast && !state.coast.byId?.[id]?.length && state.coast?.byId) {
    const n = nearestCoastPoint(loc.geometry.coordinates[1], loc.geometry.coordinates[0], 20, p => state.coast.byId[p.id]?.length);
    if (n) id = n.p.id;
  }
  const key = `${loc.id}|${activity}|${fullHistory ? 'all|' : ''}${src.fetchedAt}|${id}|${state.bomWarn?.fetched_at || ''}|${state.bomCwf?.fetched_at || ''}|${state.bom?.generated_at || ''}|${state.buoys?.generated_at || ''}`;
  if (!state.evalCache.has(key)) {
    // satellite water clarity for this spot (used by the spearfishing visibility estimate)
    if (state.clarity && loc._satFor !== (state.clarity.fine?.newest || state.clarity.date)) {
      const [lng, lat] = loc.geometry.coordinates;
      loc.sat = loc.estuary ? null : clarityAt(state.clarity, loc.sea?.[0] ?? lat, loc.sea?.[1] ?? lng); loc._satFor = state.clarity.fine?.newest || state.clarity.date;
    }
    state.evalCache.set(key, evaluate(loc, src.byId[id], activity, {
      thresholds: state.data.thresholds, rules: state.data.rules, zones: state.data.zones, fullHistory,
      staleSources: ((src === state.cond ? state.cond.stale : !src.fetchedAt || Date.now() - src.fetchedAt > 4 * 3600e3) ? 1 : 0) + (Object.values(state.liveStatus?.sources || {}).some(v => v.critical && v.state !== 'ok') ? 1 : 0), sunFn, species: state.species || null,
      seasonFn: (l, m, sp) => seasonGuide(l, m, sp, activity),
      warningsFn: (l, t) => warningsAt(state.bomWarn, l.geometry.coordinates[1], l.geometry.coordinates[0], t),
      legalFn: (l, a) => legalStatus(state.data.zones, l, a),
      measuredFn: l => measuredWindNear(l),
      bomFloorFn: (l, t) => bomForecastWind(state.bomCwf, l.geometry.coordinates[1], l.geometry.coordinates[0], t),
      measuredWavesFn: l => measuredWavesNear(l),
      zoneHits: l => zoneHitsFor(state.data.zones, l)
    }));
  }
  return state.evalCache.get(key);
}

// BOM station measuring wind within 25 km of the spot, reading less than 90 minutes old
function measuredWindNear(loc) {
  const st = nearestStation(state.bom, loc.geometry.coordinates[1], loc.geometry.coordinates[0], 25);
  if (!st || st.s.wind_kmh == null || !(Date.now() - Date.parse(st.s.time) < 90 * 60000)) return null;
  return { site: st.s.site, km: st.d, wind_kmh: st.s.wind_kmh, gust_kmh: st.s.gust_kmh ?? null, time: st.s.time };
}

// DoT wave buoy within 50 km whose reading came with the model forecast at the buoy (fc_hs) — see engine.js
function measuredWavesNear(loc) {
  const nb = nearestBuoy(state.buoys, loc.geometry.coordinates[1], loc.geometry.coordinates[0], 50);
  if (!nb || nb.b.hs == null || nb.b.fc_hs == null) return null;
  return { site: nb.b.site, km: nb.d, hs: nb.b.hs, fc_hs: nb.b.fc_hs, time: Date.parse(nb.b.time) };
}

export function visibleLocations({ ignoreRegion = false } = {}) {
  const favs = store.favourites();
  const all = state.showOsm ? [...state.data.locations, ...state.osmSpots] : state.data.locations;
  return all.filter(l =>
    (ignoreRegion || !state.region || l.region === state.region) &&
    (!state.favOnly || favs.has(l.id)) &&
    (!state.species || (l.species_evidence || []).some(e => e.species === state.species) || guideCovers(l, state.species, state.activity))
  );
}

export function setActivity(a) {
  state.activity = a;
  state.mapView = 'spots';
  store.set('activity', a);
  syncToggles();
  // let the switch and the wipe start smoothly; redraw the map once the wipe covers the screen
  setTimeout(() => rerender({ keepCache: true }), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300);
}

// Map views: Fishing / Spear show spots & conditions; Weather shows only wind, swell and buoys.
export function syncToggles() {
  document.querySelectorAll('[data-activity-toggle] button').forEach(b => b.setAttribute('aria-pressed',
    String(b.dataset.view ? state.mapView === b.dataset.view : state.mapView !== 'weather' && b.dataset.activity === state.activity)));
  // the sliding highlight follows the activity; it hides in the Weather view (a Layers choice)
  document.querySelectorAll('[data-activity-toggle]').forEach(g => { g.dataset.active = state.mapView === 'weather' ? 'weather' : state.activity; });
  const wc = document.getElementById('weather-chip'); if (wc) wc.hidden = state.mapView !== 'weather';
  setMode(state.activity === 'spear' && state.mapView !== 'weather' ? 'spear' : 'fish');
}

// Spearfishing has its own darker "hunter" look (Chloe, 15 Dec). Switching wipes the new look across the screen
// behind a glowing line, like a before/after compare slider: Fishing -> Spear sweeps right to left, back again left to right.
let modeNow = null;
function setMode(m) {
  const root = document.documentElement;
  if (modeNow === m) return;
  const first = modeNow == null; modeNow = m;
  const apply = () => root.classList.toggle('mode-spear', m === 'spear');
  if (first || matchMedia('(prefers-reduced-motion: reduce)').matches || !document.body.animate) return apply();
  const toSpear = m === 'spear';
  // Only transform and opacity are animated (they run on the phone's graphics chip, so the sweep stays smooth even
  // while the map is busy); the old clip-path + backdrop blur version stuttered.
  const w = document.createElement('div'); w.className = 'mode-wipe ' + (toSpear ? 'to-spear' : 'to-fish');
  w.innerHTML = '<div class="mw-panel"><i class="mw-line"></i></div>' + Array.from({ length: 12 }, () => '<b class="mw-dot"></b>').join('');
  document.body.append(w);
  const D = 460, ease = 'cubic-bezier(.65,0,.35,1)';
  w.querySelector('.mw-panel').animate([{ transform: `translateX(${toSpear ? 100 : -100}%)` }, { transform: 'translateX(0)' }], { duration: D, easing: ease, fill: 'forwards' });
  w.querySelectorAll('.mw-dot').forEach(d => {
    const delay = Math.random() * D * .8, x0 = toSpear ? 100 - delay / D * 100 : delay / D * 100;
    d.style.top = Math.random() * 100 + '%'; d.style.left = x0 + '%';
    const dx = (toSpear ? 1 : -1) * (30 + Math.random() * 90), dy = (Math.random() - .5) * 60;
    d.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${dx}px,${dy}px) scale(.3)`, opacity: 0 }], { duration: 480, delay, easing: 'ease-out', fill: 'both' });
  });
  setTimeout(apply, D * 0.6);
  setTimeout(() => w.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).finished.then(() => w.remove()), D);
}
document.getElementById('weather-chip')?.addEventListener('click', () => { state.mapView = 'spots'; syncToggles(); rerender(); });

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-activity-toggle] button');
  if (!btn) return;
  if (btn.dataset.view) { state.mapView = btn.dataset.view; syncToggles(); rerender(); }
  else { if (btn.dataset.activity !== state.activity) import('./sfx.js').then(m => (btn.dataset.activity === 'spear' ? m.shoot : m.reel)()); setActivity(btn.dataset.activity); }
});

function banners() {
  const out = [];
  const d = state.data;
  if (store.get('offlineMode')) { const pk = store.get('offlinePack'); out.push(['warn', `Offline mode: using what you downloaded${pk?.at ? ` on ${new Date(pk.at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}. Switch it off in Me when you have signal.`]); }
  else if (!navigator.onLine) out.push(['warn', 'You are offline. Showing the last data saved on this device.']);
  if (state.cond.fetchedAt && state.cond.stale) out.push(['warn', `Forecast data is out of date (updated ${fmtAge(state.cond.fetchedAt)}). Scores have lower confidence.`]);
  if (!state.loading && !state.cond.fetchedAt && !state.coast?.fetchedAt) out.push(['danger', 'Forecast data could not be loaded. Conditions and scores are Unknown.', null, 'retry']);
  if (state.cond.fetchedAt) for (const err of state.cond.errors || []) out.push(['warn', `${err}. Affected values show as Unknown.`]);
  // hourly live data: per-source age from status.json (the hourly job keeps old files when a source fails)
  const ls = state.liveStatus;
  if (ls) {
    const runAge = (Date.now() - Date.parse(ls.generated_at)) / 3600e3;
    const NAMES = { coast_forecast: 'coast forecast', bom_warnings: 'BOM wind warnings', bom_obs: 'BOM measured wind', bom_cwf: 'BOM coastal waters forecast', buoys: 'wave buoys', tides: 'measured tide', clarity: 'water clarity' };
    if (runAge > 3) out.push(['warn', `Live data hasn't updated for ${Math.round(runAge)} hours (the hourly job may be paused). Measured values and warnings may be out of date.`]);
    else {
      const bad = Object.entries(ls.sources || {}).filter(([, v]) => v.state !== 'ok');
      if (bad.length) out.push(['warn', `Out of date: ${bad.map(([k, v]) => `${NAMES[k] || k} (${v.age_h == null ? 'failed' : Math.round(v.age_h) + ' h old'})`).join(', ')}. Those values may not match conditions now.`]);
    }
  }
  if (d && d.locations.some(l => l.status === 'demo')) out.push(['info', 'Early preview: spot details are still being verified. Treat locations as approximate.', 'demo']);
  if (d && d.thresholds.some(t => t.status === 'draft')) out.push(['info', 'Safety limits are drafts pending review. Always judge conditions on site.', 'draft']);
  else if (d && d.thresholds.some(t => t.status === 'researched')) out.push(['info', 'Safety limits follow BOM, Transport WA and Recfishwest guidance, but nobody has checked them on site. Always judge conditions yourself.', 'researched']);
  const dismissed = new Set(store.get('dismissed', []));
  const shown = out.filter(([, , key]) => !key || !dismissed.has(key));
  const urgent = shown.filter(([cls]) => cls !== 'info'), info = shown.filter(([cls]) => cls === 'info');
  document.getElementById('banners').innerHTML =
    urgent.map(([cls, msg, key, act]) => `<div class="banner ${cls}"><span>${esc(msg)}</span>${act === 'retry' ? '<button data-retry class="btn ghost">Retry</button>' : ''}${key ? `<button data-dismiss="${key}" aria-label="Dismiss">✕</button>` : ''}</div>`).join('');
  // "Early version" notes: a chip under the Fishing/Spear/Weather switch — the very top edge of an iPhone screen is hard to tap
  state.infoNotes = info;   // shown on My Fishing (the map stays clear)
  const slot = document.getElementById('notes-slot');
  if (slot) slot.innerHTML = info.length ? `<details class="notes-chip"><summary>ℹ Early version · ${info.length} note${info.length > 1 ? 's' : ''}</summary>
      <div class="notes-panel">${info.map(([, msg]) => `<p>${esc(msg)}</p>`).join('')}
      <button data-dismiss="${info.map(i => i[2]).join(',')}" class="btn">Got it, hide</button></div></details>` : '';
}

for (const id of ['banners', 'notes-slot']) document.getElementById(id)?.addEventListener('click', e => {
  if (e.target.closest('[data-retry]')) { e.target.closest('[data-retry]').textContent = 'Retrying…'; refreshConditions(true); return; }
  const k = e.target.closest('[data-dismiss]')?.dataset.dismiss;
  if (!k) return;
  store.set('dismissed', [...new Set([...store.get('dismissed', []), ...k.split(',')])]);
  banners();
});

// Pages other than the map load only when first opened (faster start on phones)
const lazy = (file, fn, extra) => async (v, arg) => (await import(`./views/${file}.js`))[fn](v, extra ?? arg);
const ROUTES = {
  map: () => null,
  spots: lazy('spots', 'renderSpots'),
  live: lazy('live', 'renderLive'),
  fish: lazy('fish', 'renderFish'),
  fishid: lazy('fish', 'renderFish', 'id'),
  rules: lazy('fish', 'renderFish', 'rules'),
  more: lazy('more', 'renderMore'),
  // Plan tab (Chloe, 16 Dec): journeys — plan a day of areas on the map
  plan: async v => { const m = await import('./journey.js'); v.innerHTML = '<h1>Plan</h1><div id="journeys-card"></div>'; const box = v.querySelector('#journeys-card'); const paint = () => { box.innerHTML = m.journeysCardHTML(); m.wireJourneysCard(box, paint); }; paint(); },
  measure: lazy('measure', 'renderMeasure'),
  diary: lazy('diary', 'renderDiary'),
  key: lazy('key', 'renderKey'),
  pipis: lazy('pipis', 'renderPipis'),
  loc: renderLocation
};

function route() {
  const [, name = 'map', arg] = (location.hash || '#/map').split('/');
  const view = document.getElementById('view');
  // 4 tabs: Map · Spots (forecast list, live, spot pages) · Fish (library, ID, rules, pipis) · Me (diary, saved, measure, map key & help, settings)
  const tab = ({ loc: 'spots', live: 'spots', fishid: 'fish', rules: 'fish', pipis: 'fish', measure: 'more', diary: 'more', key: 'more' }[name] || name);
  if (name !== 'loc') try { sessionStorage.setItem('lastTab', name); } catch { /* ignore */ }
  document.querySelectorAll('#tabbar a').forEach(a => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });

  // the Pipis page borrows the map's time bar: put it back in the map BEFORE this page is cleared (synchronously),
  // then let the map catch up on any time change it skipped while hidden
  const docked = document.querySelector('.timebar-wrap.tb-docked');
  if (docked) { docked.classList.remove('tb-docked'); document.getElementById('map-wrap').appendChild(docked); }
  import('./coastmap.js').then(m => m.undockTimeBar());
  if (name === 'map' || !ROUTES[name]) {
    view.hidden = true;
    showMap(true);
    return;
  }
  closeSheet(true);
  showMap(false);
  view.hidden = false;
  if (!state.data) { view.innerHTML = '<p class="muted">Loading…</p>'; return; }
  view.innerHTML = '';
  view.scrollTop = 0;
  view.classList.add('view-enter'); clearTimeout(route._t); route._t = setTimeout(() => view.classList.remove('view-enter'), 400);
  Promise.resolve(ROUTES[name](view, arg)).catch(e => { view.innerHTML = `<div class="card">This page couldn't load (${esc(e.message)}). Check your connection and try again.</div>`; });
}

export function rerender({ keepCache = false } = {}) {
  // The cache key already holds the activity, species and data times; switching Fishing/Spear keeps it so going
  // back and forth doesn't redo every spot (that was the switch lag)
  if (!keepCache || state.evalCache.size > 40000) state.evalCache.clear();
  banners();
  if (state.data) refreshMap();
  const [, name = 'map'] = (location.hash || '#/map').split('/');
  if (name !== 'map') route();
}

async function refreshConditions(force = false) {
  state.cond = await loadConditions(state.data.locations, { force, coastPoints: state.coast.points });
  state.loading = false;
  rerender();
  if (!force) { loadingMsg('Loading coast colours and live readings…', true); setTimeout(() => loadingMsg(null), 20000); }
  // Coastline + measured buoys load after the main spots so the app is usable sooner
  const [coast, buoys, bom, tides, clarity, bomWarn, liveStatus, bomCwf] = await Promise.all([loadCoastConditions(force), loadBuoys(force), loadBomObs(force), loadTides(), loadClarity(), loadBomWarnings(), loadLiveStatus(), loadBomCwf()]);
  state.coast = { points: state.coast.points, ...coast };
  state.buoys = buoys;
  state.bom = bom;
  state.tides = tides;
  state.clarity = clarity;
  state.bomWarn = bomWarn;
  state.bomCwf = bomCwf;
  state.liveStatus = liveStatus;
  banners();
  rerender();
  loadingMsg(null);
  setTimeout(warmOther, 4000);
}

// In spare moments, work out the other activity (Spear if you're on Fishing) for the coast and spots, a little at a
// time, so the first switch doesn't stall
function warmOther() {
  const other = state.activity === 'spear' ? 'shore' : 'spear';
  const items = [...(state.data.locations || []), ...(state.osmSpots || []), ...(state.coast.points || [])];
  const idle0 = window.requestIdleCallback || (f => setTimeout(() => f({ timeRemaining: () => 8 }), 50));
  const idle = f => idle0(f, { timeout: 4000 });
  let i = 0;
  const step = dl => {
    while (i < items.length && dl.timeRemaining() > 2) { try { evalFor(items[i], other); } catch { /* skip */ } i++; }
    if (i < items.length) idle(step); else import('./coastmap.js').then(m => m.warmCoast(other));
  };
  idle(step);
}

// "Loading…" on the map while the app starts (Chloe, 15 Dec: the first open was just empty)
function loadingMsg(text, small = false) {
  const el = document.getElementById('map-loading'); if (!el) return;
  if (!text) { el.classList.add('done'); setTimeout(() => { el.hidden = true; }, 300); return; }
  el.hidden = false; el.classList.remove('done'); el.classList.toggle('small', small);
  el.querySelector('.ml-text').textContent = text;
}

async function boot() {
  // "Before you go fishing": shown until you tap "I understand", and again only when its text changes (ACK_VERSION).
  // Closing it with Escape doesn't count as understood, so it shows again next time.
  const ACK_VERSION = 2;   // 2 = added the wild-shellfish toxin line (3 Dec 2026)
  const ack = document.getElementById('ack');
  if (store.get('ackVersion') !== ACK_VERSION) {
    ack.showModal?.();
    document.getElementById('ack-ok').addEventListener('click', () => { store.set('ack', Date.now()); store.set('ackVersion', ACK_VERSION); ack.close(); });
  }
  // ask the browser to keep this app's saved data (diary, spots, settings) instead of clearing it when space is low
  try { navigator.storage?.persist?.(); } catch { /* not supported */ }
  import('./sync.js').then(m => m.initSync()).catch(() => {});
  initActSwipe(setActivity);
  import('./offline.js').then(m => { m.tellWorker(); navigator.serviceWorker?.addEventListener?.('controllerchange', m.tellWorker); });
  initTabbar({ onRetap: tab => { if (tab === 'map') closeSheet(); else { const v = document.getElementById('view'); v?.scrollTo?.({ top: 0, behavior: 'smooth' }); window.scrollTo({ top: 0, behavior: 'smooth' }); } } });
  syncToggles();
  try {
    // independent downloads in parallel
    loadingMsg('Loading fishing spots…');
    liveJson();   // start the 3 MB hourly forecast download now; the conditions load later reuses it
    const shoreP = loadShore();
    [state.data, , state.coast.points] = await Promise.all([loadStatic(), loadTargets(), loadCoastPoints()]);
    setCoastPoints(state.coast.points);
    const [osm, , evSpots] = await Promise.all([loadOsmSpots(state.coast.points), shoreP, loadSpeciesSpots(state.coast.points)]);
    // evidence spots first; drop an OSM spot sitting on top of one (within 150 m)
    state.osmSpots = [...evSpots, ...osm.filter(o => !evSpots.some(e => Math.hypot((e.geometry.coordinates[0] - o.geometry.coordinates[0]) * 0.85, e.geometry.coordinates[1] - o.geometry.coordinates[1]) * 111 < 0.15))];
    snapPinsToShore([...state.data.locations, ...state.osmSpots]);
  } catch (e) {
    loadingMsg(null);
    document.getElementById('banners').innerHTML = `<div class="banner danger"><span>Could not load app data (${esc(e.message)}). Check your connection.</span><button onclick="location.reload()">Retry</button></div>`;
    return;
  }
  window.addEventListener('hashchange', route);
  try { initSheet(); import('./where.js').then(m => m.initWhere()); initMap(); import('./pins.js').then(m => m.renderRail()); }
  catch (e) {
    console.error(e);
    document.getElementById('banners').insertAdjacentHTML('afterbegin', `<div class="banner danger"><span>The map couldn't start (${esc(e.message)}). Pull down to refresh, or close and reopen the app.</span><button onclick="location.reload()">Reload</button></div>`);
  }
  route();
  banners();
  loadingMsg('Loading wind, waves and tides…');
  await refreshConditions();
  setInterval(() => refreshConditions(), 15 * 60 * 1000);
  window.addEventListener('online', () => refreshConditions(true));
  window.addEventListener('offline', banners);
}

export const actions = { refresh: () => refreshConditions(true) };

import('./hscroll.js').then(m => m.initHScroll()).catch(() => {});   // mouse users: wheel + ‹ › on sideways strips
if ('serviceWorker' in navigator && (location.protocol === 'https:' || localStorage.getItem('wafi.devSW'))) {   // devSW: test the worker on localhost
  // The worker serves the app from the phone, so when a new version takes over, reload once to use it:
  // straight away in the first few seconds, otherwise the next time the app comes back to the screen
  const hadController = !!navigator.serviceWorker.controller, started = Date.now();
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || window.__wafiReloading) return;
    const go = () => { if (window.__wafiReloading) return; window.__wafiReloading = true; location.reload(); };
    if (Date.now() - started < 8000) go();
    else document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') go(); });
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot();
