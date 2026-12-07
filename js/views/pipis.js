// Pipis (surf clams) page: Bunbury -> Esperance beaches, when the swash zone is workable (tide + swell), how well
// each beach is verified (4 tiers), and the rules/safety. Opened from the pinned card at the top of the Species tab.
import { state, evalFor } from '../app.js';
import { esc } from '../ui.js';
import { nearestCoastPoint } from '../coast.js';
import { legalStatus } from '../zones.js';
import { listTrips, setDraft } from '../diary.js';
import { summarise, STATUS, TIERS, fieldCheck, SWELL_OK, SWELL_MAX, tideAt, swellFit, REGIONS, regionOf } from '../pipis.js';
import { onTimeChange, dockTimeBar, undockTimeBar, selectedTimeRaw, timeOffset, measuredTide } from '../coastmap.js';
import * as store from '../storage.js';

const nav = { region: store.get('pipiRegion', 'all'), q: '', workable: !!store.get('pipiWorkable', false), verified: !!store.get('pipiVerified', false) };

const HOUR = 3600e3;
let data = null, sortBy = 'timing', showAll = false, mini = null, markers = new Map(), unlisten = null, rafId = 0;

export async function loadPipis() {
  if (!data) data = await fetch('data/pipis.json').then(r => r.json());
  return data;
}

// a location object the engine can score: the matching OpenStreetMap beach if the app has it (its own shore facing),
// otherwise the nearest coast forecast point's facing
export function pipiLoc(b) {
  if (b._loc) return b._loc;
  const osm = (state.osmSpots || []).find(l => l.type === 'beach' && l.name === b.name && Math.hypot((l.geometry.coordinates[0] - b.lng) * 0.83, l.geometry.coordinates[1] - b.lat) * 111 < 3);
  const n = nearestCoastPoint(b.lat, b.lng, 40);
  b._loc = {
    id: b.id, name: b.name, type: 'beach', activities: ['shore'], status: 'osm', osm: true, virtual: true, pipi: true,
    condFrom: osm?.condFrom || n?.p.id, region: osm?.region || n?.p.region, sea: osm?.sea || n?.p.sea,
    exposure: osm?.exposure || n?.p.exposure, facing: osm?.facing ?? n?.p.facing,
    geometry: { type: 'Point', coordinates: [b.lng, b.lat] }, terrain: ['sand'], species_evidence: [], restrictions: [], sources: ['OpenStreetMap']
  };
  return b._loc;
}

const fmtT = t => new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(':00', '');
const fmtHM = t => new Date(t).toLocaleTimeString('en-AU', { timeZone: 'Australia/Perth', hour: 'numeric', minute: '2-digit' }).replace(':00', '');
const dayOf = t => new Date(t + 8 * HOUR).toISOString().slice(0, 10);

// Collecting pipis is hand collection. The app's zone check is for line fishing, so: sanctuaries stay banned, but a
// zone that bans line fishing while allowing hand collection (Wudjari wildlife zones: "abalone, rock lobster, octopus,
// shells") becomes a caution — whether live pipis count as "shells" there isn't stated.
export function pipiLegal(loc) {
  const ls = legalStatus(state.data.zones, loc, 'shore');
  // pipis live at the water's edge: a beach whose point is within 100 m of a sanctuary edge has its swash zone in or
  // right at the sanctuary, so it is flagged (not counted as a normal beach)
  const near = ls.state === 'caution' && /about (\d+) m from (?:the edge of )?the (.+?Sanctuary Zone[^(.]*)/i.exec(ls.text || '');
  if (near && +near[1] <= 100) return { ...ls, state: 'edge', text: `The beach is about ${near[1]} m from the ${near[2].trim()} — the water's edge where pipis live is likely inside it. No collecting in a sanctuary: check the DBCA zone map before you go.` };
  if (ls.state !== 'blocked' || (ls.zones || []).some(z => z.type === 'sanctuary')) return ls;
  const hand = (ls.zones || []).find(z => (z.details || []).some(d => /hand collection/i.test(d)));
  return hand ? { ...ls, state: 'caution', text: `${hand.name}: no line fishing, but hand collection of abalone, rock lobster, octopus and shells is allowed. It doesn't say whether live pipis count — check with DBCA before collecting.` } : ls;
}

// Per beach, two hourly series built once per forecast: "live" (with the engine's live corrections — a DoT buoy
// measuring bigger seas raises the next few hours) and "forecast" (the model only). The live one is used only when the
// time bar is at Now; any scrubbed hour uses the plain forecast.
function beachBase(b) {
  const key = `${state.coast?.fetchedAt || ''}|${state.data?.zones?.loaded ? 1 : 0}`;
  if (b._base?.key === key) return b._base;
  const loc = pipiLoc(b);
  const ls = pipiLegal(loc);
  const banned = ls.state === 'blocked' || ls.state === 'edge';
  const ev = loc.condFrom ? evalFor(loc, 'shore') : null;
  const live = (ev?.hourly || []).map(h => ({ t: h.t, sea_level: h.hour?.sea_level, wave_height: h.hour?.wave_height }));
  const forecast = (ev?.hourly || []).map(h => ({ t: h.t, sea_level: h.hour?.sea_level, wave_height: h.hour?.measuredWaves ? h.hour.forecastWave : h.hour?.wave_height }));
  return (b._base = { key, loc, ls, banned, live, forecast, hasData: live.length > 0 });
}

// Everything time-dependent for one beach at time T (ms, start of the selected hour)
function beachAt(b, T, isNow) {
  const base = beachBase(b);
  const series = isNow ? base.live : base.forecast;
  const sum = summarise(series, T + (isNow ? (Date.now() - T) : 1), { banned: base.banned });
  const h = series.find(x => x.t === T);
  const tide = tideAt(series, T + 1800e3);
  const gauge = isNow ? measuredTide(b.lat, b.lng) : null;
  const sun = sum.next && window.SunCalc ? window.SunCalc.getTimes(new Date(sum.next.start), b.lat, b.lng) : null;
  const dark = sun ? (sum.next.start < sun.dawn.getTime() - HOUR || sum.next.start > sun.dusk.getTime()) : false;
  const corrected = isNow && base.live.some(x => x.t >= T && x.t < T + 3 * HOUR && x.wave_height !== base.forecast.find(y => y.t === x.t)?.wave_height);
  return { ...base, sum, swell: h?.wave_height ?? null, tide, gauge: gauge?.usable ? gauge : null, dark, corrected };
}

const tierOf = (b, check) => check?.found ? 4 : b.tier;
const fmtWhen = (T, off) => off === 0 ? 'Now' : fmtT(T);

let renderSeq = 0;
export async function renderPipis(view) {
  // The app can re-draw this page while an earlier draw is still loading (e.g. when live data arrives). Only the newest
  // draw continues, and the borrowed time bar always goes back to the map before the page is replaced.
  const seq = ++renderSeq;
  undockTimeBar();
  view.innerHTML = '<p class="muted">Loading pipi beaches…</p>';
  await loadPipis();
  const trips = await listTrips().catch(() => []);
  if (seq !== renderSeq || !view.isConnected) return;
  undockTimeBar();
  const checks = Object.fromEntries(data.beaches.map(b => [b.id, fieldCheck(trips, b.id)]));
  const rep = Object.fromEntries(data.reports.map(r => [r.id, r]));
  const counts = [4, 3, 2, 1].map(t => data.beaches.filter(b => tierOf(b, checks[b.id]) === t).length);

  view.innerHTML = `
    <p class="small"><a href="#/fish">← Species</a></p>
    <h1>🐚 Pipis (surf clams)</h1>
    <p class="small muted">${data.beaches.length} sandy beaches from Bunbury to Esperance, with when the swash zone is workable (tide and swell) and how well each beach is verified. Built ${esc(data.built)}.</p>
    <div class="pp-sticky">
      <div id="pp-timebar" aria-label="Time — the same time bar as the map"></div>
      <nav class="pp-regions" id="pp-regions" aria-label="Coast region"></nav>
    </div>
    <p class="small muted pp-when" id="pp-when" aria-live="polite"></p>

    <details class="notice warn pipi-rules" id="pp-rules" ${store.get('pipiRulesSeen', false) ? '' : 'open'}>
      <summary><strong>Rules &amp; safety</strong> <span class="small">— 2 L a day · check toxin warnings · no sanctuaries · face the waves</span></summary>
      <ul>
        <li><b>Limit:</b> 2 litres per person per day for pipis, cockles, ark shells and venus clams combined. No minimum size. Keep them whole, in the shell, until you're more than 200 m inland from the high-water mark (DPIRD Recreational fishing guide 2026).</li>
        <li><b>Toxins:</b> don't collect or eat wild shellfish during an algal bloom (not all are visible), for several days after heavy rain, where a sewage or health warning is up, or near harbours, marinas, moorings and ports (WA Health). Check <a href="https://www.health.wa.gov.au/sitecore/content/Healthy-WA/Articles/U_Z/Wild-shellfish-collection" target="_blank" rel="noopener">HealthyWA</a> and signs at the beach first.</li>
        <li><b>Zones:</b> no collecting in marine park sanctuary zones — beaches inside one show ⛔ here. Check <a href="https://www.dpird.wa.gov.au/individuals/recreational-fishing/recreational-fishing-rules/" target="_blank" rel="noopener">DPIRD's rules</a> for any new closure.</li>
        <li><b>Surf:</b> never turn your back on the waves. Work the wet sand facing the sea, keep out of rips and leave when sets get bigger.</li>
      </ul>
    </details>
    <details class="notice info small">
      <summary><b>Pipi beds move</b> — and which pipi this is</summary>
      <b>Pipi beds move.</b> They shift up and down the beach with the tide and can disappear after winter storms and big swells, then come back. A beach that had them last year may not now — and the opposite. That's why your own checks (Tier 4) count most.
      <br><b>Which pipi?</b> The east-coast pipi (<i>Donax deltoides</i>) isn't confirmed in WA. WA's own surf-beach wedge clam is <i>Donax columbella</i>, first described from King George Sound (Albany). Cockles and mussels from inlets and harbours are different animals — this page is only about open sandy surf beaches.
    </details>

    <div class="card pipi-best" id="pp-best"></div>

    <div id="pp-map" class="pp-map" role="img" aria-label="Map of pipi beaches coloured by the window at the chosen time"></div>
    <p class="small muted pp-legend"><span class="pp-dot pp-prime"></span>Prime <span class="pp-dot pp-work"></span>Workable <span class="pp-dot pp-high"></span>High tide <span class="pp-dot pp-rough"></span>Too rough <span class="pp-dot pp-ban"></span>Not allowed / check zone · ring = verified (Tier 2+)</p>

    <div class="pp-find" id="pp-beaches">
      <input type="search" id="pp-q" placeholder="Find a beach…" aria-label="Find a beach by name" autocomplete="off">
      <label class="small"><input type="checkbox" id="pp-workable" ${nav.workable ? 'checked' : ''}> Workable at this time</label>
      <label class="small"><input type="checkbox" id="pp-verified" ${nav.verified ? 'checked' : ''}> Verified only (Tier 2+)</label>
    </div>
    <div class="filters">
      <label class="small">Sort by <select id="pp-sort">
        <option value="timing" ${sortBy === 'timing' ? 'selected' : ''}>Timing window at the chosen time</option>
        <option value="tier" ${sortBy === 'tier' ? 'selected' : ''}>Verification status</option>
        <option value="habitat" ${sortBy === 'habitat' ? 'selected' : ''}>Habitat score</option>
      </select></label>
      <span class="small muted">Tier 4: ${counts[0]} · Tier 3: ${counts[1]} · Tier 2: ${counts[2]} · Tier 1: ${counts[3]}</span>
    </div>
    <div id="pp-list"></div>
    <div id="pp-more-slot"></div>
    <button class="pp-top" id="pp-top" hidden aria-label="Back to the top">↑ Top</button>

    <details class="card"><summary><b>How beaches are verified</b></summary>
      <ul class="small">
        <li><b>Tier 1 — Habitat match only (unverified):</b> an open or semi-exposed sandy beach by wave exposure, with no report of pipis found yet. Most beaches are here — that doesn't mean people don't get pipis there, only that no public report was found.</li>
        <li><b>Tier 2 — Single public report (needs confirmation):</b> one forum post, video or comment about collecting pipis there. Reports from sheltered water (inlets, harbours, rivers) don't count — those are usually cockles.</li>
        <li><b>Tier 3 — Multi-source verified:</b> two or more independent reports, at least one clearly about the surf beach.</li>
        <li><b>Tier 4 — Field logged (you):</b> your own diary check found pipis. Log "0" if you found none — the newest check wins, because beds move.</li>
      </ul>
      <p class="small"><b>Museum notes:</b> some beaches have a museum or iNaturalist record of a <i>Donax</i> wedge clam within 2 km (mostly 1940s–1980s shells). They're shown on the card as a note but <b>don't raise the tier</b> — a museum shell may have washed up dead, so it shows the clam lives on this stretch, not that there's a bed today.</p>
      <p class="small muted">"Evidence checked" is the date the sources for a beach were last looked at — not a date anyone confirmed pipis there. "Species confirmed" is yes only when a report clearly describes live surf pipis at that beach (none do yet), or your own diary check found them.</p>
      <p class="small muted">Habitat score uses the beach's wave exposure (2025 wave history at the nearest sea cell), sheltered-water names and rocky ground nearby. Sand grain size and beach slope aren't scored — there's no data for them.</p>
    </details>

    <details class="card"><summary><b>Reports checked (${data.reports.length}) and where we searched</b></summary>
      ${data.reports.map(r => `<div class="small pp-rep"><b>${esc(r.area)}</b> — ${esc(r.says)} <span class="muted">(${esc(r.source)}, ${esc(r.posted)}; ${esc(r.read_how)})</span><br>${r.surf === false ? '✗ Set aside: ' : r.surf === true ? '✓ Surf beach: ' : '? Unclear: '}${esc(r.why)} <a href="${esc(r.url)}" target="_blank" rel="noopener">source</a></div>`).join('')}
      ${data.searched.map(s => `<p class="small muted"><b>${esc(s.where)}</b> (${esc(s.date)}): ${esc(s.found)}</p>`).join('')}
      <p class="small"><b>Museum and iNaturalist records (GBIF), Bunbury → Esperance:</b> ${data.gbif_total} <i>Donax</i> records. Most are Australian Museum specimens whose position is rounded to 1–10 km, so only the ones placed within 1 km count for a beach.</p>
      <ul class="small muted pp-gbif">${(data.gbif_regional || []).map(g => `<li><a href="https://www.gbif.org/occurrence/${esc(g.id)}" target="_blank" rel="noopener">${esc(g.name)}</a> — ${g.where ? esc(g.where) + ', ' : ''}${g.lat}, ${g.lng}${g.within_m ? ` (±${g.within_m >= 1000 ? g.within_m / 1000 + ' km' : g.within_m + ' m'})` : ' (position accuracy not given)'}${g.year ? `, ${g.year}` : ''}${g.by ? `, ${esc(g.by)}` : ''}</li>`).join('')}</ul>
    </details>

    <details class="card"><summary><b>Help verify: search terms</b></summary>
      <p class="small">Paste anything you find (post text, link, date) into the chat — it gets read, checked for surf beach vs inlet, and logged.</p>
      <ul class="small">
        <li>Facebook groups (Fishing WA, Albany Fishing, Esperance Fishing, South West fishing): <code>pipis</code>, <code>pippies</code>, <code>surf clams</code>, <code>pipi bait</code></li>
        <li><code>pipis Esperance</code>, <code>pipis Albany beach</code>, <code>pipis Bremer Bay</code>, <code>pipis Hopetoun</code>, <code>pipis Denmark Ocean Beach</code>, <code>pipis Augusta</code>, <code>pipis Bunbury Back Beach</code>, <code>pipis Lucky Bay</code></li>
        <li>YouTube / TikTok: <code>pipi WA</code>, <code>digging pipis Western Australia</code>, <code>pipi twist WA</code>, <code>Donax WA beach</code></li>
        <li>Chinese / Vietnamese community groups: <code>西澳 蚬</code>, <code>珀斯 挖蚬</code>, <code>ngao WA</code></li>
      </ul>
    </details>`;

  // the map's own time bar, docked at the top of this page (same slider, same ▶ play, same selected time)
  dockTimeBar(view.querySelector('#pp-timebar'));
  drawMap(view);
  const update = () => updateAt(view, rep, checks);
  view.querySelector('#pp-sort').addEventListener('change', e => { sortBy = e.target.value; update(); });
  view.querySelector('#pp-rules').addEventListener('toggle', e => { if (!e.target.open) store.set('pipiRulesSeen', true); });   // open until you close it once
  view.querySelector('#pp-regions').addEventListener('click', e => {
    const c = e.target.closest('[data-region]'); if (!c) return;
    nav.region = c.dataset.region; store.set('pipiRegion', nav.region); showAll = false; update(); fitRegion();
    view.querySelector('#pp-best').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  let qTimer = 0;
  view.querySelector('#pp-q').addEventListener('input', e => { clearTimeout(qTimer); qTimer = setTimeout(() => { nav.q = e.target.value.trim().toLowerCase(); showAll = !!nav.q; update(); }, 120); });
  view.querySelector('#pp-workable').addEventListener('change', e => { nav.workable = e.target.checked; store.set('pipiWorkable', nav.workable); update(); });
  view.querySelector('#pp-verified').addEventListener('change', e => { nav.verified = e.target.checked; store.set('pipiVerified', nav.verified); update(); });
  const top = view.querySelector('#pp-top');
  const onScroll = () => { if (!top.isConnected) return view.removeEventListener('scroll', onScroll); top.hidden = view.scrollTop < 700; };
  view.addEventListener('scroll', onScroll, { passive: true });
  top.addEventListener('click', () => view.scrollTo({ top: 0, behavior: 'smooth' }));
  view.querySelector('#pp-more-slot').addEventListener('click', e => { if (e.target.closest('#pp-more')) { showAll = true; update(); } });
  view.querySelector('#pp-list').addEventListener('click', e => {
    const b = e.target.closest('[data-log]'); if (!b) return;
    setDraft({ loc: b.dataset.log, species: 'pipi', act: 'shore', t: Math.floor(Date.now() / HOUR) * HOUR });
    location.hash = '#/diary';
  });
  view.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#pp-"]'); if (!a) return;
    e.preventDefault(); flash(view, a.getAttribute('href').slice(4));
  });
  unlisten?.();
  unlisten = onTimeChange(() => { if (!view.isConnected || !view.querySelector('#pp-list')) { unlisten?.(); unlisten = null; return; } cancelAnimationFrame(rafId); rafId = requestAnimationFrame(update); });
  update();
}

function flash(view, id) {
  let el = view.querySelector(`#pp-${CSS.escape(id)}`);
  if (!el) {   // hidden by a filter or beyond the first 25: show it
    const b = data.beaches.find(x => x.id === id);
    if (b && nav.region !== 'all' && regionOf(b) !== nav.region) nav.region = regionOf(b);
    nav.q = ''; nav.workable = false; nav.verified = false; showAll = true;
    const q = view.querySelector('#pp-q'); if (q) q.value = '';
    for (const k of ['workable', 'verified']) { const c = view.querySelector(`#pp-${k}`); if (c) c.checked = false; }
    updateAt(view); el = view.querySelector(`#pp-${CSS.escape(id)}`); if (!el) return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('pp-flash'); setTimeout(() => el.classList.remove('pp-flash'), 1500);
}

let lastArgs = null;
function updateAt(view, rep, checks) {
  if (rep) lastArgs = { rep, checks }; else ({ rep, checks } = lastArgs);
  const off = timeOffset(), T = selectedTimeRaw(), isNow = off === 0;
  const all = data.beaches.map(b => { const check = checks[b.id]; return { b, check, tier: tierOf(b, check), st: beachAt(b, T, isNow) }; });
  const workableNow = r => ['prime', 'workable'].includes(stOf(r));
  // region chips with how many beaches are workable at this time
  view.querySelector('#pp-regions').innerHTML = REGIONS.map(R => {
    const inR = R.id === 'all' ? all : all.filter(r => regionOf(r.b) === R.id), ok = inR.filter(workableNow).length;
    return `<button data-region="${R.id}" aria-pressed="${nav.region === R.id}" title="${inR.length} beaches, ${ok} workable at this time">${esc(R.label)} <span class="pp-n">${inR.length}</span>${ok ? `<span class="pp-ok">${ok}</span>` : ''}</button>`;
  }).join('');
  const pressed = view.querySelector('#pp-regions [aria-pressed="true"]'), bar = view.querySelector('#pp-regions');
  if (pressed && bar) bar.scrollLeft = pressed.offsetLeft - (bar.clientWidth - pressed.offsetWidth) / 2;   // keep the chosen region in view
  const rows = all.filter(r => (nav.region === 'all' || regionOf(r.b) === nav.region)
    && (!nav.q || r.b.name.toLowerCase().includes(nav.q) || (r.b.area || '').toLowerCase().includes(nav.q))
    && (!nav.workable || workableNow(r)) && (!nav.verified || r.tier >= 2));
  const usable = rows.filter(r => !r.st.banned && r.st.hasData);
  const primeAt = usable.filter(r => r.st.sum.status === 'prime');
  const best = usable.filter(r => r.st.sum.next).sort((x, y) => (x.st.sum.next.status === 'prime' ? 0 : 1) - (y.st.sum.next.status === 'prime' ? 0 : 1) || x.st.sum.next.start - y.st.sum.next.start || y.tier - x.tier || y.b.habitat.score - x.b.habitat.score);
  const sorters = {
    timing: (x, y) => STATUS[stOf(x)].rank - STATUS[stOf(y)].rank || (x.st.sum.next?.start ?? 9e15) - (y.st.sum.next?.start ?? 9e15) || y.tier - x.tier || y.b.habitat.score - x.b.habitat.score,
    tier: (x, y) => y.tier - x.tier || y.b.habitat.score - x.b.habitat.score,
    habitat: (x, y) => y.b.habitat.score - x.b.habitat.score || y.tier - x.tier
  };
  const list = rows.slice().sort(sorters[sortBy]);
  const shown = showAll ? list : list.slice(0, 25);
  const corrected = isNow && rows.some(r => r.st.corrected);

  view.querySelector('#pp-when').innerHTML = isNow
    ? `Showing <b>now</b>${corrected ? ' — live wave-buoy readings are raising the next few hours where seas are bigger than forecast' : ''}. Drag the time bar (or tap a day) to see any hour in the next 7 days.`
    : `Showing <b>${esc(fmtT(T))}</b> (${off} h ahead) — forecast only; live buoy and station readings apply only at Now.`;
  view.querySelector('#pp-best').innerHTML = `
      <h2>Best window — ${isNow ? 'now' : esc(fmtT(T))} and the 48 h after</h2>
      ${primeAt.length ? `<p><span class="pp-badge pp-prime">Prime ${isNow ? 'now' : 'at this time'}</span> at ${primeAt.slice(0, 4).map(r => `<a href="#pp-${esc(r.b.id)}">${esc(r.b.name)}</a>`).join(', ')}${primeAt.length > 4 ? ` and ${primeAt.length - 4} more` : ''}.</p>` : `<p class="small">No beach is in a prime low-tide window ${isNow ? 'right now' : 'at this time'}.</p>`}
      ${best.length ? `<ol class="pipi-next">${best.slice(0, 5).map(r => { const w = r.st.sum.next; return `<li><a href="#pp-${esc(r.b.id)}"><b>${esc(r.b.name)}</b></a> <span class="muted small">${esc(r.b.area || '')}</span><br><span class="pp-badge ${STATUS[w.status].cls}">${STATUS[w.status].short}</span> ${fmtT(w.start)}–${fmtHM(w.end)}${w.low ? ` · low ${fmtHM(w.low.t)}${w.low.bigger ? ' (bigger low)' : ''}` : ''} · swell up to ${w.peakSwell.toFixed(1)} m${r.st.dark ? ' · 🌙 dark' : ''} · ${TIERS[r.tier].short}</li>`; }).join('')}</ol>` : '<p class="small muted">No workable window in the 48 h from this time (swell too big or the forecast runs out).</p>'}
      <p class="small muted">Window = 2 h before to 1 h after each low tide. Prime = swell ${SWELL_OK} m or less; workable up to ${SWELL_MAX} m; above that it's too rough even at low tide. Swell is the model's offshore value — tucked-in beaches are calmer. Tides on this coast are small (often under 1 m), so the window matters less on small-tide days.</p>`;
  const filt = [nav.region !== 'all' && REGIONS.find(R => R.id === nav.region).label, nav.q && `“${nav.q}”`, nav.workable && 'workable at this time', nav.verified && 'verified only'].filter(Boolean);
  view.querySelector('#pp-list').innerHTML = (filt.length ? `<p class="small muted">${rows.length} of ${all.length} beaches · ${esc(filt.join(' · '))} · <a href="#" id="pp-clear">show all</a></p>` : '')
    + (shown.length ? shown.map(r => cardHTML(r, rep, T, isNow)).join('') : '<p class="muted">No beach matches. Try another region, or untick “Workable at this time” — then drag the time bar to a low tide.</p>');
  view.querySelector('#pp-clear')?.addEventListener('click', e => {
    e.preventDefault(); Object.assign(nav, { region: 'all', q: '', workable: false, verified: false });
    store.set('pipiRegion', 'all'); store.set('pipiWorkable', false); store.set('pipiVerified', false);
    view.querySelector('#pp-q').value = ''; view.querySelector('#pp-workable').checked = false; view.querySelector('#pp-verified').checked = false;
    updateAt(view); fitRegion();
  });
  view.querySelector('#pp-more-slot').innerHTML = list.length > shown.length ? `<button class="btn ghost" id="pp-more">Show all ${list.length} beaches</button>` : '';
  recolourMap(all, new Set(rows.map(r => r.b.id)));
}

const stOf = r => r.st.ls.state === 'edge' ? 'edge' : r.st.banned ? 'banned' : r.st.sum.status;

function tideText(t, gauge) {
  if (!t) return 'no tide forecast';
  const word = t.trend === 'falling' ? '↘ falling' : t.trend === 'rising' ? '↗ rising' : 'turning';
  const pct = t.pos == null ? '' : ` · ${Math.round(t.pos * 100)}% of the way from low to high`;
  const nxt = t.trend === 'falling' && t.nextLow ? ` · low ${fmtHM(t.nextLow.t)}` : t.nextHigh ? ` · high ${fmtHM(t.nextHigh.t)}` : '';
  const g = gauge && Math.abs(gauge.offset) >= 0.05 ? ` · ${esc(gauge.station)} gauge: ${gauge.offset > 0 ? '+' : ''}${Math.round(gauge.offset * 100)} cm vs forecast` : '';
  return `${word}${pct}${nxt}${g}`;
}

function cardHTML({ b, check, tier, st }, rep, T, isNow) {
  const s = stOf({ st }), w = st.sum.next, sw = swellFit(st.swell);
  const reps = b.reports.map(id => rep[id]).filter(Boolean);
  return `<div class="card pp-card" id="pp-${esc(b.id)}">
    <div class="pp-head"><div><b>${esc(b.name)}</b> <span class="muted small">${esc(b.area || '')}</span></div><span class="pp-badge ${STATUS[s].cls}" title="${esc(STATUS[s].label)} ${isNow ? 'now' : 'at ' + esc(fmtT(T))}">${STATUS[s].short}</span></div>
    <div class="small"><span class="pp-tier ${TIERS[tier].cls}">${TIERS[tier].label}</span> · Habitat ${b.habitat.score}/100</div>
    <div class="small muted pp-verif">Species confirmed: ${check?.found ? '<b class="pp-tier t4">yes — your check</b>' : b.species_confirmed ? 'yes' : 'no'} · Evidence checked ${esc(b.last_verified_date || data.built)}${b.records.length ? ' · 🏛 museum note' : ''}</div>
    ${st.banned ? `<div class="small">⛔ ${esc(st.ls.text || 'Collecting not allowed here')}</div>` : `
    <div class="small pp-at">${isNow ? 'Now' : esc(fmtT(T))}: tide ${tideText(st.tide, st.gauge)}<br>Swell ${st.swell == null ? '—' : st.swell.toFixed(1) + ' m'}${st.swell != null && isNow && st.corrected ? ' (buoy-adjusted)' : ''} — <span class="pp-sw-${sw.key}">${sw.text}</span></div>
    ${w ? `<div class="small">${w.start <= T ? 'In window until' : 'Next:'} <b>${STATUS[w.status].short}</b> ${w.start <= T ? fmtHM(w.end) : `${fmtT(w.start)}–${fmtHM(w.end)}`}${w.low ? ` · low ${fmtHM(w.low.t)}${w.low.bigger ? ' (bigger low)' : ''}` : ''} · swell to ${w.peakSwell.toFixed(1)} m${st.dark ? ' · 🌙 in the dark' : ''}</div>`
      : `<div class="small muted">${st.hasData ? 'No workable window in the 48 h from this time.' : 'No forecast for this beach yet.'}</div>`}`}
    ${st.ls.state === 'caution' ? `<div class="small">⚠ ${esc(st.ls.text || 'Check the zone rules here')}</div>` : ''}
    <details class="small"><summary>Why this score · evidence</summary>
      <ul>${b.habitat.notes.map(n => `<li>${esc(n)}</li>`).join('')}${b.habitat.waves ? `<li>Waves in 2025 (nearest sea cell, daily top wave): typical ${b.habitat.waves.daily_max_median_m} m, 1 day in 10 above ${b.habitat.waves.daily_max_p90_m} m</li>` : ''}</ul>
      ${reps.length ? `<p><b>Reports:</b> ${reps.map(r => `${esc(r.says)} (<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.source)}</a>, ${esc(r.posted)}) — ${esc(r.why)}`).join('<br>')}</p>` : ''}
      ${b.notes ? `<p>${esc(b.notes)}.</p>` : ''}
      ${b.records.length ? `<p><b>Museum note (doesn't change the tier) — records within 2 km:</b> ${b.records.map(g => `<a href="https://www.gbif.org/occurrence/${esc(g.id)}" target="_blank" rel="noopener">${esc(g.name)}</a> (${esc(g.basis === 'PRESERVED_SPECIMEN' ? 'museum specimen — may be a washed-up shell' : g.basis === 'HUMAN_OBSERVATION' ? 'observation' : String(g.basis || '').toLowerCase())}${g.year ? `, ${g.year}` : ''}${g.by ? `, ${esc(g.by)}` : ''}, ${g.km} km)`).join('; ')}</p>` : ''}

      ${check ? `<p><b>Your check:</b> ${check.found === true ? `found pipis (${check.count})` : check.found === false ? 'none found' : 'logged'} on ${dayOf(check.t)}</p>` : ''}
    </details>
    <div class="row" style="gap:8px;margin-top:6px">
      <button class="btn ghost small" data-log="${esc(b.id)}">📓 Log a pipi check</button>
      <a class="btn ghost small" href="https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}" target="_blank" rel="noopener">Directions</a>
    </div>
  </div>`;
}

const COL = { prime: '#30d158', workable: '#ffd60a', high: '#8e8e93', rough: '#ff9f0a', banned: '#ff3b30', edge: '#ff3b30', unknown: '#636366' };
function drawMap(view) {
  const el = view.querySelector('#pp-map'), L = window.L;
  if (!el || !L) return;
  mini?.remove(); markers = new Map();
  mini = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, preferCanvas: true });
  L.tileLayer('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', { maxNativeZoom: 14, maxZoom: 17, attribution: 'Sentinel-2 cloudless by EOX' }).addTo(mini);
  for (const b of data.beaches) {
    const v = b.tier >= 2;
    const m = L.circleMarker([b.lat, b.lng], { radius: v ? 8 : 6, color: v ? '#fff' : 'rgba(0,0,0,.6)', weight: v ? 2.5 : 1, fillColor: COL.unknown, fillOpacity: 0.95 })
      .on('click', () => flash(view, b.id)).addTo(mini);
    markers.set(b.id, m);
  }
  fitRegion(); setTimeout(fitRegion, 150);
}
function fitRegion() {
  if (!mini) return;
  const bs = data.beaches.filter(b => nav.region === 'all' || regionOf(b) === nav.region);
  mini.invalidateSize();
  if (bs.length) mini.fitBounds(window.L.latLngBounds(bs.map(b => [b.lat, b.lng])).pad(0.08), { maxZoom: 12 });
}
function recolourMap(rows, keep) {
  for (const r of rows) {
    const m = markers.get(r.b.id); if (!m) continue;
    const s = stOf(r), on = !keep || keep.has(r.b.id);
    m.setStyle({ fillColor: COL[s], radius: r.tier >= 2 ? 8 : 6, color: r.tier >= 2 ? '#fff' : 'rgba(0,0,0,.6)', weight: r.tier >= 2 ? 2.5 : 1, opacity: on ? 1 : 0.25, fillOpacity: on ? 0.95 : 0.2 });
    m.unbindTooltip().bindTooltip(`${esc(r.b.name)} — ${STATUS[s].short} · ${TIERS[r.tier].short}`);
  }
}
