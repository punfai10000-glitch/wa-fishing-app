import { state, rerender, actions } from '../app.js';
import { esc } from '../ui.js';
import { getUnits, setUnits, fmtAge } from '../units.js';
import * as store from '../storage.js';

export function renderMore(view) {
  const u = getUnits();
  const favs = store.favourites();
  const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  view.innerHTML = `
  <div>
    <h1>Me</h1>
    <div class="card" id="acct-card"></div>
    <a class="card" href="#/key" style="display:block;text-decoration:none"><h2>📖 How to use the app &amp; map key</h2><p class="small muted">What the numbers, colours and pins on the map mean, and how to get around.</p></a>
    <a class="card" href="#/diary" style="display:block;text-decoration:none"><h2>📓 Fishing diary</h2><p class="small muted">Log trips and catches (with photos) and how it really was — saved only on this phone.</p></a>
    <div id="journeys-card"></div>
    <a class="card" href="#/measure" style="display:block;text-decoration:none"><h2>📏 Measure a catch</h2><p class="small muted">Take a photo with a bank card next to the fish — the app works out its length and checks the legal size.</p></a>

    <div class="card">
      <h2>★ Saved spots &amp; places</h2>
      <div id="me-saved"><p class="small muted">Loading…</p></div>
      <p class="small muted">Tap <b>Save</b> on a spot card, or tap the coast anywhere and press <b>Save</b>. The ★ Saved button on the map opens this list too.</p>
    </div>

    ${(state.infoNotes || []).length ? `<div class="card notice info" id="early-notes">
      <h2>ℹ Early version</h2>
      ${state.infoNotes.map(([, msg]) => `<p class="small">${esc(msg)}</p>`).join('')}
      <button class="btn" data-dismiss-notes="${state.infoNotes.map(i => i[2]).join(',')}">Got it, hide</button>
    </div>` : ''}

    <div class="card">
      <h2>App settings</h2>
      <label class="tog"><input type="checkbox" id="lite" ${store.get('lite') ? 'checked' : ''}><span><span class="tog-l">Battery & data saver</span><small>No wind/swell animation and fewer pins — for older phones or slow connections.</small></span></label>
      <label class="tog"><input type="checkbox" id="sounds" ${store.get('sounds', true) !== false ? 'checked' : ''}><span><span class="tog-l">Sounds</span><small>A tick on the tabs, a speargun shot for Spear and the reel for Fishing</small></span></label>
      <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
        <label style="flex:1 1 100%">How you usually get to spots (for Directions)<br><select id="vehicle">${[['2wd', '2WD car'], ['4wd', '4WD'], ['foot', 'On foot']].map(([k, l]) => `<option value="${k}" ${store.get('vehicle', '2wd') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label style="flex:1 1 100%">Google Street View key (optional, this device only)<br><input type="text" id="sv-key" placeholder="Paste a browser API key" autocomplete="off" spellcheck="false" value="${esc(store.get('svKey', ''))}"></label>
        <button class="btn ghost" id="reset-view">Reset map view</button>
        <button class="btn ghost" id="reset-all">Reset all settings</button>
      </div>
      <p class="small muted">Saved on this phone: map position, layers, species, units and saved spots — and in your account too if you're signed in (see Account above). Your location is never stored.</p>
    </div>

    <div class="card off-card" id="off-card"></div>

    <div class="card">
      <h2>Units</h2>
      <div class="filters">
        <label>Wind<br><select data-unit="wind">${opt('kmh', u.wind, 'km/h')}${opt('kn', u.wind, 'knots')}${opt('ms', u.wind, 'm/s')}</select></label>
        <label>Height<br><select data-unit="height">${opt('m', u.height, 'metres')}${opt('ft', u.height, 'feet')}</select></label>
        <label>Temperature<br><select data-unit="temp">${opt('c', u.temp, '°C')}${opt('f', u.temp, '°F')}</select></label>
      </div>
    </div>

    <div class="card">
      <h2>Data</h2>
      <p class="small">Forecast last updated: ${state.cond.fetchedAt ? fmtAge(state.cond.fetchedAt) : 'never'}.</p>
      <button class="btn" id="refresh">Refresh now</button>
      <p class="small">Favourites saved on this device: ${favs.size}. <button class="btn ghost" id="clear-fav" ${favs.size ? '' : 'disabled'}>Clear favourites</button></p>
    </div>

    <div class="card">
      <h2>Safety limits</h2>
      <p class="small">A spot shows <strong>Not safe</strong> when the forecast passes any of these. They follow published BOM, Transport WA and Recfishwest guidance, choosing the cautious end — but nobody has checked them on site. <strong>Waves can be twice the forecast height.</strong> Always look at the water yourself.</p>
      <table class="small"><thead><tr><th>Applies to</th><th>Not safe when</th></tr></thead><tbody>
      ${state.data.thresholds.map(t => {
        const who = t.applies_to.activity === 'spear' ? 'Spearfishing' : Array.isArray(t.applies_to.types) ? 'Rocks & headlands' : 'All shore spots';
        const unit = /kmh/.test(t.metric) ? ' km/h' : ' m';
        const what = t.metric === 'wave_missing' ? 'no wave forecast is available'
          : `${{ wind_gust_kmh: 'gusts', wind_speed_kmh: 'wind', onshore_wave_m: 'waves reaching the spot', wave_m_any_dir: 'waves from any direction', current_kmh: 'ocean current' }[t.metric] ?? t.metric} over ${t.max}${unit}${t.min_period_s ? ` with swell period ${t.min_period_s} s or longer` : ''}`;
  import('../saved.js').then(m => {
    const box = view.querySelector('#me-saved'); if (!box) return;
    const items = m.savedItems();
    box.innerHTML = items.length ? `<ul class="plain">${items.map((it, i) => `<li><button class="linklike" data-saved-i="${i}">${it.kind === 'spot' ? '★' : '📍'} ${esc(it.name)}</button></li>`).join('')}</ul>` : '<p class="small muted">Nothing saved yet.</p>';
    box.onclick = e => { const b = e.target.closest('[data-saved-i]'); if (b) m.openItem(items[+b.dataset.savedI]); };
  });
        return `<tr><td>${who}</td><td>${esc(what)}<br><span class="muted">${esc(t.rationale)}</span></td></tr>`;
      }).join('')}
      </tbody></table>
      <p class="small muted">Thunderstorms and night-time spearfishing are also blocked. Sources: ${(state.data.thresholdSources || []).map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join(' · ')}</p>
    </div>

    <div class="card">
      <h2>Data sources & licences</h2>
      <div class="tbl-scroll"><table><thead><tr><th>Source</th><th>Type</th><th>Licence</th><th>Status</th></tr></thead><tbody>
      ${state.data.sources.map(s => `<tr><td>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name)}<br><span class="muted small">${esc(s.attribution)}</span></td><td>${esc(s.type)}</td><td>${esc(s.licence)}</td><td>${esc(s.status)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="muted small">Every value in the app is labelled <span class="tag measured">measured</span> <span class="tag forecast">forecast</span> <span class="tag modelled">modelled</span> <span class="tag calculated">calculated</span> or <span class="tag unknown">unknown</span>. Missing data is never filled in.</p>
    </div>

    <div class="card">
      <h2>About</h2>
      <p class="small">A free, non-commercial tool for land-based fishing and shore-entry spearfishing from Geraldton to Esperance. Scores rate environmental suitability only — not the chance of catching fish, and not a safety guarantee. No ads, no accounts, no tracking.</p>
      <button class="btn ghost" id="show-ack">Show safety notice again</button>
    </div>
  </div>`;

  view.querySelectorAll('[data-unit]').forEach(s => s.addEventListener('change', () => { setUnits({ [s.dataset.unit]: s.value }); rerender(); }));
  view.querySelector('#refresh').addEventListener('click', () => actions.refresh());
  mountAccount(view.querySelector('#acct-card'));
  view.querySelector('#clear-fav').addEventListener('click', () => { store.set('favourites', []); rerender(); });
  view.querySelector('#lite').addEventListener('change', e => { store.set('lite', e.target.checked); rerender(); });
  view.querySelector('#vehicle').addEventListener('change', e => store.set('vehicle', e.target.value));
  view.querySelector('#sv-key').addEventListener('change', e => store.set('svKey', e.target.value.trim()));
  view.querySelector('#sounds')?.addEventListener('change', e => { store.set('sounds', e.target.checked); if (e.target.checked) import('../sfx.js').then(m => m.tap()); });
  view.querySelector('#reset-view').addEventListener('click', () => { store.remove('mapView'); location.hash = '#/map'; location.reload(); });
  view.querySelector('#reset-all').addEventListener('click', () => {
    if (!confirm('Reset all settings on this phone (map, layers, species, units, saved spots)?')) return;
    ['mapView', 'layers', 'layersV3', 'layersV4', 'targetSpecies', 'recentSpecies', 'favSpecies', 'favourites', 'units', 'lite', 'dismissed', 'activity', 'layersHintSeen'].forEach(k => store.remove(k));
    location.hash = '#/map'; location.reload();
  });
  view.querySelector('[data-dismiss-notes]')?.addEventListener('click', e => {
    store.set('dismissed', [...new Set([...store.get('dismissed', []), ...e.target.dataset.dismissNotes.split(',')])]);
    rerender();
  });
  view.querySelector('#show-ack').addEventListener('click', () => document.getElementById('ack').showModal?.());
  offlineCard(view.querySelector('#off-card'));
  // Journeys (plan a day of areas on the map): loaded only when Me opens
  import('../journey.js').then(m => { const box = view.querySelector('#journeys-card'); if (!box) return; const paint = () => { box.innerHTML = m.journeysCardHTML(); m.wireJourneysCard(box, paint); }; paint(); });
}

// ---- Offline for road trips ---------------------------------------------------------------------------------
let busy = null;   // { done, total, label } while downloading (survives the page being redrawn)
async function offlineCard(el) {
  if (!el) return;
  const off = await import('../offline.js');
  const { getMap } = await import('../map.js');
  const m = getMap();
  let b = null;
  try {
    // the map is hidden on this page, so work the area out from its centre and zoom and the screen size
    const c = m?.getCenter(), z = m?.getZoom();
    if (c && z != null) {
      const half = [innerWidth / 2, Math.max(300, innerHeight - 150) / 2];
      const p0 = m.project(c, z), nw = m.unproject([p0.x - half[0], p0.y - half[1]], z), se = m.unproject([p0.x + half[0], p0.y + half[1]], z);
      b = { north: nw.lat, south: se.lat, west: nw.lng, east: se.lng };
    }
  } catch { /* map not ready */ }
  const mt = b ? off.mapTiles(b) : [], nTiles = mt.length;
  const pk = off.packInfo(), on = off.isOffline();
  const when = t => new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const mb = x => x == null ? '' : `${Math.round(x / 1e6)} MB`;
  const draw = () => {
    el.innerHTML = `
      <h2>Offline for road trips</h2>
      <p class="small muted">Download before you lose signal. Forecasts cover the next 7 days from the moment you download — the further ahead, the rougher.</p>
      <label class="tog off-mode"><input type="checkbox" id="off-mode" ${on ? 'checked' : ''} ${pk ? '' : 'disabled'}><span><span class="tog-l">${on ? '📴 Offline mode is ON' : 'Offline mode'}</span>
        <small>${pk ? 'Use only what\'s downloaded — fast, and no waiting for signal. The map shows the saved satellite picture.' : 'Download first, then you can switch this on.'}</small></span></label>
      <div class="off-status">${pk ? `✅ Downloaded <b>${when(pk.at)}</b>${pk.size ? ` · ${mb(pk.size)} on this phone` : ''}${pk.failed ? ` · <span class="warn-ink">${pk.failed} items didn't download</span>` : ''}
        <br><span class="small muted">${['app, spots, rules & forecasts', pk.photos && 'fish photos', pk.depth && 'depth & seabed maps', pk.map && 'satellite map of your area'].filter(Boolean).join(' · ')}</span>` : '<span class="muted">Nothing downloaded yet.</span>'}</div>
      <fieldset class="off-opts" ${busy ? 'disabled' : ''}>
        <label class="check"><input type="checkbox" checked disabled> App, all spots, rules, zones &amp; 7-day forecasts <span class="muted">(~15 MB)</span></label>
        <label class="check"><input type="checkbox" id="off-photos" ${pk?.photos !== false ? 'checked' : ''}> Fish photos for the library <span class="muted">(~15 MB)</span></label>
        <label class="check"><input type="checkbox" id="off-depth" ${pk?.depth ? 'checked' : ''}> Depth &amp; seabed maps <span class="muted">(~115 MB)</span></label>
        <label class="check"><input type="checkbox" id="off-map" ${b && (pk?.map || !pk) ? 'checked' : ''} ${b ? '' : 'disabled'}> Satellite map of the area last on your Map screen <span class="muted">${b ? `(${nTiles} squares up to zoom ${mt.maxZ}, ~${Math.max(1, Math.round(nTiles * 0.025))} MB)` : '(open the Map tab first)'}</span></label>
        <p class="small muted">Tip: zoom the Map out to show your whole trip before downloading the satellite map. Satellite HD can't be saved (Esri doesn't allow it), so offline you get the 10 m Sentinel-2 picture.</p>
      </fieldset>
      ${busy ? `<div class="off-prog"><div class="off-bar"><span style="width:${Math.round(busy.done / busy.total * 100)}%"></span></div>
        <span class="small">${esc(busy.label || '')} · ${busy.done} / ${busy.total}</span></div>` : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn primary" id="off-dl" ${busy ? 'disabled' : ''}>${busy ? 'Downloading…' : pk ? '⟳ Update download' : '⬇ Download for offline'}</button>
        ${pk && !busy ? '<button class="btn ghost" id="off-clear">Delete download</button>' : ''}
      </div>`;
    el.querySelector('#off-mode')?.addEventListener('change', e => { off.setOffline(e.target.checked); rerender(); });
    el.querySelector('#off-clear')?.addEventListener('click', async () => { if (!confirm('Delete the offline download from this phone?')) return; await off.clearPack(); rerender(); });
    el.querySelector('#off-dl')?.addEventListener('click', async () => {
      if (!navigator.onLine) { alert('No internet right now — download when you have signal.'); return; }
      const opts = { photos: el.querySelector('#off-photos').checked, depth: el.querySelector('#off-depth').checked, map: el.querySelector('#off-map').checked ? b : null };
      const wasOff = off.isOffline(); if (wasOff) off.setOffline(false);   // download needs the network
      busy = { done: 0, total: 1, label: 'Starting' }; draw();
      let last = 0;
      try {
        await off.download({ ...opts, refresh: () => actions.refresh(), onProgress: (d, t, l) => { busy = { done: d, total: t, label: l }; if (Date.now() - last > 250) { last = Date.now(); if (document.body.contains(el)) draw(); } } });
      } finally { busy = null; if (wasOff) off.setOffline(true); }
      if (document.body.contains(el)) rerender();
    });
  };
  draw();
}

// Account card: username + password login for cloud backup (js/sync.js). Hidden until the app owner switches it on in js/config.js.
async function mountAccount(el) {
  if (!el) return;
  const sync = await import('../sync.js');
  const ago = t => { if (!t) return 'not yet'; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(); };
  const draw = st => {
    if (!el.isConnected) return off();
    if (!st.enabled) { el.innerHTML = `<h2>👤 Account</h2><p class="small muted">Cloud backup isn't switched on yet. Until then everything is saved on this phone only — use ⬇ Export in the Fishing diary to keep a copy.</p>`; return; }
    const keepU = el.querySelector('#acct-user')?.value || '';   // an error redraw keeps what you typed
    el.innerHTML = st.user
      ? `<h2>👤 Account</h2><p class="small">Logged in as <b>${esc(st.user.name)}</b>. Your diary, saved spots, map tabs, journeys and settings are backed up and come back if you reinstall or use another phone.</p>
         <p class="small muted">${st.busy ? 'Backing up…' : `Last backed up: ${ago(st.lastSync)}`}${st.error ? ` · <span class="danger-text">Problem: ${esc(st.error)}</span>` : ''}</p>
         <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="acct-sync" ${st.busy ? 'disabled' : ''}>Back up now</button><button class="btn ghost" id="acct-out">Log out</button></div>`
      : `<h2>👤 Account</h2><p class="small">Log in so your diary, saved spots, map tabs, journeys and settings are backed up — nothing is lost if the app is reinstalled or iPhone clears its data, and it all comes back on a new phone.</p>
         <form id="acct-form" class="acct-form" autocomplete="on">
           <label>Username<br><input name="username" id="acct-user" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="20"></label>
           <label>Password<br><input name="password" id="acct-pw" type="password" autocomplete="current-password" required minlength="6"></label>
           <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn" type="submit" data-act="login">Log in</button><button class="btn ghost" type="submit" data-act="signup">Create account</button></div>
         </form>
         ${st.error ? `<p class="small danger-text">${esc(st.error)}</p>` : ''}
         <p class="small muted">No email needed. Write your password down or let iPhone save it — if it's lost, the app owner can reset it in Supabase.</p>`;
    const f = el.querySelector('#acct-form');
    if (f && keepU) f.username.value = keepU;
    f?.addEventListener('submit', async e => {
      e.preventDefault();
      const act = e.submitter?.dataset.act || 'login', u = f.username.value, pw = f.password.value;
      if (act === 'signup') f.password.setAttribute('autocomplete', 'new-password');
      f.querySelectorAll('button').forEach(b => { b.disabled = true; });
      await (act === 'signup' ? sync.signUp(u, pw) : sync.logIn(u, pw));
      f.isConnected && f.querySelectorAll('button').forEach(b => { b.disabled = false; });
    });
    el.querySelector('#acct-sync')?.addEventListener('click', () => sync.syncNow());
    el.querySelector('#acct-out')?.addEventListener('click', () => { if (confirm('Log out? Everything stays on this phone; it just stops backing up.')) sync.signOut(); });
  };
  const off = sync.onStatus(draw);
  draw(sync.status());
}
