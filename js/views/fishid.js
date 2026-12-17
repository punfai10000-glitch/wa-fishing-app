// Fish ID: take a photo and the app finds matches automatically (on-phone AI, Seek by iNaturalist — Chloe,
// 16 Dec), with the old 3 questions folded underneath as a fallback. It never claims a confirmed identification.
import { state } from '../app.js';
import { esc } from '../ui.js';
import { hydrateThumb } from './fish.js';
import { shrink, seekLink } from '../fishai.js';
import { aiIdentify, aiReady, AI_MB } from '../fishai-local.js';

// A real example photo on each answer (Chloe, 15 Dec: "provide img reference so it's easier to choose").
// Each example is a common WA species that has that trait in our data.
const EXAMPLE = {
  shape: { slender: 'southern_garfish', torpedo: 'australian_salmon', deep_oval: 'pink_snapper', flat: 'greenback_flounder', squid: 'southern_calamari', ray: 'southern_eagle_ray', seadragon: 'leafy_seadragon', shark: 'bronze_whaler' },
  marks: { plain_silver: 'tailor', spots: 'king_george_whiting', stripes: 'tarwhine', colourful: 'western_blue_groper', dark: 'black_bream' },
  feature: { beak: 'southern_garfish', teeth: 'tailor', gill_spot: 'skipjack_trevally', big_head: 'wa_dhufish', squid_fins: 'giant_cuttlefish' },
};

const answers = { shape: null, marks: null, feature: null };
let photoUrl = null, photoBlob = null;
let qOpen = false;
let ai = null;   // { busy, stage, pct } | { top } | { err } for the current photo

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
  view.innerHTML = `
  <div>
    <h1>Fish ID</h1>
    <p class="muted small">Take or choose a photo and the app suggests what it is — free, no sign-in. The AI runs on your phone, so the photo never leaves it.</p>

    <div class="card photo-drop">
      ${photoUrl ? `<img src="${photoUrl}" alt="Your fish photo">` : '<div class="muted">No photo yet</div>'}
      <label class="btn primary" for="photo">📷 ${photoUrl ? 'Change photo' : 'Take or choose photo'}</label>
      <input id="photo" type="file" accept="image/*" capture="environment" hidden>
    </div>

    ${photoBlob ? `<div class="card ai-card">
      <h2>What is it?</h2>
      <div aria-live="polite">${aiHTML()}</div>
      <p class="small muted" style="margin-top:14px">Second opinion (opens another app):</p>
      <a class="btn ai-big" href="${seekLink()}" target="_blank" rel="noopener">🌿 Seek by iNaturalist (free app, no account)</a>
      <p class="small muted">In Seek, tap the photo button and pick this picture from your camera roll. Seek works out what it is on your phone and also works offline.</p>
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
  view.querySelector('#ai-go')?.addEventListener('click', () => runAI(view));
  view.querySelectorAll('.ai-res[data-wiki]').forEach(b => { if (!b.closest('.ai-more')) hydrateThumb(b); });
  view.querySelector('.ai-more')?.addEventListener('toggle', e => { if (e.target.open) e.target.querySelectorAll('.ai-res[data-wiki]').forEach(b => { if (!b.dataset.h) { b.dataset.h = 1; hydrateThumb(b); } }); });
  view.querySelector('#photo').addEventListener('change', e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(f); photoBlob = null; ai = null;
    const go = b => { photoBlob = b; renderFishId(view); if (aiReady()) runAI(view); };   // model already on the phone: just go
    shrink(f).then(go).catch(() => go(f));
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


function aiHTML() {
  if (!ai) return `<button class="btn primary ai-big" id="ai-go" type="button">🤖 Identify on this phone — free</button>
    ${aiReady() ? '' : `<p class="small muted">The first time, the phone downloads the fish AI (about ${AI_MB} MB — use Wi-Fi) and spends a minute learning the ${state.data.species.species.length} species in the library. After that it takes a few seconds and works offline.</p>`}`;
  if (ai.busy) return `<div class="ai-busy"><div class="row"><span class="spin" aria-hidden="true"></span><b>${esc(ai.label)}</b></div>
    ${ai.pct != null ? `<div class="match" aria-hidden="true"><span style="width:${ai.pct}%"></span></div>` : ''}</div>`;
  if (ai.err) return `<p class="small"><b>The on-phone AI didn't work on this phone.</b> ${esc(ai.err)}</p><button class="btn ai-big" id="ai-go" type="button">Try again</button>`;
  const top = ai.top;
  if (top[0].notFish) return `<p><b>Can't see a fish clearly.</b> Try a side-on photo of the whole fish, filling most of the picture.</p>`;
  const fish = top.filter(x => x.s).slice(0, 20);   // Chloe, 17 Dec: "needs more possible matches" — 8 shown, up to 12 more folded
  const best = fish[0].p;
  const word = best >= 0.6 ? 'Most likely' : best >= 0.3 ? 'Probably' : 'Best guess';
  const row = (x, i) => `<a class="ai-res" href="#/fish/${esc(x.s.id)}" data-wiki="${esc(x.s.wiki || '')}" data-sci="${esc(x.s.scientific || '')}" data-name="${esc(x.s.name)}">
      <span class="id-ph" data-thumb aria-hidden="true"></span>
      <span class="ai-t"><span class="small muted">${i ? `#${i + 1}` : word}</span><b>${esc(x.s.name)}</b>${x.s.status === 'protected' ? ' <span class="pill poor">Protected</span>' : ''}
      <span class="match" aria-hidden="true"><span style="width:${Math.max(6, Math.round(x.p / best * 100))}%"></span></span></span></a>`;   // bars compare the matches with each other: raw % look tiny across 353 species
  const more = fish.slice(8);
  return `<p class="small muted">${best >= 0.3 ? '' : 'The AI isn\'t sure — compare the photos carefully. '}${fish.length} possible matches, best first. Tap one to see its photo, limits and how to tell look-alikes apart.</p>
    <p class="small muted">Fish common between Geraldton and Esperance are ranked a little higher, tropical and freshwater ones a little lower.</p>
    ${fish.slice(0, 8).map(row).join('')}
    ${more.length ? `<details class="ai-more"><summary>Show ${more.length} more possible matches</summary>${more.map((x, i) => row(x, i + 8)).join('')}</details>` : ''}`;
}

async function runAI(view) {
  if (!photoBlob || ai?.busy) return;
  const blob = photoBlob;
  const paint = () => { const box = view.querySelector('.ai-card [aria-live]'); if (box) box.innerHTML = aiHTML(); view.querySelector('#ai-go')?.addEventListener('click', () => runAI(view)); };
  ai = { busy: true, label: 'Starting the AI…' }; paint();
  try {
    const top = await aiIdentify(blob, state.data.species.species, m => {
      if (photoBlob !== blob) return;
      if (m.stage === 'download') ai = { busy: true, label: `Downloading the fish AI — ${Math.round(m.loaded / 1e6)} of ${Math.round(m.total / 1e6)} MB (once only)`, pct: Math.round(m.loaded / m.total * 100) };
      else if (m.stage === 'learn') ai = { busy: true, label: `Learning the fish library — ${m.done} of ${m.total} (once only)`, pct: Math.round(m.done / m.total * 100) };
      else ai = { busy: true, label: 'Looking at your photo…' };
      paint();
    });
    if (photoBlob !== blob) return;
    ai = { top };
  } catch (e) {
    if (photoBlob !== blob) return;
    ai = { err: navigator.onLine ? (e.message || '').slice(0, 160) : 'You\'re offline — the first download needs internet.' };
  }
  renderFishId(view);
}
