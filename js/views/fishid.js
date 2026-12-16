// Fish ID: take a photo and the app finds matches automatically (on-phone AI, iNaturalist, Google Lens — Chloe,
// 16 Dec), with the old 3 questions folded underneath as a fallback. It never claims a confirmed identification.
import { state } from '../app.js';
import { esc } from '../ui.js';
import { hydrateThumb } from './fish.js';
import { shrink, inatToken, setInatToken, forgetInatToken, inatIdentify, openInLens, matchLibrary, TOKEN_PAGE } from '../fishai.js';

// A real example photo on each answer (Chloe, 15 Dec: "provide img reference so it's easier to choose").
// Each example is a common WA species that has that trait in our data.
const EXAMPLE = {
  shape: { slender: 'southern_garfish', torpedo: 'australian_salmon', deep_oval: 'pink_snapper', flat: 'greenback_flounder', squid: 'southern_calamari', ray: 'southern_eagle_ray', seadragon: 'leafy_seadragon', shark: 'bronze_whaler' },
  marks: { plain_silver: 'tailor', spots: 'king_george_whiting', stripes: 'tarwhine', colourful: 'western_blue_groper', dark: 'black_bream' },
  feature: { beak: 'southern_garfish', teeth: 'tailor', gill_spot: 'skipjack_trevally', big_head: 'wa_dhufish', squid_fins: 'giant_cuttlefish' },
};

const answers = { shape: null, marks: null, feature: null };
let photoUrl = null, photoBlob = null;
let inat = null;      // { busy } | { results } | { err }
let local = null;     // same, for the on-phone AI
let qOpen = false;

export function rankSpecies(speciesList, a) {
  const asked = Object.entries(a).filter(([, v]) => v && v !== 'none');
  if (!asked.length) return [];
  return speciesList.map(s => {
    let hit = 0;
    for (const [q, v] of asked) if ((s.traits[q] || []).includes(v)) hit++;
    // shape is the strongest signal: a wrong shape rules a species out
    const shapeMiss = a.shape && !(s.traits.shape || []).includes(a.shape);
    return { s, pct: shapeMiss ? 0 : Math.round(hit / asked.length * 100) };
  }).filter(x => x.pct > 0).sort((x, y) => y.pct - x.pct).slice(0, 5);
}

export function renderFishId(view) {
  const { id_questions, species } = state.data.species;
  const results = rankSpecies(species, answers);
  const pct = x => x == null ? '' : `${Math.round(x)}%`;
  const libLink = (sci, label) => { const m = matchLibrary(sci, species); return m ? `<a class="small" href="#/fish/${esc(m.id)}">${esc(m.name)}: limits, photos &amp; facts →</a>` : ''; };
  const inatBox = !photoBlob ? '' : !inatToken() ? `
      <div class="ai-box"><div class="ai-h">🔬 iNaturalist <span class="muted small">· best for Australian sea life · photo is uploaded</span></div>
        <ol class="small ai-steps"><li>Sign in to iNaturalist (free) and open <a href="${TOKEN_PAGE}" target="_blank" rel="noopener">your iNaturalist key page ↗</a></li>
          <li>Copy everything on that page</li><li>Paste it here (it lasts 24 hours)</li></ol>
        <div class="ai-tok"><input id="inat-tok" type="text" placeholder='Paste {"api_token":"…"} here' autocomplete="off"><button class="btn primary" id="inat-save" type="button">Save</button></div></div>`
    : `<div class="ai-box"><div class="ai-h">🔬 iNaturalist <span class="muted small">· photo uploaded to iNaturalist</span><span class="spacer"></span><button class="linkish small" id="inat-forget" type="button">Disconnect</button></div>
        ${inat?.busy ? '<p class="muted"><span class="ml-spin"></span> Asking iNaturalist…</p>'
          : inat?.err ? `<p class="js-care small">${esc(inat.err)}</p><button class="btn" id="inat-go" type="button">Try again</button>`
          : inat?.results ? `${inat.results.length ? `<ul class="ai-list">${inat.results.map(r => `<li>${r.photo ? `<img src="${esc(r.photo)}" alt="" loading="lazy">` : '<span class="ai-noimg"></span>'}<div><b>${esc(r.common || r.name)}</b> <i class="muted small">${esc(r.name)}</i>${r.score != null ? `<span class="ai-pct">${pct(r.score)}</span>` : ''}<br>${libLink(r.name) || (r.url ? `<a class="small" href="${esc(r.url)}" target="_blank" rel="noopener">See on iNaturalist ↗</a>` : '')}</div></li>`).join('')}</ul>` : '<p class="muted">No suggestions.</p>'}
              ${inat.results.ancestor ? `<p class="small muted">iNaturalist is fairly sure it's in this group: <b>${esc(inat.results.ancestor.common || inat.results.ancestor.name)}</b> (${esc(inat.results.ancestor.rank)})</p>` : ''}`
          : '<button class="btn primary" id="inat-go" type="button">Ask iNaturalist</button>'}</div>`;
  view.innerHTML = `
  <div>
    <h1>Fish ID</h1>
    <p class="muted small">Take or choose a photo, then let iNaturalist or Google Lens suggest what it is. Your photo stays on your phone until you tap one of them.</p>

    <div class="card photo-drop">
      ${photoUrl ? `<img src="${photoUrl}" alt="Your fish photo">` : '<div class="muted">No photo yet</div>'}
      <label class="btn primary" for="photo">📷 ${photoUrl ? 'Change photo' : 'Take or choose photo'}</label>
      <input id="photo" type="file" accept="image/*" capture="environment" hidden>
    </div>

    ${photoBlob ? `<div class="card ai-card" aria-live="polite">
      <h2>Possible matches</h2>
      ${inatBox}
      <div class="ai-box"><div class="ai-h">🔎 Google Lens <span class="muted small">· opens in a new tab · photo goes to Google</span></div>
        <button class="btn" id="lens-go" type="button">Search this photo with Google Lens ↗</button></div>
      <p class="small muted">Tip: a side-on photo of the whole fish, in daylight, gives the best matches.</p>
    </div>` : ''}

    <details class="card id-q" ${qOpen || !photoBlob ? 'open' : ''}><summary><b>${photoBlob ? 'Still not sure? Narrow it down by shape' : 'No photo? Narrow it down by shape'}</b></summary>
    ${id_questions.map(q => `
      <div class="id-qs">
        <h3>${esc(q.text)}</h3>
        <div class="id-grid" role="group" aria-label="${esc(q.text)}">
          ${q.options.map(o => { const ex = species.find(x => x.id === EXAMPLE[q.id]?.[o.id]);
            return `<button class="id-opt" data-q="${q.id}" data-v="${o.id}" aria-pressed="${answers[q.id] === o.id}"${ex ? ` data-wiki="${esc(ex.wiki || '')}" data-sci="${esc(ex.scientific || '')}" data-name="${esc(ex.name)}"` : ''}>
              <span class="id-ph" ${ex ? 'data-thumb' : ''} aria-hidden="true">${ex ? '' : '?'}</span>
              <span class="id-l">${esc(o.label)}</span>${ex ? `<span class="id-ex">e.g. ${esc(ex.name)}</span>` : ''}</button>`; }).join('')}
        </div>
      </div>`).join('')}
      <div aria-live="polite">
      ${results.length ? `<h3>Shortlist from your answers</h3>${results.map(({ s, pct }) => `
        <div style="margin-bottom:14px">
          <div class="row"><strong>${esc(s.name)}</strong>${s.status === 'protected' ? ' <span class="pill poor">Protected</span>' : ''}<span class="spacer"></span><span class="small">${pct}% match</span></div>
          <div class="muted small"><i>${esc(s.scientific)}</i></div>
          <div class="match" aria-hidden="true"><span style="width:${pct}%"></span></div>
          <p class="small" style="margin:6px 0">${esc(s.id_tips)}</p>
          <a class="small" href="#/fish/${esc(s.id)}">Limits &amp; photo for ${esc(s.name)} →</a>
        </div>`).join('')}<button class="btn ghost" id="reset">Start again</button>` : ''}
      </div>
    </details>

    <div class="notice"><strong>These are suggestions, not a confirmed ID.</strong> Look-alikes can have different rules. Compare with the species card and the official DPIRD guides — if you're not sure what it is, or whether it's legal size, release it.</div>
  </div>`;

  view.querySelector('.id-q summary')?.addEventListener('click', () => { qOpen = !view.querySelector('.id-q').open; });   // only your own taps count, not the page opening it
  view.querySelector('#inat-save')?.addEventListener('click', () => {
    if (setInatToken(view.querySelector('#inat-tok').value)) { inat = null; renderFishId(view); askInat(view); }
    else { view.querySelector('#inat-tok').setCustomValidity('That doesn\'t look like the key — copy the whole page text'); view.querySelector('#inat-tok').reportValidity(); }
  });
  view.querySelector('#inat-forget')?.addEventListener('click', () => { forgetInatToken(); inat = null; renderFishId(view); });
  view.querySelector('#inat-go')?.addEventListener('click', () => askInat(view));
  view.querySelector('#lens-go')?.addEventListener('click', () => { if (photoBlob) openInLens(photoBlob); });
  view.querySelector('#photo').addEventListener('change', e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(f); photoBlob = null; inat = null; local = null;
    shrink(f).then(b => { photoBlob = b; renderFishId(view); if (inatToken()) askInat(view); }).catch(() => { photoBlob = f; renderFishId(view); });
    renderFishId(view);
  });
  view.querySelectorAll('.id-opt[data-wiki]').forEach(b => hydrateThumb(b));
  view.querySelectorAll('.id-opt').forEach(b => b.addEventListener('click', () => {
    answers[b.dataset.q] = answers[b.dataset.q] === b.dataset.v ? null : b.dataset.v;
    renderFishId(view);
  }));
  view.querySelector('#reset')?.addEventListener('click', () => {
    Object.keys(answers).forEach(k => { answers[k] = null; });
    renderFishId(view);
  });
}

async function askInat(view) {
  if (!photoBlob || inat?.busy) return;
  inat = { busy: true }; renderFishId(view);
  let lat, lng;
  try { const c = (await import('../map.js')).getMap()?.getCenter(); lat = c?.lat; lng = c?.lng; } catch { /* no map yet */ }
  try { inat = { results: await inatIdentify(photoBlob, { lat, lng }) }; }
  catch (e) { inat = e.code === 'token' ? null : { err: `Couldn't reach iNaturalist (${e.message}). Check your connection and try again.` }; }
  if (view.isConnected) renderFishId(view);
}
