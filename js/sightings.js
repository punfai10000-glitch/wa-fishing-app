// "What did you see?" picker for the diary: pick creatures by type and photo, so you don't need to know names.
// Each sighting keeps the type, the species if picked (or "not sure"), its size, how many, and where it was.
// Photos come from iNaturalist via wiki.js (openly licensed, cached on the phone for 30 days).
import { state } from './app.js';
import { esc } from './ui.js';
import { speciesGallery } from './wiki.js';

// Types a swimmer can recognise without knowing names. `pick` says which species from the library belong to it.
const has = (s, ...w) => w.some(x => s.name.toLowerCase().includes(x));
const shape = s => s.traits?.shape || [];
export const TYPES = [
  { id: 'fish', icon: '🐟', label: 'Fish', pick: s => !TYPES.slice(1).some(t => t.pick && t.pick(s)) && s.group !== 'Freshwater' && !s.pest },   // sea fish only
  { id: 'crab', icon: '🦀', label: 'Crab, prawn or cray', pick: s => has(s, 'crab', 'lobster', 'prawn') },
  { id: 'squid', icon: '🐙', label: 'Octopus, squid or cuttlefish', pick: s => shape(s).includes('squid') || has(s, 'calamari', 'octopus', 'squid', 'cuttlefish') },
  { id: 'shell', icon: '🐚', label: 'Shell, abalone or urchin', pick: s => has(s, 'abalone', 'pipi', 'cockle', 'mussel', 'scallop', 'urchin', 'sand dollar') },
  { id: 'shark', icon: '🦈', label: 'Shark', pick: s => shape(s).includes('shark') },
  { id: 'ray', icon: '🔷', label: 'Ray or stingray', pick: s => shape(s).includes('ray') || /\bray\b|stingray|shovelnose|skate\b/i.test(s.name) },
  { id: 'seal', icon: '🦭', label: 'Seal or sea lion' },
  { id: 'dolphin', icon: '🐬', label: 'Dolphin or whale' },
  { id: 'turtle', icon: '🐢', label: 'Turtle' },
  { id: 'jelly', icon: '🪼', label: 'Jellyfish or bluebottle' },
  { id: 'bird', icon: '🐧', label: 'Penguin or seabird' },
  { id: 'other', icon: '❓', label: 'Something else' },
];
export const SIZES = [['thumb', 'Thumb-size'], ['hand', 'Hand-size'], ['forearm', 'Forearm'], ['arm', 'Arm-length'], ['bigger', 'Bigger than me']];
export const COUNTS = [['1', 'One'], ['few', 'A few'], ['lots', 'Lots']];
export const WHERES = [['rocks', 'Under or by rocks'], ['weed', 'In weed or seagrass'], ['sand', 'Over sand'], ['open', 'In open water'], ['surface', 'At the surface']];

const typeOf = id => TYPES.find(t => t.id === id);
const speciesById = id => state.data.species.species.find(s => s.id === id);
// "Help me narrow it down": best matches first (shape must match), nearshore species first among equals.
// Like the Fish ID helper's ranking, but it keeps every match, not just the top 5.
function rank(list, a) {
  const asked = Object.entries(a).filter(([, v]) => v && v !== 'none');
  if (!asked.length) return list.slice().sort(nearFirst);
  return list.map(s => {
    if (a.shape && !(s.traits?.shape || []).includes(a.shape)) return null;
    const hit = asked.filter(([q, v]) => (s.traits?.[q] || []).includes(v)).length;
    return hit ? { s, hit } : null;
  }).filter(Boolean).sort((x, y) => y.hit - x.hit || nearFirst(x.s, y.s)).map(x => x.s);
}
// creatures people meet near the shore first, then the rest A–Z
const nearFirst = (a, b) => ((b.group === 'Nearshore & estuarine') - (a.group === 'Nearshore & estuarine')) || a.name.localeCompare(b.name);

export function sightingText(x) {
  const t = typeOf(x.type), s = x.species && speciesById(x.species);
  const name = s ? s.name : x.name || `${t?.label || 'Something'} (not sure which)`;
  const bits = [SIZES.find(z => z[0] === x.size)?.[1], COUNTS.find(z => z[0] === x.count)?.[1], WHERES.find(z => z[0] === x.where)?.[1]?.toLowerCase()].filter(Boolean);
  return `${t?.icon || ''} ${name}${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

/** Puts the picker into `box`; returns () => the list of sightings. */
export function mountSightings(box, initial = []) {
  const list = initial.slice();
  let open = null;            // the type being picked from
  let query = '', idAns = { shape: null, marks: null, feature: null }, helping = false;

  const thumb = s => `<span class="sg-ph" data-sci="${esc(s.scientific || '')}" data-name="${esc(s.name)}"></span>`;
  const draw = () => {
    const t = open && typeOf(open);
    let picks = '';
    if (t) {
      let cands = t.pick ? state.data.species.species.filter(t.pick) : [];
      if (t.id === 'fish' && helping) cands = rank(cands, idAns);
      else if (query) cands = cands.filter(s => (s.name + ' ' + (s.aka || []).join(' ')).toLowerCase().includes(query.toLowerCase()));
      cands = (t.id === 'fish' && helping) ? cands : cands.slice().sort(nearFirst);
      const q = state.data.species.id_questions || [];
      picks = `<div class="sg-pick card">
        <div class="row" style="justify-content:space-between;align-items:center"><strong>${t.icon} ${esc(t.label)}</strong><button type="button" class="linklike small" data-sg-close>Close</button></div>
        <button type="button" class="sg-item sg-unsure" data-sg-add="">🤷 Not sure which — just “${esc(t.label.toLowerCase())}”</button>
        ${t.pick ? `${t.id === 'fish' ? `<div class="small" style="margin:6px 0">
            <button type="button" class="chip ${helping ? 'on' : ''}" data-sg-help>${helping ? '✓ ' : ''}Help me narrow it down</button>
            ${helping ? q.map(qq => `<div class="sg-q"><span>${esc(qq.text)}</span> ${qq.options.map(o => `<button type="button" class="chip ${idAns[qq.id] === o.id ? 'on' : ''}" data-sg-ans="${qq.id}:${o.id}">${esc(o.label)}</button>`).join('')}</div>`).join('') : ''}
          </div>` : ''}
          ${!helping ? `<input type="search" class="sg-search" placeholder="Or type a name if you know it" value="${esc(query)}">` : ''}
          <div class="sg-grid">${cands.slice(0, 40).map(s => `<button type="button" class="sg-item" data-sg-add="${esc(s.id)}">${thumb(s)}<span>${esc(s.name)}</span></button>`).join('') || '<p class="small muted">Nothing matches — pick “Not sure”, and add a photo if you can.</p>'}</div>
          ${cands.length > 40 ? `<p class="small muted">Showing 40 of ${cands.length} — type a name${t.id === 'fish' ? ' or use “Help me narrow it down”' : ''} to see others.</p>` : ''}` : ''}
      </div>`;
    }
    box.innerHTML = `
      <div class="optrow"><span>What did you see?</span></div>
      <p class="small muted" style="margin:0 0 6px">Tap a type, then pick by photo. Not sure? That's fine — pick “Not sure”.</p>
      <div class="sg-types">${TYPES.map(x => `<button type="button" class="chip ${open === x.id ? 'on' : ''}" data-sg-type="${x.id}">${x.icon} ${esc(x.label)}</button>`).join('')}</div>
      ${picks}
      <div class="sg-list">${list.map((x, i) => `<div class="card sg-row">
        <div class="row" style="justify-content:space-between"><strong>${esc(sightingText({ ...x, size: null, count: null, where: null }))}</strong><button type="button" class="linklike small" data-sg-del="${i}">Remove</button></div>
        ${[['size', 'Size', SIZES], ['count', 'How many', COUNTS], ['where', 'Where', WHERES]].map(([k, lab, opts]) => `<div class="sg-opts"><span class="small muted">${lab}</span> ${opts.map(([v, l]) => `<button type="button" class="chip small ${x[k] === v ? 'on' : ''}" data-sg-set="${i}:${k}:${v}">${esc(l)}</button>`).join('')}</div>`).join('')}
      </div>`).join('')}</div>`;
    // photos: first openly licensed iNaturalist photo of each shown species (cached), filled in as they arrive
    box.querySelectorAll('.sg-ph').forEach(el => speciesGallery(el.dataset.sci, 1, el.dataset.name).then(p => {
      if (p[0]) el.innerHTML = `<img src="${esc(p[0].src)}" alt="" loading="lazy" title="Photo: ${esc(p[0].attribution)} (${esc(p[0].license)})">`;
    }).catch(() => {}));
    const sIn = box.querySelector('.sg-search');
    if (sIn) sIn.addEventListener('input', e => { query = e.target.value; const pos = e.target.selectionStart; draw(); const n = box.querySelector('.sg-search'); n.focus(); n.setSelectionRange(pos, pos); });
  };

  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sgType) { open = open === b.dataset.sgType ? null : b.dataset.sgType; query = ''; helping = false; idAns = { shape: null, marks: null, feature: null }; }
    else if (b.hasAttribute('data-sg-close')) open = null;
    else if (b.hasAttribute('data-sg-help')) helping = !helping;
    else if (b.dataset.sgAns) { const [q, v] = b.dataset.sgAns.split(':'); idAns[q] = idAns[q] === v ? null : v; }
    else if (b.dataset.sgAdd !== undefined) { list.push({ type: open, species: b.dataset.sgAdd || null }); open = null; }
    else if (b.dataset.sgDel) list.splice(+b.dataset.sgDel, 1);
    else if (b.dataset.sgSet) { const [i, k, v] = b.dataset.sgSet.split(':'); list[+i][k] = list[+i][k] === v ? null : v; }
    else return;
    draw();
  });
  draw();
  return () => list.map(x => Object.fromEntries(Object.entries(x).filter(([, v]) => v != null)));
}
