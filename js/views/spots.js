import { legalStatus } from '../zones.js';
import { state, evalFor, visibleLocations, rerender } from '../app.js';
import { REGIONS, TYPE_LABELS } from '../config.js';
import { esc, pill, scoreBadge, confText, activityToggle, bestTimeText } from '../ui.js';
import { band, BAND_LABEL } from '../scoring/score.js';
import { nextSafe, whenText } from '../verdict.js';
import { findPlaces, kmBetween } from '../places.js';
import { search as searchNames, loadPlaceIndex, placeIndex } from '../search.js';
import { plainify } from '../plain.js';
import { showSpotOnMap, showPlaceOnMap, setTargetSpecies, refreshMap } from '../map.js';
import { selectedTime, setSelectedTime, MAX_H } from '../coastmap.js';
import { guideSpecies, likelyTargets, LEVEL_LABEL } from '../targets.js';
import { fmtDateTime } from '../units.js';
import * as store from '../storage.js';

const ORDER = { good: 0, fair: 1, poor: 2, unknown: 3, blocked: 4 };
const HOUR = 3600e3;
let mini = null;
let openAreas = null;   // areas opened on the Best spots list (first visit: the best area)
const shown = new Map();   // area -> how many spots are showing
const spCache = new Map();   // spot|species|activity|hour -> best time for that species
let panel = null;   // which pill panel is open on Best spots: 'time' | 'fish' | 'filter' | null

// "Now" line for a card: what it's like now and when it's best / next safe — in plain words
function nowLine(ev) {
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  const hr = ev.hourly?.find(h => h.t === now);
  if (!hr) return '';
  if (hr.blocked) {
    const ns = hr.blockKind === 'legal' ? null : nextSafe(ev, now);
    const what = { legal: '⛔ Not allowed here', dark: '🌙 Too dark now', safety: '🚫 Not safe now' }[hr.blockKind] || '🚫 Not safe now';
    return `<div class="small"><strong>${what}</strong>${ns ? ` · ${hr.blockKind === 'dark' ? 'next OK daylight time' : 'safer'}: <strong>${whenText(ns.start, ns.end)}</strong> (about ${ns.score})` : hr.blockKind === 'legal' ? '' : ' · no safer time in the forecast yet'}</div>`;
  }
  return `<div class="small"><strong>Now: ${hr.score == null ? "Unknown (no wind/wave forecast)" : `${BAND_LABEL[band(hr.score)]} ${hr.score}`}</strong>${hr.cautions?.length ? ' · ⚠ take care' : ''} · ${bestTimeText(ev, now)}</div>`;
}

const isChecked = l => l.status === 'active' && !l.osm && !l.virtual;

// Redraw just this page (fast), and let the hidden map catch up in a spare moment. A full rerender() also rebuilt the
// map every tap, which made the filters feel stuck (Chloe, 15 Dec).
let mapLater = 0;
function redraw(view, { mapToo = false } = {}) {
  renderSpots(view);
  if (mapToo) { clearTimeout(mapLater); mapLater = setTimeout(() => (window.requestIdleCallback || (f => f()))(() => refreshMap()), 400); }
}
export function renderSpots(view) {
  const favs = store.favourites();
  const near = state.near;   // { name, lat, lng } chosen in the search box
  let rows = visibleLocations({ ignoreRegion: !!near })
    .map(l => ({ l, ev: evalFor(l), d: near ? kmBetween(near.lat, near.lng, l.geometry.coordinates[1], l.geometry.coordinates[0]) : null }))
    .filter(x => x.ev.applicable !== false)
    // Spear: places where spearfishing isn't allowed aren't listed at all (Chloe, 17 Dec)
    .filter(x => state.activity !== 'spear' || legalStatus(state.data.zones, x.l, 'spear').state !== 'blocked');
  if (near) rows = rows.filter(x => x.d <= 40);
  // species picked: keep only spots where the seasonal guide gives it a good or possible chance in the next 24 h,
  // and say when (the habitat-only check kept almost every spot, so picking a species seemed to do nothing)
  if (state.species) {
    // which spots give the picked species a good/possible chance in the next 24 h, and when. Checked every 3 h and cached
    // (every hour for ~1,000 spots froze the page for seconds when a species was tapped — Chloe, 15 Dec)
    const now = Math.floor(Date.now() / HOUR) * HOUR;
    rows = rows.map(x => {
      const ck = `${x.l.id}|${state.species}|${state.activity}|${now}|${x.ev.hourly?.length || 0}`;
      if (!spCache.has(ck)) {
        let best = null;
        for (const h of x.ev.hourly || []) {
          if (h.t < now || h.t > now + 24 * HOUR || h.blocked || ((h.t - now) / HOUR) % 3) continue;
          const t = likelyTargets(x.l, h, state.activity, { max: 20, zones: state.data.zones }).find(s => s.id === state.species);
          if (t && (t.level === 'good' || t.level === 'possible') && (!best || t.score > best.t.score)) { best = { t, at: h.t }; if (t.level === 'good') break; }
        }
        spCache.set(ck, best);
        if (spCache.size > 20000) spCache.clear();
      }
      return { ...x, sp: spCache.get(ck) };
    }).filter(x => x.sp);
  }
  // Only CHECKED spots are ranked by conditions. Unchecked ones (starter 'demo' spots, OpenStreetMap) are listed by
  // place, not as recommendations — their position, exposure and access haven't been verified.
  const checked = rows.filter(x => isChecked(x.l)), unchecked = rows.filter(x => !isChecked(x.l));
  const spFirst = (a, b) => state.species ? ((b.sp?.t.level === 'good') - (a.sp?.t.level === 'good')) : 0;
  checked.sort(near ? (a, b) => spFirst(a, b) || (ORDER[a.ev.band] - ORDER[b.ev.band]) || (a.d - b.d) : (a, b) => spFirst(a, b) || (ORDER[a.ev.band] - ORDER[b.ev.band]) || ((b.ev.score ?? -1) - (a.ev.score ?? -1)));
  const regionIdx = Object.keys(REGIONS);
  unchecked.sort(near ? (a, b) => a.d - b.d : (a, b) => (regionIdx.indexOf(a.l.region) - regionIdx.indexOf(b.l.region)) || a.l.name.localeCompare(b.l.name));
  const act = state.activity === 'spear' ? 'spearfishing' : 'shore fishing';
  const speciesOpts = guideSpecies(state.activity);
  // Grouped by area (Chloe, 15 Dec: "Best spots looks very crowded … slowly expand"): one line per area with its best
  // spot; tap the area to see its spots, a few at a time. Scores shown are NOW; the best time is the small line.
  // the time picked on this page (or on the map) — the same time everywhere in the app
  const realNow = Math.floor(Date.now() / HOUR) * HOUR;
  const now = Math.floor(selectedTime() / HOUR) * HOUR;
  const nowOf = ev => ev.hourly?.find(h => h.t === now);
  const nowScore = x => { const h = nowOf(x.ev); return !h || h.blocked || h.score == null ? -1 : h.score; };
  const rank = (a, b) => (isChecked(b.l) - isChecked(a.l)) || (near ? 0 : nowScore(b) - nowScore(a)) || (near ? a.d - b.d : 0) || (spFirst(a, b));
  const pillOf = x => {
    const h = nowOf(x.ev);
    if (!h) return '<span class="ar-score unknown">?</span>';
    if (h.blocked) return `<span class="ar-score blocked" title="${h.blockKind === 'legal' ? 'Not allowed' : h.blockKind === 'dark' ? 'Too dark' : 'Not safe'}">${{ legal: '⛔', dark: '🌙' }[h.blockKind] || '⚠'}</span>`;
    return `<span class="ar-score ${h.score == null ? 'unknown' : band(h.score)}">${h.score ?? '?'}</span>`;
  };
  const subOf = x => {
    const h = nowOf(x.ev), bits = [];
    if (x.d != null) bits.push(`${x.d.toFixed(1)} km`);
    bits.push(esc(TYPE_LABELS[x.l.type] ?? x.l.type ?? 'Spot'));
    if (x.sp) bits.push(`🎯 ${esc(x.sp.t.name)}`);
    if (h?.blocked) { const ns = h.blockKind === 'legal' ? null : nextSafe(x.ev, now); bits.push(h.blockKind === 'legal' ? 'Not allowed' : ns ? `OK ${whenText(ns.start, ns.end)}` : 'Not safe today'); }
    else if (x.ev.best && !(now >= x.ev.best.start && now < x.ev.best.end)) bits.push(`best ${fmtDateTime(x.ev.best.start).replace(/^\w+ \d+ \w+,? /, '')} (${x.ev.best.score})`);
    else if (x.ev.best) bits.push('best now');
    return bits.join(' · ');
  };
  const rowHTML = (x, i) => `<button class="ar-row" data-id="${esc(x.l.id)}">
      <span class="ar-rank">${i + 1}</span>
      <span class="ar-main"><b>${esc(x.l.name)}${favs.has(x.l.id) ? ' ★' : ''}</b><small>${subOf(x)}${isChecked(x.l) ? '' : ' · <i>not checked</i>'}</small></span>
      ${pillOf(x)}<span class="ar-chev" aria-hidden="true">›</span></button>`;
  const groups = new Map();
  for (const x of rows) { const k = near ? 'near' : (x.l.region || 'other'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  const gl = [...groups.entries()].map(([k, xs]) => { xs.sort(rank); return { k, xs, name: near ? `Within 40 km of ${near.name}` : (REGIONS[k]?.name || 'Other places'), best: xs[0] }; })
    .sort((a, b) => nowScore(b.best) - nowScore(a.best));
  if (!openAreas) openAreas = new Set(gl[0] ? [gl[0].k] : []);
  if (near) openAreas.add('near');
  const groupHTML = g => {
    const open = openAreas.has(g.k), n = shown.get(g.k) || 3;
    return `<section class="area${open ? ' open' : ''}" data-area="${esc(g.k)}">
      <button class="area-h" aria-expanded="${open}"><span class="area-tw" aria-hidden="true">▸</span>
        <span class="area-name"><b>${esc(g.name)}</b><small>${g.xs.length} spot${g.xs.length === 1 ? '' : 's'} · best: ${esc(g.best.l.name)}</small></span>${pillOf(g.best)}</button>
      ${open ? `<div class="area-body">${g.xs.slice(0, n).map(rowHTML).join('')}
        ${g.xs.length > n ? `<button class="area-more" data-more="${esc(g.k)}">+ ${Math.min(5, g.xs.length - n)} more <span class="muted">(${g.xs.length - n} left)</span></button>` : ''}</div>` : ''}
    </section>`;
  };
  const nFilters = [state.region && !near, state.favOnly, state.showOsm].filter(Boolean).length;

  view.innerHTML = `
    <div class="spots2">
      <h1>Best ${state.activity === 'spear' ? 'spearfishing' : 'fishing'} ${now === realNow ? 'now' : esc(whenLabel(now, realNow))}</h1>
      <div class="fc-search search-field">
        <input id="fc-q" type="search" placeholder="Near a town, campsite or beach…" autocomplete="off" value="${esc(near?.name ?? '')}" aria-label="Search a place">
        <ul id="fc-res" class="search-results" hidden></ul>
      </div>
      <div class="sp-bar">
        ${activityToggle(state.activity)}
      </div>
      <!-- one slim row of pills; each opens its own small panel (Chloe, 15 Dec: the page was too bulky) -->
      <div class="sp-pills" role="toolbar" aria-label="When, what and filters">
        <button class="sp-pill${panel === 'time' ? ' open' : ''}" data-panel="time" aria-expanded="${panel === 'time'}">🕒 ${esc(whenLabel(now, realNow))} ▾</button>
        <button class="sp-pill${panel === 'fish' ? ' open' : ''}${state.species ? ' set' : ''}" data-panel="fish" aria-expanded="${panel === 'fish'}">🐟 ${esc(speciesOpts.find(o => o.id === state.species)?.name || 'Any fish')} ▾</button>${state.species ? '<button class="sp-pill sp-pill-x" data-sp-clear aria-label="Clear the species">✕</button>' : ''}
        <button class="sp-pill${panel === 'filter' ? ' open' : ''}${nFilters ? ' set' : ''}" data-panel="filter" aria-expanded="${panel === 'filter'}">⚙ Filter${nFilters ? ` · ${nFilters}` : ''} ▾</button>
      </div>
      ${panel === 'time' ? `<div class="sp-panel">${timeBarHTML(now, realNow)}</div>` : ''}
      ${panel === 'fish' ? `<div class="sp-panel">${speciesChipsHTML(speciesOpts)}</div>` : ''}
      <div class="filters sp-filters sp-panel" ${panel === 'filter' ? '' : 'hidden'}>
        ${near ? '' : `<label class="sr" for="f-region">Area</label>
        <select id="f-region"><option value="">All areas</option>${Object.entries(REGIONS).map(([id, r]) => `<option value="${id}" ${state.region === id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`}
        <label class="check"><input type="checkbox" id="f-fav" ${state.favOnly ? 'checked' : ''}> ★ Favourites only</label>
        <label class="check" title="Spots from OpenStreetMap — not checked on site"><input type="checkbox" id="f-osm" ${state.showOsm ? 'checked' : ''}> Include ${state.osmSpots.length} unchecked spots</label>
      </div>
      ${near ? `<div class="near-bar"><span>📍 Near <strong>${esc(near.name)}</strong></span> <button class="btn ghost" id="fc-clear">✕ Clear</button></div>
        <div id="fc-map" class="fc-map" aria-label="Map of ${esc(near.name)} and nearby spots"></div>` : ''}
      <div id="list">
        ${gl.map(groupHTML).join('')}
        ${!rows.length ? `<div class="card muted">No spots ${near ? `within 40 km of ${esc(near.name)} for ${act}` : 'match these filters'}.</div>` : ''}
      </div>
      <p class="small muted fc-hint">Score = conditions right now (wind, waves, tide, light), 0–100 — not a fish count. "Not checked" spots come from OpenStreetMap: their position and access haven't been verified.</p>
    </div>`;
  view.querySelectorAll('[data-panel]').forEach(b => b.addEventListener('click', () => { panel = panel === b.dataset.panel ? null : b.dataset.panel; redraw(view); }));
  view.querySelector('#list').addEventListener('click', e => {
    const h = e.target.closest('.area-h');
    if (h) { const k = h.parentElement.dataset.area; openAreas.has(k) ? openAreas.delete(k) : openAreas.add(k); redraw(view); return; }
    const m = e.target.closest('[data-more]');
    if (m) { const k = m.dataset.more; shown.set(k, (shown.get(k) || 3) + 5); redraw(view); return; }
  });
  view.querySelector('#f-region')?.addEventListener('change', e => { state.region = e.target.value; redraw(view, { mapToo: true }); });
  wireTimeAndSpecies(view, realNow);
  view.querySelector('#f-fav').addEventListener('change', e => { state.favOnly = e.target.checked; redraw(view, { mapToo: true }); });
  view.querySelector('#f-osm').addEventListener('change', e => { state.showOsm = e.target.checked; store.set('showOsm', e.target.checked); redraw(view, { mapToo: true }); });
  view.querySelector('#fc-clear')?.addEventListener('click', () => { state.near = null; rerender(); });
  view.querySelector('#list').addEventListener('click', e => {
    if (e.target.closest('a')) return;
    const c = e.target.closest('[data-id]'); if (c) showSpotOnMap(c.dataset.id);
  });
  wireSearch(view);
  if (near) drawMini(view.querySelector('#fc-map'), near, rows.slice(0, 25));
}

function wireSearch(view) {
  const input = view.querySelector('#fc-q'), list = view.querySelector('#fc-res');
  let timer = null, seq = 0;
  const show = items => {
    list.innerHTML = items.map((p, i) => `<li><button data-i="${i}">${p.kind === 'spot' ? '🎣' : p.kind === 'region' ? '🗺' : '📍'} ${esc(p.name)}<small>${esc(p.sub || '')}</small></button></li>`).join('') || '<li class="small muted" style="padding:8px">No matches yet…</li>';
    list.hidden = false;
    list.onclick = e => {
      const b = e.target.closest('[data-i]'); if (!b) return;
      const p = items[+b.dataset.i];
      state.near = { name: p.name, lat: p.lat, lng: p.lng };
      list.hidden = true; rerender();
    };
  };
  loadPlaceIndex();
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    clearTimeout(timer);
    if (q.length < 2) { list.hidden = true; return; }
    // offline + typo-tolerant (js/search.js): areas, fishing spots and the weekly OpenStreetMap place list
    const local = searchNames([
      ...Object.values(REGIONS).filter(r => r.center).map(r => ({ kind: 'region', name: r.name, lat: r.center[0], lng: r.center[1], rank: -2 })),
      ...[...state.data.locations.map(l => [l, 2]), ...(state.osmSpots || []).map(l => [l, 9])].filter(([l]) => l.name)
        .map(([l, rank]) => ({ kind: 'spot', name: l.name, sub: REGIONS[l.region]?.name, lat: l.geometry.coordinates[1], lng: l.geometry.coordinates[0], rank })),
      ...placeIndex()
    ], q, 8);
    show(local);
    const my = ++seq;
    timer = setTimeout(async () => { const have = new Set(local.map(i => i.name.toLowerCase())); const pl = (await findPlaces(input.value.trim())).filter(p => !have.has(p.name.toLowerCase())); if (my === seq) show([...local, ...pl]); }, 600);
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') list.querySelector('button')?.click(); });
}

// small map of the chosen place with its nearby spots (tap a pin to open it on the big map)
function drawMini(el, near, rows) {
  if (!el || !window.L) return;
  const L = window.L;
  mini?.remove();
  mini = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, preferCanvas: true });
  L.tileLayer('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', { maxNativeZoom: 14, maxZoom: 17, attribution: 'Sentinel-2 cloudless by EOX' }).addTo(mini);
  const pts = [[near.lat, near.lng]];
  L.marker([near.lat, near.lng], { icon: L.divIcon({ className: 'place-pin', html: `<div class="place-dot">📍</div><span class="place-lbl">${esc(near.name)}</span>`, iconSize: [30, 30], iconAnchor: [15, 28] }) }).addTo(mini);
  for (const { l, ev } of rows) {
    const [lng, lat] = l.geometry.coordinates; pts.push([lat, lng]);
    const now = Math.floor(Date.now() / HOUR) * HOUR, hr = ev.hourly?.find(h => h.t === now);
    const cls = !hr ? 'unknown' : hr.blocked ? `blocked blk-${hr.blockKind || 'safety'}` : band(hr.score);
    const txt = !hr ? '?' : hr.blocked ? ({ legal: '⛔', safety: '⚠', dark: '🌙' }[hr.blockKind] || '✕') : hr.score ?? '?';
    L.marker([lat, lng], { title: l.name, icon: L.divIcon({ className: 'mk-wrap', html: `<div class="mk ${cls}">${txt}</div>`, iconSize: [38, 38], iconAnchor: [19, 19] }) })
      .on('click', () => showSpotOnMap(l.id)).addTo(mini);
  }
  const fit = () => { mini.invalidateSize(); mini.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 13 }); };
  fit(); requestAnimationFrame(() => setTimeout(fit, 50));
}

// ---- When? (the same time as the map's time bar) and What? (common species first) -----------------------------
const COMMON = {
  shore: ['australian_herring', 'southern_calamari', 'tailor', 'king_george_whiting', 'australian_salmon', 'blue_swimmer_crab'],
  spear: ['western_buffalo_bream', 'sea_sweep', 'silver_drummer', 'king_george_whiting', 'western_rock_lobster', 'purple_urchin']
};
let showAllSpecies = false;
const dayName = t => new Date(t).toLocaleDateString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short' });
const hourName = t => new Date(t).toLocaleTimeString('en-AU', { timeZone: 'Australia/Perth', hour: 'numeric' }).replace(' ', '').toLowerCase();
function whenLabel(t, realNow) {
  if (t === realNow) return 'now';
  const d = Math.floor((t + 8 * HOUR) / 86400e3) - Math.floor((realNow + 8 * HOUR) / 86400e3);
  return `${d === 0 ? 'today' : d === 1 ? 'tomorrow' : dayName(t)} ${hourName(t)}`;
}
function timeBarHTML(t, realNow) {
  const off = Math.round((t - realNow) / HOUR), days = [];
  for (let i = 0; i < 7; i++) {
    const midnight = Math.floor((realNow + 8 * HOUR) / 86400e3 + i) * 86400e3 - 8 * HOUR;
    const start = i === 0 ? realNow : midnight + 6 * HOUR;   // later days jump to 6 am
    const on = t >= (i === 0 ? realNow : midnight) && t < midnight + 86400e3;
    days.push(`<button type="button" data-sp-day="${start}" aria-pressed="${on}"${i >= 4 ? ' class="tb-far" title="4+ days ahead: a rough guide"' : ''}>${i === 0 ? 'Today' : dayName(start)}</button>`);
  }
  return `<div class="sp-time" role="group" aria-label="When">
    <div class="sp-time-h"><span>When: <b id="sp-tl">${esc(whenLabel(t, realNow))}</b></span>${off ? '<button type="button" class="sp-now" data-sp-now>Back to now</button>' : ''}</div>
    <div class="sp-time-row"><button type="button" class="sp-step" data-sp-step="-1" aria-label="One hour earlier">‹</button>
      <input type="range" id="sp-t" min="0" max="${MAX_H}" step="1" value="${off}" aria-label="Time to rank the spots">
      <button type="button" class="sp-step" data-sp-step="1" aria-label="One hour later">›</button></div>
    <div class="tb-days sp-days">${days.join('')}</div></div>`;
}
function speciesChipsHTML(opts) {
  const common = (COMMON[state.activity] || []).map(id => opts.find(o => o.id === id)).filter(Boolean);
  const rest = opts.filter(o => !common.includes(o)).sort((a, b) => a.name.localeCompare(b.name));
  const chip = o => `<button type="button" class="sp-chip" data-sp-sp="${o.id}" aria-pressed="${state.species === o.id}">${esc(o.name)}</button>`;
  const picked = state.species && !common.some(o => o.id === state.species) ? rest.find(o => o.id === state.species) : null;
  return `<div class="sp-species" role="group" aria-label="Target species">
    <button type="button" class="sp-chip" data-sp-sp="" aria-pressed="${!state.species}">Any fish</button>
    ${common.map(chip).join('')}${picked && !showAllSpecies ? chip(picked) : ''}
    ${showAllSpecies ? rest.map(chip).join('') : ''}
    ${rest.length ? `<button type="button" class="sp-chip sp-more" data-sp-more aria-expanded="${showAllSpecies}">${showAllSpecies ? 'Fewer ▴' : `+${rest.length} more ▾`}</button>` : ''}
  </div>`;
}
function wireTimeAndSpecies(view, realNow) {
  const r = view.querySelector('#sp-t'), lab = view.querySelector('#sp-tl');
  const go = t => { setSelectedTime(t); redraw(view); };
  r?.addEventListener('input', () => { lab.textContent = whenLabel(realNow + +r.value * HOUR, realNow); });
  r?.addEventListener('change', () => go(realNow + +r.value * HOUR));
  view.querySelectorAll('[data-sp-step]').forEach(b => b.addEventListener('click', () => go(realNow + Math.max(0, Math.min(MAX_H, +r.value + +b.dataset.spStep)) * HOUR)));
  view.querySelectorAll('[data-sp-day]').forEach(b => b.addEventListener('click', () => go(+b.dataset.spDay)));
  view.querySelector('[data-sp-now]')?.addEventListener('click', () => go(realNow));
  view.querySelectorAll('[data-sp-sp]').forEach(b => b.addEventListener('click', () => { setTargetSpecies(b.dataset.spSp || null); panel = null; redraw(view, { mapToo: true }); }));
  view.querySelector('[data-sp-clear]')?.addEventListener('click', () => { setTargetSpecies(null); redraw(view, { mapToo: true }); });
  view.querySelector('[data-sp-more]')?.addEventListener('click', () => { showAllSpecies = !showAllSpecies; redraw(view); });
}
