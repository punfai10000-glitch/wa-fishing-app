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
import { speciesNotes } from './osmspots.js';
import { card, hydrateThumb, hydrateGallery } from './views/fish.js';

const AREA_OF = r => { const a = targetsData()?.regions || {}; for (const [k, v] of Object.entries(a)) if (v.includes(r)) return k; return null; };
const km = (a, b) => Math.hypot((a[0] - b[0]) * 0.85, a[1] - b[1]) * 111;
const GENERIC = /^(Beach|Jetty|Groyne|Reef|Rock|Point|Headland|Rock platform|Reef \(from shore\))( (on|near) .*)?$/;
let layer = null, layerFor = null;
let live = null;   // the open "Where to catch" sheet: { id, body } — re-ranked when the time slider moves
let unTime = null, timer = null;

export const hasGuide = id => !!targetsData()?.targets?.some(t => t.id === id);
const evidenceOf = (loc, id) => (loc.species_evidence || []).find(e => e.species === id);
// official = names the spot for this species; community = a forum/club names the spot; indirect = the source names
// the spot for something else (e.g. an abalone reef) and the species link is general advice
const KIND_W = { official: 1, community: 0.7, indirect: 0.5 };
const KIND_LABEL = { official: 'Official source', community: 'Community (forum, club, magazine)', indirect: 'Indirect — doesn\'t name this spot for this species' };
const evKind = e => !e ? null : ['official', 'community', 'indirect'].find(k => (e.evidence || []).some(x => x.kind === k));
const evWeight = e => !e ? 0 : KIND_W[evKind(e)] ?? 0.5;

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
      .on('click', () => openSpotSheet(r.loc, { back: live?.back })).addTo(layer);
  });
  const pts = rows.slice(0, 6).map(r => [r.loc.geometry.coordinates[1], r.loc.geometry.coordinates[0]]);
  if (fit && pts.length) map.fitBounds(pts, { paddingTopLeft: [30, 150], paddingBottomRight: [30, Math.round(window.innerHeight * 0.5)], maxZoom: 12 });
}

const srcLine = e => (e?.evidence || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>${x.date ? ` (${esc(x.date)})` : ''}`).join(' · ');

export async function openWhereToCatch(id, { fit = true } = {}) {
  if (!(location.hash || '#/map').startsWith('#/map')) {
    location.hash = '#/map';
    await new Promise(r => setTimeout(r, 350));
  }
  const tg = pickTarget(id); if (!tg) return;
  if (state.activity !== tg.activity) setActivity(tg.activity);
  setTargetSpecies(id);
  await new Promise(r => setTimeout(r, 60));   // let the filter change (which clears old pins) finish first
  const s = state.data.species.species.find(x => x.id === id);
  const name = s?.name || tg.name;
  const body = openSheet(`<div data-spinfo></div><div data-rank></div>`, { title: `Where to catch ${name}`, state: 'half', onClose: () => { live = null; } });
  live = { id, body };
  // the species card (rules, eating, where & when, photos) stays at the top; only the ranking below redraws
  if (s) {
    const box = body.querySelector('[data-spinfo]');
    box.innerHTML = `<p class="small muted" style="margin:0 0 4px">About ${esc(name)} — tap to open</p>${card(s, false)}`;
    const el = box.querySelector('details.fish');
    hydrateThumb(el); el.addEventListener('toggle', () => { if (el.open) hydrateGallery(el); });
  }
  render(fit);
  // moving the time slider re-ranks the list and renumbers the pins (conditions, light and the night ban change by the hour)
  if (!unTime) unTime = onTimeChange(() => { if (!live) return; clearTimeout(timer); timer = setTimeout(() => live && render(false), 250); });
  const back = { label: `← Back to the ${name} ranking`, fn: () => openWhereToCatch(id, { fit: false }) };
  body.onclick = e => {
    if (e.target.closest('[data-wtc]')) return;   // already here
    const pin = e.target.closest('[data-pin]');
    if (pin) { import('./pins.js').then(m => { const on = m.togglePin({ kind: 'species', id: pin.dataset.pin }); pin.textContent = on ? '📌 In your map tabs — tap to remove' : '📌 Add to my map tabs'; }); return; }
    const o = e.target.closest('[data-open]'), r = e.target.closest('[data-route]');
    const lid = o?.dataset.open || r?.dataset.route; if (!lid) return;
    const loc = [...state.data.locations, ...(state.osmSpots || [])].find(x => x.id === lid); if (!loc) return;
    if (r) { import('./directions.js').then(m => m.openDirections(loc)); return; }
    const map = getMap();
    map.flyTo([loc.geometry.coordinates[1], loc.geometry.coordinates[0]], Math.max(map.getZoom(), 14), { duration: 0.6 });
    map.once('moveend', () => openSpotSheet(loc, { back }));
  };
  live.back = back;
}

const pct = x => Math.round(x * 100);
const LIGHT_TXT = { twilight: 'dawn/dusk', day: 'daytime', night: 'night' };
function whyBox(r, name) {
  const p = r.sp?.parts, e = r.e, kind = evKind(e), w = evWeight(e);
  const cPts = 0.4 * r.cond * 100, sPts = 0.4 * r.chance * 100, ePts = 0.2 * w * 100;
  const factors = r.hr?.result?.factors || [];
  const cond = !r.hr ? '<p class="muted">No forecast for this hour, so conditions count as 50.</p>'
    : r.hr.blocked ? `<p><b>Not safe at this hour</b>${r.hr.blocks?.[0]?.reason ? `: ${esc(r.hr.blocks[0].reason)}` : ''} — conditions count as 0.</p>`
    : `<table class="small wtc-tbl"><tbody>${factors.map(f => `<tr><td>${esc(f.label)}</td><td>${f.score ?? '—'}</td><td>${esc(f.detail || '')}</td></tr>`).join('')}</tbody></table>`;
  const sp = !p ? `<p class="muted">The seasonal guide has no entry for this spot's habitat, so the species part counts as 30.</p>`
    : `<p>Season ${pct(p.season)}% (${esc(p.seasonTxt)}) × habitat ${pct(p.hab)}% (${esc((p.habitats || []).join(', ').replaceAll('_', ' ') || '?')}) × time of day ${pct(p.light)}%${p.lightTxt ? ` (${esc(LIGHT_TXT[p.lightTxt] || p.lightTxt)})` : ''} × sea ${pct(p.sea)}%${p.seaTxt ? ` (${esc(p.seaTxt)}${p.wave != null ? `, about ${p.wave.toFixed(1)} m of wave reaching the shore` : ''})` : p.wave != null ? ` (about ${p.wave.toFixed(1)} m of wave reaching the shore)` : ''}${p.clear < 1 ? ` × water clarity ${pct(p.clear)}%` : ''} = <b>${pct(r.chance)}</b>.</p>
       <p class="muted">These percentages come from the app's own seasonal guide for ${esc(name)} (built from the sources on the species card), not from catch records.</p>`;
  const ev = !e ? `<p class="muted">No source names this place for ${esc(name)}. It's listed because its habitat fits the guide.</p>`
    : `<ul class="wtc-src">${(e.evidence || []).map(x => `<li><span class="badge ${x.kind === 'official' ? 'ok' : x.kind === 'indirect' ? 'warn' : ''}">${esc(KIND_LABEL[x.kind] || x.kind)}</span><br>${esc(x.says)}<br><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>${x.date ? ` · ${esc(x.date)}` : ''}</li>`).join('')}</ul>`;
  return `<details class="wtc-why small"><summary>Why ${r.rank}? · Who says so</summary><div class="body">
    <p><b>${r.rank} = 40% conditions (${pct(r.cond)}) + 40% species (${pct(r.chance)}) + 20% reports (${pct(w)})</b><br>
      = ${cPts.toFixed(1)} + ${sPts.toFixed(1)} + ${ePts.toFixed(1)} points.</p>
    <h4>🌊 Conditions ${pct(r.cond)} — forecast at this hour</h4>${cond}${r.hr && !r.hr.blocked ? `<p class="muted">The factors are combined with weights (wind and waves count most), so they don't simply add up. Swell is the open-sea forecast; sheltered spots get less of it.</p>` : ''}
    <h4>🎯 Species ${pct(r.chance)} — chance of finding ${esc(name)} here</h4>${sp}
    <h4>📣 Reports ${pct(w)} — who names this place</h4>${ev}
    <p class="muted">Report weights: official 100, community 70, indirect 50, none 0.</p>
  </div></details>`;
}

function render(fit) {
  const { id } = live, body = live.body.querySelector('[data-rank]');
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
    const nm = s?.name || tg.name;
    const why = [r.sp ? LEVEL_LABEL[r.sp.level] : null, ...(r.sp?.reasons || []).slice(0, 2), r.unsafe ? 'not safe at this time' : null].filter(Boolean).join(' · ');
    const parts = `conditions ${Math.round(r.cond * 100)} · species ${Math.round(r.chance * 100)} · ${e ? `reported (${evKind(e)})` : 'no reports'}`;
    return `<li class="top-item">
      <button class="top-row" data-open="${esc(r.loc.id)}"><span class="top-n${r.unsafe ? ' dim' : ''}">${i + 1}</span>
        <span class="grow"><b>${esc(r.loc.name)}</b><small>${esc(REGIONS[r.loc.region]?.name || '')} · ${esc(TYPE_LABELS[r.loc.type] ?? r.loc.type ?? '')}${r.loc.osm && !r.loc.evidence ? ' · not checked on site' : ''}</small><small>${esc(why)}</small><small class="wtc-parts">${esc(parts)}</small></span>
        ${scoreBadge({ band: band(r.rank), score: r.rank })}</button>
      ${ev}${whyBox(r, nm)}${r.lf?.caution && r.lf.why ? `<div class="wtc-care">⚠ ${esc(r.lf.why)}</div>` : ''}${(r.loc.safety_notes || []).length ? `<div class="wtc-care">⚠ ${esc(r.loc.safety_notes[0])}</div>` : ''}
      <div class="top-acts"><button class="btn primary" data-open="${esc(r.loc.id)}">Open</button><button class="btn" data-route="${esc(r.loc.id)}">Directions</button></div></li>`;
  };
  body.innerHTML = `
    <p class="lede small" style="margin:0 0 6px">Legal places to get <b>${esc(s?.name || tg.name)}</b> ${esc(how)}, best first for <b>${esc(when)}</b>. Numbered on the map. Move the time slider and the list re-ranks.</p>
    ${lim ? `<p class="small" style="margin:0 0 6px"><b>Limit:</b> ${esc(String(lim.bag))} a day · min ${esc(lim.min_size)}${s?.licence ? ` · ${esc(s.licence.split('.')[0])}` : ''}</p>` : ''}
    <details class="ly-more small"><summary>How the ranking works</summary><div class="body">Score = 40% conditions at the chosen hour (safety, waves, wind, light) + 40% the seasonal guide for that hour (season, habitat, dawn/dusk or daytime, closed seasons and the lobster night ban) + 20% reports that name the spot (📣 official 100, community 70, indirect 50). Tap "Why?" under any place for its full breakdown and every source. Places where taking ${esc(s?.name || tg.name)} isn't allowed at that time are left out. It's a guide, not catch data.</div></details>
    ${(speciesNotes[id] || []).length ? `<details class="ly-more small"><summary>What people say online about ${esc(s?.name || tg.name)} (general, not about one spot)</summary><div class="body"><ul class="wtc-src">${speciesNotes[id].map(x => `<li>${esc(x.says)}<br><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>${x.date ? ` · ${esc(x.date)}` : ''}</li>`).join('')}</ul></div></details>` : ''}
    ${top.length ? `<ol class="top-list">${top.map(row).join('')}</ol>` : `<p class="muted">No legal places at this time. ${tg.night_ban ? 'The lobster night ban may be on — try a daytime hour.' : ''}</p>`}
    ${closed.length ? `<h3 class="eyebrow" style="margin:14px 0 6px">Reported, but not allowed at this time</h3><ul class="small wtc-closed">${closed.map(c => `<li><b>${esc(c.loc.name)}</b> — ${esc(c.why)}${c.link ? ` <a href="${esc(c.link)}" target="_blank" rel="noopener">rule ↗</a>` : ''}</li>`).join('')}</ul>` : ''}
    <p class="small muted">Not checked on site = position from OpenStreetMap. Check signs, swell and the rules before you go in.</p>`;
}
