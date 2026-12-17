// Fish tab: Library (photos, keep/protected, size & bag limits), ID helper, Rules.
import { state } from '../app.js';
import { esc } from '../ui.js';
import { speciesPhoto, speciesGallery } from '../wiki.js';
import { renderFishId } from './fishid.js';
import { renderRules } from './rules.js';
import { renderGuides } from './guides.js';
import { hasGuide, openWhereToCatch } from '../wheretocatch.js';
import { targetsData } from '../targets.js';
import { isPinned, togglePin } from '../pins.js';

let query = '';
let filter = 'all';
let urchinEat = 'all';   // sub-filter on the Sea urchins list: all | eaten | caution | venomous | unknown

function subnav(active) {
  const items = [['', 'Library'], ['id', 'Identify'], ['guides', 'How-to'], ['rules', 'Rules']];
  return `<div class="seg seg-tabs" role="tablist" aria-label="Fish sections">
    ${items.map(([k, l]) => `<a role="tab" class="seg-link" href="#/fish${k ? '/' + k : ''}" aria-selected="${active === k}">${l}</a>`).join('')}
  </div>`;
}

function statusBadge(s) {
  if (s.status === 'danger') return '<span class="badge danger">☠ Dangerous — don\'t touch</span>';
  if (s.status === 'protected') return '<span class="badge danger">Protected — release</span>';
  if (s.pest || s.category === 'pest') return '<span class="badge danger">Pest — don\'t release</span>';
  return s.limits_verified === false
    ? '<span class="badge warn">Can keep — limit not confirmed</span>'
    : '<span class="badge ok">Keep within limits</span>';
}

function limitsTable(s) {
  if (s.status === 'protected' || s.status === 'danger') return `<p class="notice danger small">${esc(s.protection)}</p>`;
  if (s.status === 'unverified' && s.protection) return `<p class="notice warn small">${esc(s.protection)}</p>`;
  if (!s.limits?.length) return '<p class="small notice">This fish\'s size and bag limit isn\'t in the app yet — check <a href="https://rules.fish.wa.gov.au" target="_blank" rel="noopener">rules.fish.wa.gov.au</a> or the Recfishwest app before you keep one. If unsure, release it.</p>';
  const pending = s.limits_verified === false
    ? `<p class="notice small">This fish isn't named in DPIRD's bag and size tables, so the limit below is our best reading. Check <a href="https://rules.fish.wa.gov.au" target="_blank" rel="noopener">rules.fish.wa.gov.au</a> before you keep one.</p>` : '';
  return `${pending}<table class="small"><thead><tr><th>Where</th><th>Min size</th><th>Daily bag</th></tr></thead><tbody>
    ${s.limits.map(l => `<tr><td>${esc(l.where)}${l.note ? `<br><span class="muted">${esc(l.note)}</span>` : ''}</td><td>${esc(l.min_size)}</td><td>${esc(l.bag)}</td></tr>`).join('')}
  </tbody></table>`;
}

// Eating verdicts are built from sources (data/species.json → eating); 'unknown' means none was found, not "inedible".
export const EAT = {
  great: ['ok', '🍽 Great eating'], good: ['ok', '🍽 Good eating'], ok: ['', '🍽 OK eating'], poor: ['', '🍽 Poor eating'],
  eaten: ['', '🍽 Eaten'], caution: ['warn', '⚠ Eat with care'], toxic: ['danger', '☠ Poisonous — don\'t eat'],
  danger: ['danger', '☠ Don\'t touch or eat'], venomous: ['danger', '☠ Not recommended — venomous'], protected: ['', '🚫 Protected — release'], unknown: ['', '🍽 No eating info']
};
// Sea urchin eating filter. Each verdict needs a source: 'venomous' = a source shows venom; 'unknown' = nothing either way (not "poisonous").
const URCHIN_EAT = [['all', 'All'], ['eaten', '🍽 Eaten (sourced)'], ['caution', '⚠ Eaten, with a sourced risk'], ['venomous', '☠ Not recommended — venomous'], ['unknown', '? No evidence either way']];
const URCHIN_MEANS = {
  eaten: 'What this label means: a source shows people harvest and eat this urchin.',
  caution: 'What this label means: it is eaten, but a source shows a real risk — read the warning below.',
  venomous: 'What this label means: a source shows it can hurt you, so we don\'t recommend collecting it. This is based on proof, not just a lack of eating reports.',
};
function urchinBar(all) {
  const u = all.filter(s => s.group === 'Sea urchins');
  const n = v => v === 'all' ? u.length : u.filter(s => (s.eating?.verdict || 'unknown') === v).length;
  return `<div class="chips urchin-eat" role="group" aria-label="Filter urchins by eating">${URCHIN_EAT.map(([v, t]) => `<button type="button" class="chip${urchinEat === v ? ' on' : ''}" data-ueat="${v}" aria-pressed="${urchinEat === v}">${t} (${n(v)})</button>`).join('')}</div>
    <p class="small urchin-lede">☠ only where a source proves harm (venom). "No evidence either way" is not the same as poisonous.</p>
    <details class="ly-more urchin-how"><summary>How we decide if an urchin is OK to eat</summary><div class="body small">
      <p>Every urchin recorded in WA waters is here, the north included. We checked fisheries reports and research in English, Japanese, Chinese, Indonesian, Vietnamese and Filipino/Sama sources, because many of these urchins are eaten in Asia and the Pacific rather than in Australia. Each urchin gets one of four labels, and each label has to be backed by a source you can open on the card:</p>
      <ul>
        <li><b>🍽 Eaten (sourced)</b> — a fishery report or study shows people harvest and eat it.</li>
        <li><b>⚠ Eaten, with a sourced risk</b> — it is eaten, but a source shows a real risk: a poisoning from eating it, or venomous spines when you handle it. Read the warning on the card.</li>
        <li><b>☠ Not recommended — venomous</b> — a source shows it can hurt you (venom in its spines or pincers). We only use this label with that proof — "nobody online eats it" is not proof.</li>
        <li><b>? No evidence either way</b> — we found no record of people eating it <i>and</i> nothing showing it's harmful. That is <i>not</i> the same as poisonous; it just means there's nothing to go on, so it isn't a tested food.</li>
      </ul>
      <p>Rules are the same for every urchin: 20 a day, no size limit, not in sanctuary zones, Rottnest, Cottesloe (groyne to Rous Head), Murray Reef or Watermans Reef (DPIRD). Wear gloves — even edible urchins have spines.</p>
      <p class="muted">This is information, not food-safety advice. If you get stung by a venomous urchin, or feel unwell after eating one, get medical help.</p>
    </div></details>`;
}
const eatLabel = s => { const e = s.eating; const [c, t] = EAT[e.verdict] || EAT.unknown; const u = s.group === 'Sea urchins' && URCHIN_EAT.find(([v]) => v === (e.verdict || 'unknown')); return [c, u ? u[1] : t]; };
const eatBadge = s => { const e = s.eating; if (!e || e.verdict === 'protected') return ''; const [c, t] = eatLabel(s); return ` <span class="badge ${c}">${t}${e.stars ? ` ${e.stars}★` : ''}</span>`; };
function eatBox(s) {
  const e = s.eating; if (!e) return '';
  const [c, t] = eatLabel(s);
  return `<div class="eat-box small ${c ? 'eat-' + c : ''}"><div class="about-h">${t}${e.stars ? ` · ${e.stars} / 5` : ''}</div>
    ${s.group === 'Sea urchins' && URCHIN_MEANS[e.verdict] ? `<p class="muted"><i>${URCHIN_MEANS[e.verdict]}</i></p>` : ''}<p>${esc(e.text)}</p>${e.warn ? `<p><b>⚠ ${esc(e.warn)}</b></p>` : ''}
    ${e.sources?.length ? `<p class="muted">From: ${e.sources.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`).join(' · ')}</p>` : ''}</div>`;
}
const ABOUT_ROWS = [['habitat', '🏞 Habitat'], ['hides', '🔎 Where they hide'], ['season', '📅 Season'], ['where', '📍 Where (Perth → Esperance)'], ['how', '🧰 How people get them']];
function aboutBox(s) {
  const a = s.about;
  if (!a) {   // the map's seasonal guide still knows a little about the common target species
    const t = (targetsData()?.targets || []).find(x => x.id === s.id);
    if (!t) return '';
    const MON = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const span = m => m?.length === 12 ? 'all year' : (m || []).map(x => MON[x]).join(', ');
    const AREA = { midwest: 'Geraldton–Lancelin', metro: 'Perth–Mandurah', southwest: 'Bunbury–Augusta', south: 'Denmark–Esperance' };
    const hab = Object.entries(t.habitat).filter(([, v]) => v >= 0.8).map(([k]) => k.replaceAll('_', ' ')).join(', ');
    const LIGHT = { low: 'dawn and dusk (and night)', low_strong: 'dawn and dusk', day: 'daytime', any: 'any time of day' };
    return `<div class="about-box small"><div class="about-h">Where &amp; when <span class="muted">(app seasonal guide)</span></div>
      <p><b>🔎 Where to look:</b> ${esc(t.why)}${hab ? ` — ${esc(hab)}` : ''}.</p>
      <p><b>📅 Season:</b> ${esc(span(t.present))}${t.peak?.length ? `; best ${esc(span(t.peak))}` : ''}. <b>Time:</b> ${esc(LIGHT[t.light] || 'any')}.</p>
      <p><b>📍 Where:</b> ${esc(t.areas.map(x => AREA[x]).join(', '))}.</p></div>`;
  }
  return `<div class="about-box small"><div class="about-h">Where &amp; when</div>
    ${ABOUT_ROWS.filter(([k]) => a[k]).map(([k, l]) => `<p><b>${l}:</b> ${esc(a[k])}</p>`).join('')}
    ${a.sources?.length ? `<p class="muted">From: ${a.sources.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`).join(' · ')}</p>` : ''}</div>`;
}

// Collection grid (Chloe's reference: a fishing game's fish collection): photo tile, name, one coloured tag.
// Species you've logged in the diary get a ✓; with "My catches" on, the rest are greyed out like locked cards.
function tagOf(s) {
  if (s.status === 'danger') return ['danger', 'Don\'t touch'];
  if (s.status === 'protected') return ['protected', 'Protected'];
  if (s.pest || s.category === 'pest') return ['pest', 'Pest'];
  if (['toxic'].includes(s.eating?.verdict)) return ['danger', 'Poisonous'];
  if (['great', 'good'].includes(s.eating?.verdict)) return ['eat', s.eating.verdict === 'great' ? 'Great eating' : 'Good eating'];
  return s.limits_verified === false ? ['check', 'Check limit'] : ['keep', 'Can keep'];
}
function tile(s, caught, mine) {
  const [k, t] = tagOf(s);
  return `<a class="fx-tile${mine && !caught ? ' fx-locked' : ''}" href="#/fish/${encodeURIComponent(s.id)}" data-wiki="${esc(s.wiki || '')}" data-sci="${esc(s.scientific || '')}" data-name="${esc(s.name)}">
    <span class="fx-photo" data-thumb aria-hidden="true"></span>${caught ? '<span class="fx-caught" title="In your diary">✓</span>' : ''}
    <span class="fx-name">${esc(s.name)}</span></a>`;   // no label on the tile (Chloe, 15 Dec): the species card says it, with its sources
}
let caughtIds = null;
async function loadCaught() {
  try { const { listTrips } = await import('../diary.js'); caughtIds = new Set((await listTrips()).filter(t => t.species && t.count !== 0).map(t => t.species)); }
  catch { caughtIds = new Set(); }
  return caughtIds;
}
let mineOnly = false;
let jumpTo = null;
let backTo = null;   // { id, top }: the tile you opened and how far down the list you were   // a group to scroll to when the library opens (from a card's "See the whole group")
const SOURCES_NOTE = `Extra names, groups and ID tips come from DPIRD's 2026 identification guides. Photos from iNaturalist and Wikimedia Commons (credit under each photo). Size and bag limits are from DPIRD's Recreational fishing guide 2026 (June 2026 edition), checked 27 Nov 2026 against the guide and DPIRD's 1 June 2026 statewide limits sheet. Kalbarri → Augusta is the West Coast bioregion (the Abrolhos Islands have their own, lower demersal limits); east of Augusta (Black Point) → Esperance is the South Coast. If DPIRD changes a rule, the official rule applies.`;

// Look-alike groups with a "how to tell them apart" line and a fun fact (Chloe, 15 Dec)
const famOf = s => (state.data?.species?.families || []).find(f => f.id === s.family);
// Researched profile (Chloe, 16 Dec: habitat, eating, likes, season): DPIRD biology summaries and fact sheets
const PROF = [['lives', '🏠', 'Where it lives'], ['eats', '🍽', 'What it eats'], ['when', '📅', 'Spawning & season'], ['habits', '🧭', 'Habits'], ['size', '📏', 'Size & age']];
function profileBox(s) {
  const p = s.profile; if (!p) return '';
  return `<div class="about-box small prof-box"><div class="about-h">About the ${esc(s.name.toLowerCase())}</div>
    <dl class="prof">${PROF.filter(([k]) => p[k]).map(([k, ic, l]) => `<div><dt><span aria-hidden="true">${ic}</span> ${l}</dt><dd>${esc(p[k])}</dd></div>`).join('')}</dl>
    <p class="muted tiny">Sources: ${(p.sources || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`).join(' · ')}</p></div>`;
}
function famBox(s) {
  const f = famOf(s); if (!f && !s.fact) return profileBox(s);
  return `${profileBox(s)}<div class="about-box small fam-box"><div class="about-h">💡 Did you know?</div>
    ${s.fact ? `<p>${esc(s.fact)}</p>` : ''}${f ? `<p>${esc(f.fact)}</p>
    <p class="muted"><b>${esc(f.name)}:</b> ${esc(f.tell)} <a href="#/fish" data-famlink="${esc(f.id)}">See the whole group</a></p>` : ''}</div>`;
}

export function card(s, open) {
  return `<details class="fish" id="sp-${esc(s.id)}" ${open ? 'open' : ''} data-wiki="${esc(s.wiki || '')}" data-sci="${esc(s.scientific || '')}" data-name="${esc(s.name)}">
    <summary>
      <div class="fish-head">
        <div class="thumb" data-thumb aria-hidden="true"></div>
        <div class="fish-txt"><strong>${esc(s.name)}</strong>${s.aka?.length ? `<span class="muted small fish-aka">${esc(s.aka.join(', '))}</span>` : ''}
          <span class="muted small"><i>${esc(s.scientific)}</i></span><span class="fish-badges">${statusBadge(s)}${s.licence && /required/.test(s.licence) ? ' <span class="badge warn">🪪 Licence</span>' : ''}${eatBadge(s)}</span></div>
      </div>
    </summary>
    <div class="body">
      <div class="gallery" data-gallery><span class="muted small">Loading photos…</span></div>
      ${s.caution ? `<p class="notice small">⚠ ${esc(s.caution)}</p>` : ''}
      ${s.licence ? `<p class="notice info small"><strong>🪪 Licence:</strong> ${esc(s.licence)}</p>` : ''}
      ${hasGuide(s.id) ? `<button class="btn primary wtc-btn" data-wtc="${esc(s.id)}">📍 Where to catch — ranked map of legal spots</button>` : ''}
      <button class="btn ghost pin-btn" data-pin="${esc(s.id)}" aria-pressed="${isPinned({ kind: 'species', id: s.id })}">${isPinned({ kind: 'species', id: s.id }) ? '📌 In your map tabs — tap to remove' : '📌 Add to my map tabs'}</button>
      ${limitsTable(s)}
      ${eatBox(s)}
      ${aboutBox(s)}
      ${s.id_tips ? `<p class="small"><strong>How to tell:</strong> ${esc(s.id_tips)}</p>` : ''}
      ${famBox(s)}
      ${s.region === 'north' ? '<p class="small muted">Mostly found north of Geraldton.</p>' : ''}
      ${s.more?.length ? `<ul class="small fish-more">${s.more.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
      <p class="small muted">From the shore you don't need a licence for most fish. Fishing from a powered boat (or using one to reach a spot) needs a Recreational Fishing from Boat Licence (RFBL).</p>
      <p class="small muted">Source: ${(s.sources || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`).join(' · ')} · checked ${esc(s.last_checked ?? '—')}.
</p>
    </div>
  </details>`;
}

export async function hydrateThumb(el) {
  if (el.dataset.thumbDone) return;
  el.dataset.thumbDone = '1';
  const thumb = el.querySelector('[data-thumb]');
  // iNaturalist first: its species photo is the animal itself. Several Wikipedia pages (e.g. southern school whiting)
  // lead with a range map instead, which showed as a world map on the tile (Chloe, 16 Dec).
  const g0 = await speciesGallery(el.dataset.sci, 6, el.dataset.name).catch(() => []);
  if (g0[0]) { thumb.style.backgroundImage = `url("${g0[0].src}")`; return; }
  const ph = await speciesPhoto(el.dataset.wiki);
  if (ph) {
    // library tiles are big: use the sharp copy, and fall back to the small one if it fails to load
    const want = el.classList.contains('fx-tile') && ph.sharp ? ph.sharp : ph.src;
    if (want === ph.src) { thumb.style.backgroundImage = `url("${ph.src}")`; return; }
    const im = new Image(); im.onload = () => { thumb.style.backgroundImage = `url("${want}")`; }; im.onerror = () => { thumb.style.backgroundImage = `url("${ph.src}")`; }; im.src = want;
    thumb.style.backgroundImage = `url("${ph.src}")`;   // show the small one straight away, swap in the sharp one when it arrives
    return;
  }
}

export async function hydrateGallery(el) {
  const box = el.querySelector('[data-gallery]');
  if (!box || box.dataset.done) return;
  box.dataset.done = '1';
  const name = el.querySelector('strong').textContent;
  let photos = await speciesGallery(el.dataset.sci, 6, el.dataset.name);
  if (!photos.length) {
    const ph = await speciesPhoto(el.dataset.wiki);
    if (ph) photos = [{ src: ph.src, attribution: 'Wikimedia Commons', license: 'see file page', page: ph.credit }];
  }
  if (!photos.length) { box.innerHTML = '<span class="muted small">No photos available yet.</span>'; return; }
  // smaller photos (Chloe, 14 Dec): several fit across, ‹ › buttons for a mouse, tap a photo to see it big
  box.innerHTML = `<div class="gal-wrap"><button class="gal-nav prev" aria-label="Previous photos" hidden>‹</button><div class="gal-strip">${photos.map((p, i) => `<figure class="gal-item"><img src="${esc(p.src)}" alt="${esc(name)} photo ${i + 1}" loading="lazy" data-big="${i}">
      <figcaption class="small muted"><a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.attribution)}</a> · ${esc(p.license)}</figcaption></figure>`).join('')}</div><button class="gal-nav next" aria-label="More photos" hidden>›</button></div>
    <p class="small muted" style="margin:4px 0 0">${photos.length} photo${photos.length > 1 ? 's' : ''} — swipe or use ‹ ›; tap a photo to see it big. Colours change with size, age and time out of the water.${photos[0].taxon ? ` More on <a href="${esc(photos[0].taxon)}" target="_blank" rel="noopener">iNaturalist</a>.` : ''}</p>`;
  const strip = box.querySelector('.gal-strip'), prev = box.querySelector('.prev'), next = box.querySelector('.next');
  const sync = () => { prev.hidden = strip.scrollLeft < 4; next.hidden = strip.scrollLeft + strip.clientWidth > strip.scrollWidth - 4; };
  const step = dir => strip.scrollBy({ left: dir * Math.max(160, strip.clientWidth * 0.8), behavior: 'smooth' });
  prev.onclick = e => { e.preventDefault(); e.stopPropagation(); step(-1); };
  next.onclick = e => { e.preventDefault(); e.stopPropagation(); step(1); };
  strip.addEventListener('scroll', sync, { passive: true });
  strip.querySelectorAll('img').forEach(im => im.addEventListener('load', sync, { once: true }));
  setTimeout(sync, 50);
  strip.addEventListener('click', e => { const im = e.target.closest('img[data-big]'); if (im) { e.preventDefault(); e.stopPropagation(); lightbox(photos, +im.dataset.big, name); } });
}

function lightbox(photos, i, name) {
  document.querySelector('.lightbox')?.remove();
  const lb = document.createElement('div'); lb.className = 'lightbox'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-label', `${name} photos`);
  const show = () => { const p = photos[i]; lb.innerHTML = `<button class="lb-x" aria-label="Close">✕</button>${photos.length > 1 ? '<button class="lb-nav prev" aria-label="Previous">‹</button><button class="lb-nav next" aria-label="Next">›</button>' : ''}
    <figure><img src="${esc(p.src.replace(/\/(square|small|medium)\./, '/large.'))}" alt="${esc(name)} photo ${i + 1}"><figcaption class="small">${i + 1} / ${photos.length} · <a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.attribution)}</a> · ${esc(p.license)}</figcaption></figure>`; };
  const close = () => { lb.remove(); document.removeEventListener('keydown', key, true); };
  const key = e => { if (['Escape', 'ArrowRight', 'ArrowLeft'].includes(e.key)) { e.stopPropagation(); e.preventDefault(); } if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') { i = (i + 1) % photos.length; show(); } if (e.key === 'ArrowLeft') { i = (i - 1 + photos.length) % photos.length; show(); } };
  lb.onclick = e => {
    if (e.target.closest('a')) return;
    if (e.target.closest('.lb-nav.next')) { i = (i + 1) % photos.length; show(); return; }
    if (e.target.closest('.lb-nav.prev')) { i = (i - 1 + photos.length) % photos.length; show(); return; }
    if (e.target.closest('img')) return;
    close();
  };
  document.addEventListener('keydown', key, true);   // capture: Esc closes the photo, not the card behind it
  show(); document.body.appendChild(lb);
}

export function renderFish(view, sub) {
  if (sub === 'id') { view.innerHTML = subnav('id') + '<div id="fish-body"></div>'; renderFishId(view.querySelector('#fish-body')); return; }
  if (sub === 'guides') { view.innerHTML = subnav('guides') + '<div id="fish-body"></div>'; renderGuides(view.querySelector('#fish-body')); return; }
  if (sub === 'rules') { view.innerHTML = subnav('rules') + '<div id="fish-body"></div>'; renderRules(view.querySelector('#fish-body')); return; }

  const focus = sub && sub !== '' ? decodeURIComponent(sub) : null;
  const all = [...state.data.species.species].sort((a, b) => a.name.localeCompare(b.name));
  if (caughtIds === null) { loadCaught().then(() => { if ((location.hash || '').startsWith('#/fish') && !/#\/fish\/(id|guides|rules)/.test(location.hash)) renderFish(view, sub); }); }
  const one = focus && all.find(x => x.id === focus);
  if (one) {   // one species: its full card on its own page, with a clear way back
    view.innerHTML = `${subnav('')}<a class="fx-back" href="#/fish">← All fish</a><div id="fish-list">${card(one, true)}</div>`;
    const el = view.querySelector('details.fish'); hydrateThumb(el); hydrateGallery(el);
    el.addEventListener('toggle', () => { if (!el.open) location.hash = '#/fish'; });
    view.querySelector('#fish-list').addEventListener('click', e => {
      const fl = e.target.closest('[data-famlink]'); if (fl) { jumpTo = fl.dataset.famlink; return; }
      const b = e.target.closest('[data-wtc]'); if (b) { openWhereToCatch(b.dataset.wtc); return; }
      const pn = e.target.closest('[data-pin]'); if (pn) { const on = togglePin({ kind: 'species', id: pn.dataset.pin }); pn.setAttribute('aria-pressed', on); pn.textContent = on ? '📌 In your map tabs — tap to remove' : '📌 Add to my map tabs'; }
    });
    view.scrollTop = 0;
    return;
  }
  const local = all.filter(s => s.region !== 'north');
  const list = all.filter(s =>
    (query || filter === 'north' || filter === 'urchin' ? true : s.region !== 'north') &&
    (filter === 'all' || filter === 'north' || filter === 'urchin' || filter === 'mapguide' || filter === 'eat' || filter === 'noeat' || (filter === 'protected' ? s.status !== 'limits' : filter === 'spear' ? s.activities?.includes('spear') : s.status === 'limits')) &&
    (filter !== 'urchin' || s.group === 'Sea urchins') && (filter !== 'mapguide' || hasGuide(s.id)) &&
    (filter !== 'eat' || (s.status === 'limits' && ['great', 'good', 'ok', 'poor', 'eaten'].includes(s.eating?.verdict)))   /* every sourced 'people eat it', rated or not (bug sweep 17 Dec: 'eaten' species were missing) */ && (filter !== 'noeat' || ['toxic', 'danger', 'caution', 'venomous'].includes(s.eating?.verdict)) &&
    (filter !== 'urchin' || urchinEat === 'all' || (s.eating?.verdict || 'unknown') === urchinEat) &&
    (!query || [s.name, s.scientific, s.group || '', ...(s.aka || [])].join(' ').toLowerCase().includes(query.toLowerCase())));
  const caught = caughtIds || new Set();
  const nCaught = local.filter(x => caught.has(x.id)).length;

  if (focus && !list.some(s => s.id === focus)) { const f = all.find(s => s.id === focus); if (f) list.unshift(f); }   // a link to one species always shows it, whatever the filter
  // Tidier library (Chloe, 15 Dec): pipis are a tile at the top of the grid, not a separate banner; short header;
  // search + show-menu on one row; where the info comes from moves to the bottom.
  // grouped by look-alike family unless you're searching (then one flat list of matches)
  const FAMS = state.data.species.families || [];
  const grouped = !query && FAMS.length > 0;
  const groups = grouped ? FAMS.map(f => [f, list.filter(x => (x.family || 'other') === f.id)]).filter(([, xs]) => xs.length) : [];
  const pipiTile = filter === 'all' && !query && !mineOnly ? `<a class="fx-tile fx-eat fx-special" href="#/pipis" data-wiki="Donax deltoides" data-sci="Donax deltoides" data-name="Pipi">
    <span class="fx-photo" data-thumb aria-hidden="true"></span><span class="fx-live">Live</span>
    <span class="fx-name">Pipis (surf clams)</span></a>` : '';
  view.innerHTML = `${subnav('')}
    <div class="fx-head"><h1>Fish library</h1><span class="muted small">${local.length} species · Geraldton → Esperance</span></div>
    <div class="fish-filters2">
      <div class="search-field"><input type="search" id="fq" placeholder="Search fish, crabs, urchins…" value="${esc(query)}" aria-label="Search fish"></div>
      <select id="ff" aria-label="Show">
        <option value="all" ${filter === 'all' ? 'selected' : ''}>All (${local.length})</option>
        <option value="north" ${filter === 'north' ? 'selected' : ''}>All of WA, incl. north (${all.length})</option>
        <option value="keep" ${filter === 'keep' ? 'selected' : ''}>Can keep</option>
        <option value="eat" ${filter === 'eat' ? 'selected' : ''}>🍽 Edible (sourced)</option>
        <option value="noeat" ${filter === 'noeat' ? 'selected' : ''}>☠ Poisonous / care</option>
        <option value="protected" ${filter === 'protected' ? 'selected' : ''}>Protected / dangerous</option>
        <option value="spear" ${filter === 'spear' ? 'selected' : ''}>Spearfishing</option>
        <option value="urchin" ${filter === 'urchin' ? 'selected' : ''}>Sea urchins</option>
        <option value="mapguide" ${filter === 'mapguide' ? 'selected' : ''}>📍 Has a catch map</option>
      </select>
    </div>
    ${filter === 'urchin' ? urchinBar(all) : ''}
    ${filter === 'urchin' ? `<button class="btn ghost" id="pin-group" data-group="Sea urchins" style="margin:6px 0">${isPinned({ kind: 'group', group: 'Sea urchins' }) ? '📌 "Sea urchins" is a map tab — tap to remove' : '📌 Add "Sea urchins" as a map tab'}</button>` : ''}
    <div class="fx-bar"><span class="fx-count"><b>${nCaught}</b> / ${local.length} caught</span>
      <label class="fx-mine"><input type="checkbox" id="fx-mine" ${mineOnly ? 'checked' : ''}> My catches</label></div>
    ${grouped ? `<nav class="fx-jump" aria-label="Jump to a group">${groups.map(([f, xs]) => `<button type="button" data-jump="${esc(f.id)}">${esc(f.name.split(/[:,&]| \(/)[0].trim())} <span>${xs.length}</span></button>`).join('')}</nav>` : ''}
    <div id="fish-list">${pipiTile ? `<div class="fx-grid fx-top">${pipiTile}</div>` : ''}${!list.length ? '<p class="muted">No fish match.</p>' : grouped
      ? groups.map(([f, xs]) => `<section class="fx-fam" id="fam-${esc(f.id)}">
          <div class="fx-fam-h"><h2>${esc(f.name)} <span class="muted">${xs.length}</span></h2>
            <p class="fx-fam-fact">💡 ${esc(f.fact)}</p>
            <details class="fx-fam-tell"><summary>How to tell them apart</summary><p>${esc(f.tell)}</p></details></div>
          <div class="fx-grid">${xs.map(x => tile(x, caught.has(x.id), mineOnly)).join('')}</div></section>`).join('')
      : `<div class="fx-grid">${list.map(x => tile(x, caught.has(x.id), mineOnly)).join('')}</div>`}</div>
    <p class="muted small">Not sure what you caught? Try <a href="#/fish/id">Identify</a>. If you can't identify it, release it.</p>
    <details class="ly-more"><summary>Where the names, limits and photos come from</summary><div class="body small">${SOURCES_NOTE}</div></details>`;

  // load thumbnails only as cards scroll into view (100+ species)
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); hydrateThumb(e.target); } }), { rootMargin: '200px' }) : null;
  view.querySelectorAll('.fx-tile').forEach(el => { if (io) io.observe(el); else hydrateThumb(el); });
  // back from a species card: return to where you were in the list, not the top (Chloe, 15 Dec)
  if (!jumpTo && backTo && !query) {
    const { id, top } = backTo; backTo = null;
    requestAnimationFrame(() => { const el = view.querySelector(`.fx-tile[href="#/fish/${CSS.escape(encodeURIComponent(id))}"]`); view.scrollTop = top;
      if (el) { const r = el.getBoundingClientRect(), vr = view.getBoundingClientRect(); if (r.top < vr.top + 60 || r.bottom > vr.bottom - 80) el.scrollIntoView({ block: 'center' }); el.classList.add('fx-was'); setTimeout(() => el.classList.remove('fx-was'), 1200); } });
  }
  view.querySelector('#fish-list')?.addEventListener('click', e => { const a = e.target.closest('.fx-tile[href^="#/fish/"]'); if (a) backTo = { id: decodeURIComponent(a.getAttribute('href').slice(7)), top: view.scrollTop }; }, true);
  if (jumpTo) { const j = jumpTo; jumpTo = null; requestAnimationFrame(() => view.querySelector('#fam-' + j)?.scrollIntoView({ block: 'start' })); }
  view.querySelectorAll('[data-jump]').forEach(b => b.addEventListener('click', () => view.querySelector('#fam-' + b.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  view.querySelector('#fx-mine')?.addEventListener('change', e => { mineOnly = e.target.checked; renderFish(view); });
  const fq = view.querySelector('#fq');
  fq.addEventListener('input', () => { query = fq.value; const pos = fq.selectionStart; renderFish(view); const n = view.querySelector('#fq'); n.focus(); n.setSelectionRange(pos, pos); });
  view.querySelector('#ff').addEventListener('change', e => { filter = e.target.value; renderFish(view); });
  view.querySelectorAll('[data-ueat]').forEach(b => b.addEventListener('click', () => { urchinEat = b.dataset.ueat; renderFish(view); }));
  view.querySelector('#fish-list').addEventListener('click', e => {
    const b = e.target.closest('[data-wtc]'); if (b) { openWhereToCatch(b.dataset.wtc); return; }
    const p = e.target.closest('[data-pin]'); if (p) { const on = togglePin({ kind: 'species', id: p.dataset.pin }); p.setAttribute('aria-pressed', on); p.textContent = on ? '📌 In your map tabs — tap to remove' : '📌 Add to my map tabs'; }
  });
  view.querySelector('#pin-group')?.addEventListener('click', e => { const on = togglePin({ kind: 'group', group: e.currentTarget.dataset.group }); e.currentTarget.textContent = on ? `📌 "${e.currentTarget.dataset.group}" is a map tab — tap to remove` : `📌 Add "${e.currentTarget.dataset.group}" as a map tab`; });
}
