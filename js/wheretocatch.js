// "Where to catch" — from a library card to a ranked map of legal places for one species, Perth to Esperance.
// Ranking (shown to the user): today's conditions at the selected time (safety, waves, wind, light) × the seasonal
// guide (season, habitat) × reports that name the spot (official or community). Only places where taking that
// species is allowed right now are ranked; reported spots that are closed are listed separately with the reason.
import { state, evalFor, setActivity } from './app.js';
import { esc, scoreBadge } from './ui.js';
import { band } from './scoring/score.js';
import { REGIONS, TYPE_LABELS } from './config.js';
import { targetsData, likelyTargets, guideCovers, LEVEL_LABEL } from './targets.js';
import { legalFor } from './zones.js';
import { getMap, setTargetSpecies, hourRow, openSpotSheet } from './map.js';
import { selectedTime, onTimeChange } from './coastmap.js';
import { openSheet } from './sheet.js';
import { fmtDateTime } from './units.js';

const AREA_OF = r => { const a = targetsData()?.regions || {}; for (const [k, v] of Object.entries(a)) if (v.includes(r)) return k; return null; };
const km = (a, b) => Math.hypot((a[0] - b[0]) * 0.85, a[1] - b[1]) * 111;
const GENERIC = /^(Beach|Jetty|Groyne|Reef|Rock|Point|Headland|Rock platform|Reef \(from shore\))( (on|near) .*)?$/;
let layer = null, layerFor = null;
let live = null;   // the open "Where to catch" sheet: { id, body } — re-ranked when the time slider moves
let unTime = null, timer = null;

export const hasGuide = id => !!targetsData()?.targets?.some(t => t.id === id);
const evidenceOf = (loc, id) => (loc.species_evidence || []).find(e => e.species === id);
const evWeight = e => !e ? 0 : (e.evidence || []).some(x => x.kind === 'official') ? 1 : 0.7;

function pickTarget(id) {
  const ts = targetsData().targets.filter(t => t.id === id);
  return ts.find(t => t.activity === state.activity) || ts[0];
}

/** ranked list for species `id` at the selected time: { rows, closed, target } */
export function rankFor(id) {
  const tg = pickTarget(id); if (!tg) return null;
  const act = tg.activity, method = tg.method || act, t = selectedTime();
  const all = [...state.data.locations, ...(state.osmSpots || [])];
  // 1) candidates: right area and habitat in the seasonal guide, or named for this species by a source
  const cand = [];
  for (const loc of all) {
    const e = evidenceOf(loc, id);
    if (!e && !guideCovers(loc, id, act)) continue;
    if (!e && act === 'spear' && loc.estuary) continue;
    const area = AREA_OF(loc.region); if (!area || !tg.areas.includes(area)) { if (!e) continue; }
    const hab = Math.max(0, ...[loc.type, ...(loc.terrain || []), ...(loc.estuary ? ['estuary'] : [])].map(h => tg.habitat[h] ?? 0));
    const named = loc.name && !GENERIC.test(loc.name) ? 0.08 : 0;
    cand.push({ loc, e, stat: hab * 0.6 + evWeight(e) * 0.5 + named + (loc.tags_fishing ? 0.04 : 0) });
  }
  // 2) spread along the coast: the best few in each region, no two within 1 km (evidence spots always kept)
  cand.sort((a, b) => b.stat - a.stat);
  const keep = [], perRegion = {};
  for (const c of cand) {
    const r = c.loc.region || '?';
    if (!c.e && (perRegion[r] || 0) >= 5) continue;
    const p = c.loc.geometry.coordinates;
    if (!c.e && keep.some(k => km(k.loc.geometry.coordinates, p) < 1)) continue;
    keep.push(c); perRegion[r] = (perRegion[r] || 0) + 1;
  }
  // 3) legal now? then today's conditions and the guide's chance at the selected hour
  const rows = [], closed = [];
  for (const c of keep) {
    const lf = legalFor(state.data.zones, c.loc, id, method, t);
    if (!lf.ok) { if (c.e) closed.push({ ...c, why: lf.why, link: lf.link }); continue; }
    const ev = evalFor(c.loc, act);
    if (ev.applicable === false && !c.e) continue;
    const hr = hourRow(ev);
    const sp = likelyTargets(c.loc, hr?.hour, act, { max: 40, zones: state.data.zones, t }).find(x => x.id === id);
    if (sp?.level === 'closed') { if (c.e) closed.push({ ...c, why: sp.reasons[0] }); continue; }
    const chance = sp ? Math.max(0, Math.min(1, sp.score)) : 0.3;
    const cond = !hr ? 0.5 : hr.blocked ? 0 : (hr.score ?? 50) / 100;
    const rank = Math.round(100 * (0.4 * chance + 0.4 * cond + 0.2 * evWeight(c.e)));
    rows.push({ ...c, lf, hr, sp, chance, cond, rank, unsafe: !!hr?.blocked });
  }
  rows.sort((a, b) => (a.unsafe - b.unsafe) || b.rank - a.rank);
  return { rows, closed, target: tg, act, method, t };
}

// keep = the species now picked: its own pins stay (the filter change that cleared them may resolve after drawing)
export function clearLayer(keep = null) { if (keep && keep === layerFor) return; if (layer) { layer.remove(); layer = null; } }

function drawPins(rows, id, fit = true) {
  const L = window.L, map = getMap(); clearLayer(); layerFor = id;
  layer = L.layerGroup().addTo(map);
  rows.forEach((r, i) => {
    const [lng, lat] = r.loc.geometry.coordinates;
    L.marker([lat, lng], { zIndexOffset: 2000 - i, keyboard: false,
      icon: L.divIcon({ className: 'wtc-pin', html: `<span class="${r.unsafe ? 'dim' : ''}">${i + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }) })
      .on('click', () => openSpotSheet(r.loc)).addTo(layer);
  });
  const pts = rows.slice(0, 6).map(r => [r.loc.geometry.coordinates[1], r.loc.geometry.coordinates[0]]);
  if (fit && pts.length) map.fitBounds(pts, { paddingTopLeft: [30, 150], paddingBottomRight: [30, Math.round(window.innerHeight * 0.5)], maxZoom: 12 });
}

const srcLine = e => (e?.evidence || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>${x.date ? ` (${esc(x.date)})` : ''}`).join(' · ');

export async function openWhereToCatch(id) {
  if (!(location.hash || '#/map').startsWith('#/map')) {
    location.hash = '#/map';
    await new Promise(r => setTimeout(r, 350));
  }
  const tg = pickTarget(id); if (!tg) return;
  if (state.activity !== tg.activity) setActivity(tg.activity);
  setTargetSpecies(id);
  await new Promise(r => setTimeout(r, 60));   // let the filter change (which clears old pins) finish first
  const s = state.data.species.species.find(x => x.id === id);
  const body = openSheet('', { title: `Where to catch ${s?.name || tg.name}`, state: 'half', onClose: () => { live = null; } });
  live = { id, body };
  render(true);
  // moving the time slider re-ranks the list and renumbers the pins (conditions, light and the night ban change by the hour)
  if (!unTime) unTime = onTimeChange(() => { if (!live) return; clearTimeout(timer); timer = setTimeout(() => live && render(false), 250); });
  body.onclick = e => {
    const o = e.target.closest('[data-open]'), r = e.target.closest('[data-route]');
    const lid = o?.dataset.open || r?.dataset.route; if (!lid) return;
    const loc = [...state.data.locations, ...(state.osmSpots || [])].find(x => x.id === lid); if (!loc) return;
    if (r) { import('./directions.js').then(m => m.openDirections(loc)); return; }
    const map = getMap();
    map.flyTo([loc.geometry.coordinates[1], loc.geometry.coordinates[0]], Math.max(map.getZoom(), 14), { duration: 0.6 });
    map.once('moveend', () => openSpotSheet(loc));
  };
}

function render(fit) {
  const { id, body } = live;
  const tg = pickTarget(id), s = state.data.species.species.find(x => x.id === id);
  const { rows, closed, t } = rankFor(id);
  const top = rows.slice(0, 15);
  drawPins(top, id, fit);
  const lim = s?.limits?.[0];
  const now = Math.floor(Date.now() / 3600e3) * 3600e3;
  const when = Math.abs(t - now) < 3600e3 ? `now (${fmtDateTime(t)})` : fmtDateTime(t);
  const how = tg.method === 'hand' ? 'snorkelling or diving from the shore, by hand' : tg.activity === 'spear' ? 'spearfishing from the shore' : 'from the shore';
  const row = (r, i) => {
    const e = r.e;
    const ev = e ? `<div class="wtc-ev">📣 ${esc(e.evidence?.[0]?.says || 'Named for this species')}<br><span class="muted">${srcLine(e)}</span></div>` : '';
    const why = [r.sp ? LEVEL_LABEL[r.sp.level] : null, ...(r.sp?.reasons || []).slice(0, 2), r.unsafe ? 'not safe at this time' : null].filter(Boolean).join(' · ');
    const parts = `conditions ${Math.round(r.cond * 100)} · species ${Math.round(r.chance * 100)}${e ? ' · reported' : ''}`;
    return `<li class="top-item">
      <button class="top-row" data-open="${esc(r.loc.id)}"><span class="top-n${r.unsafe ? ' dim' : ''}">${i + 1}</span>
        <span class="grow"><b>${esc(r.loc.name)}</b><small>${esc(REGIONS[r.loc.region]?.name || '')} · ${esc(TYPE_LABELS[r.loc.type] ?? r.loc.type ?? '')}${r.loc.osm && !r.loc.evidence ? ' · not checked on site' : ''}</small><small>${esc(why)}</small><small class="wtc-parts">${esc(parts)}</small></span>
        ${scoreBadge({ band: band(r.rank), score: r.rank })}</button>
      ${ev}${r.lf?.caution && r.lf.why ? `<div class="wtc-care">⚠ ${esc(r.lf.why)}</div>` : ''}${(r.loc.safety_notes || []).length ? `<div class="wtc-care">⚠ ${esc(r.loc.safety_notes[0])}</div>` : ''}
      <div class="top-acts"><button class="btn primary" data-open="${esc(r.loc.id)}">Open</button><button class="btn" data-route="${esc(r.loc.id)}">Directions</button></div></li>`;
  };
  body.innerHTML = `
    <p class="lede small" style="margin:0 0 6px">Legal places to get <b>${esc(s?.name || tg.name)}</b> ${esc(how)}, best first for <b>${esc(when)}</b>. Numbered on the map. Move the time slider and the list re-ranks.</p>
    ${lim ? `<p class="small" style="margin:0 0 6px"><b>Limit:</b> ${esc(String(lim.bag))} a day · min ${esc(lim.min_size)}${s?.licence ? ` · ${esc(s.licence.split('.')[0])}` : ''}</p>` : ''}
    <details class="ly-more small"><summary>How the ranking works</summary><div class="body">Score = 40% conditions at the chosen hour (safety, waves, wind, light) + 40% the seasonal guide for that hour (season, habitat, dawn/dusk or daytime, closed seasons and the lobster night ban) + 20% reports that name the spot (📣; official sources count more than forums). The two numbers under each place are those parts. Places where taking ${esc(s?.name || tg.name)} isn't allowed at that time are left out. It's a guide, not catch data.</div></details>
    ${top.length ? `<ol class="top-list">${top.map(row).join('')}</ol>` : `<p class="muted">No legal places at this time. ${tg.night_ban ? 'The lobster night ban may be on — try a daytime hour.' : ''}</p>`}
    ${closed.length ? `<h3 class="eyebrow" style="margin:14px 0 6px">Reported, but not allowed at this time</h3><ul class="small wtc-closed">${closed.map(c => `<li><b>${esc(c.loc.name)}</b> — ${esc(c.why)}${c.link ? ` <a href="${esc(c.link)}" target="_blank" rel="noopener">rule ↗</a>` : ''}</li>`).join('')}</ul>` : ''}
    <p class="small muted">Not checked on site = position from OpenStreetMap. Check signs, swell and the rules before you go in.</p>`;
}
