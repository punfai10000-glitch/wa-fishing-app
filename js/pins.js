// "My tabs": species (or a whole group, e.g. Sea urchins) the user pins to a rail down the left side of the map.
// Tapping a tab opens everything the library knows about it in the bottom sheet: photos, limits, where & when,
// eating notes, how to tell it apart, and the "Where to catch" map. Saved on this device only.
import { state } from './app.js';
import { esc } from './ui.js';
import * as store from './storage.js';

const KEY = 'pinnedTabs';
const same = (a, b) => a.kind === b.kind && (a.kind === 'group' ? a.group === b.group : a.id === b.id);
export const pins = () => store.get(KEY, []);
export const isPinned = item => pins().some(p => same(p, item));
export function togglePin(item) {
  const list = pins(), on = !list.some(p => same(p, item));
  store.set(KEY, on ? [...list, item] : list.filter(p => !same(p, item)));
  renderRail();
  return on;
}

const speciesOf = id => state.data?.species?.species?.find(s => s.id === id);
const GROUP_ICON = { 'Sea urchins': '🟣', Crustaceans: '🦞', Molluscs: '🐚', 'Sharks & rays': '🦈' };
function label(p) {
  if (p.kind === 'group') return p.group;
  const s = speciesOf(p.id); return s ? s.name : p.id;
}
const short = t => t.length > 11 ? t.replace(/^(Western|Southern|Australian|Common) /, '').slice(0, 11) : t;

function placeRail(rail) {
  const wrap = document.getElementById('map-wrap'); if (!wrap || !rail) return;
  const w = wrap.getBoundingClientRect();
  const sw = wrap.querySelector('.act-switch')?.getBoundingClientRect();
  // wide screens: the switch sits at the top, so start below it; phones: it's at the bottom, keep the CSS position
  rail.style.top = sw && sw.height && sw.top - w.top < w.height / 3 ? `${Math.round(sw.bottom - w.top + 10)}px` : '';
  const sheet = document.getElementById('sheet');
  const side = sheet && !sheet.hidden && window.innerWidth >= 900 ? sheet.getBoundingClientRect() : null;
  rail.style.left = side && side.left - w.left < 40 ? `${Math.round(side.right - w.left + 8)}px` : '8px';
}

export function renderRail() {
  const wrap = document.getElementById('map-wrap'); if (!wrap || !state.data) return;
  let rail = document.getElementById('pin-rail');
  if (!rail) {
    rail = document.createElement('nav'); rail.id = 'pin-rail'; rail.className = 'pin-rail'; rail.setAttribute('aria-label', 'My tabs');
    wrap.appendChild(rail);
    placeRail(rail);
    // keep it clear of the Fishing/Spearfishing switch and of the side panel on wide screens
    window.addEventListener('resize', () => placeRail(rail));
    const top = wrap.querySelector('.act-switch'), sheet = document.getElementById('sheet');
    if (window.ResizeObserver && top) new ResizeObserver(() => placeRail(rail)).observe(top);
    if (sheet) new MutationObserver(() => placeRail(rail)).observe(sheet, { attributes: true, attributeFilter: ['hidden', 'data-state', 'style', 'class'] });
    rail.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.add != null) { openAddSheet(); return; }
      if (b.dataset.toggle != null) { store.set('railOpen', !store.get('railOpen', false)); renderRail(); return; }
      const p = pins()[+b.dataset.i]; if (p) openPinned(p);
    });
  }
  const list = pins();
  // Chloe 14 Dec: the rail blocked the map. Nothing pinned → nothing on the map (add tabs from LAYERS or the Fish
  // library); pinned → one small button that opens the small round tabs.
  rail.hidden = !list.length;
  const open = store.get('railOpen', false);
  rail.classList.toggle('open', open);
  if (!open) { rail.innerHTML = `<button class="pin-toggle" data-toggle aria-expanded="false" title="My tabs: ${esc(list.map(label).join(', '))}"><span aria-hidden="true">📌</span><b>${list.length}</b></button>`; placeRail(rail); return; }
  rail.innerHTML = `<button class="pin-toggle" data-toggle aria-expanded="true" title="Hide my tabs"><span aria-hidden="true">✕</span></button>` + list.map((p, i) => `<button class="pin-tab" data-i="${i}" title="${esc(label(p))}"><span class="pin-ic" data-thumb-id="${p.kind === 'species' ? esc(p.id) : ''}" aria-hidden="true">${p.kind === 'group' ? GROUP_ICON[p.group] || '📂' : ''}</span><span class="pin-lb">${esc(short(label(p)))}</span></button>`).join('')
    + `<button class="pin-tab pin-add" data-add title="Add a tab"><span class="pin-ic" aria-hidden="true">＋</span><span class="pin-lb">${list.length ? 'Add' : 'My tabs'}</span></button>`;
  thumbs(rail);
  placeRail(rail);
}

async function thumbs(root) {
  const { speciesPhoto, speciesGallery } = await import('./wiki.js');
  for (const el of root.querySelectorAll('[data-thumb-id]')) {
    const s = speciesOf(el.dataset.thumbId); if (!s) continue;
    const ph = await speciesPhoto(s.wiki).catch(() => null);
    const src = ph?.src || (await speciesGallery(s.scientific, 1, s.name).catch(() => []))[0]?.src;
    if (src) el.style.backgroundImage = `url("${src}")`;
  }
}

export async function openPinned(p) {
  const [{ openSheet, closeSheet }, fish, { openWhereToCatch }] = await Promise.all([import('./sheet.js'), import('./views/fish.js'), import('./wheretocatch.js')]);
  const members = p.kind === 'group' ? state.data.species.species.filter(s => s.group === p.group && s.region !== 'north') : [speciesOf(p.id)].filter(Boolean);
  if (!members.length) return;
  // compact (Chloe, 14 Dec: the card covered almost the whole screen): a short peek with each species closed — tap one to open it
  const body = openSheet(`<div class="pin-sheet">${members.length > 1 ? `<p class="small muted" style="margin:0 0 6px">${members.length} species — tap one for photos, limits and where &amp; when.</p>` : ''}
      ${members.map(s => fish.card(s, false)).join('')}
      <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">${members.length === 1 ? `<button class="btn primary" data-wtc="${esc(members[0].id)}">📍 Where to catch</button>` : ''}<button class="btn ghost" data-unpin>Remove this tab</button></div></div>`,
    { title: label(p), state: 'peek' });
  body.querySelectorAll('details.fish').forEach(el => {
    fish.hydrateThumb(el);
    el.addEventListener('toggle', () => { if (el.open) fish.hydrateGallery(el); });
  });
  body.onclick = e => {
    const w = e.target.closest('[data-wtc]'); if (w) { closeSheet(); openWhereToCatch(w.dataset.wtc); return; }
    const pin = e.target.closest('[data-pin]'); if (pin) { const on = togglePin({ kind: 'species', id: pin.dataset.pin }); pin.textContent = on ? '📌 In your map tabs — tap to remove' : '📌 Add to my map tabs'; return; }
    if (e.target.closest('[data-unpin]')) { togglePin(p); closeSheet(); }
  };
}

export async function openAddSheet() {
  const { openSheet, closeSheet } = await import('./sheet.js');
  const all = [...state.data.species.species].filter(s => s.region !== 'north').sort((a, b) => a.name.localeCompare(b.name));
  const groups = [...new Set(all.map(s => s.group).filter(Boolean))].sort();
  let q = '';
  const list = () => all.filter(s => !q || [s.name, s.group || '', ...(s.aka || [])].join(' ').toLowerCase().includes(q))
    .slice(0, 40).map(s => `<li><button class="sp-pick" data-sp="${esc(s.id)}"><span><strong>${esc(s.name)}</strong><small>${esc(s.group || '')}</small></span><span class="pin-state">${isPinned({ kind: 'species', id: s.id }) ? '📌' : '＋'}</span></button></li>`).join('');
  const body = openSheet(`<p class="small muted" style="margin:0 0 8px">Pick a species or a whole group. It gets its own tab on the left of the map — tap it any time for photos, limits, where &amp; when, and where to catch it.</p>
    <div class="chips-row">${groups.map(g => `<button class="chip ${isPinned({ kind: 'group', group: g }) ? 'on' : ''}" data-group="${esc(g)}">📂 ${esc(g)}</button>`).join('')}</div>
    <input id="pin-q" type="search" class="sp-q" placeholder="Search species (e.g. urchin, crab, whiting)" aria-label="Search species">
    <ul class="sp-list" id="pin-list">${list()}</ul>`, { title: 'Add a tab', state: 'half' });
  body.querySelector('#pin-q').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); body.querySelector('#pin-list').innerHTML = list(); });
  body.onclick = e => {
    const g = e.target.closest('[data-group]'); if (g) { const on = togglePin({ kind: 'group', group: g.dataset.group }); g.classList.toggle('on', on); return; }
    const s = e.target.closest('[data-sp]'); if (s) { const on = togglePin({ kind: 'species', id: s.dataset.sp }); s.querySelector('.pin-state').textContent = on ? '📌' : '＋'; }
  };
}
