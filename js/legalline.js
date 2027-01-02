// "Where can I take it?" line along the shore (Chloe, 19 Dec: "develop a line for sea urchin where it's allowed and
// where it's not"). When the species filter is a sea urchin, the real shoreline (data/coastline.json) is coloured:
// green = allowed (20 a day, no licence), red = not allowed (marine parks, sanctuaries, zones that ban urchins),
// amber = check the rules (Rottnest, near a sanctuary line). Each point is judged just offshore (the water beside it),
// with the same check the "Where to catch" list uses (zones.js legalFor, method 'hand').
import { state } from './app.js';
import { keyDock } from './map.js';
import { loadShore } from './shore.js';
import { legalFor, isReefPick, isTurban, isSquid } from './zones.js';

const COL = { ok: '#2e9e5b', care: '#e0a526', no: '#d64541',
  // squid: legal + seabed (data/squid-coast.json, pipeline/build_squid_coast.py)
  B: '#0f8a4a', G: '#7cc243', P: '#d9c27a', '.': '#9aa3ab' };
let squidHab = null;
async function loadSquid() {
  if (squidHab) return squidHab;
  try { squidHab = (await (await fetch('data/squid-coast.json')).json()).lines || []; } catch { squidHab = []; }
  return squidHab;
}
const cache = new Map();   // "lng,lat|species" -> 'ok' | 'care' | 'no'
let layer = null, legend = null, busy = 0;

function statusAt(lng, lat, id) {
  const k = `${lng.toFixed(5)},${lat.toFixed(5)}|${id}`;
  let v = cache.get(k);
  if (!v) {
    const r = legalFor(state.data.zones, { id: 'll:' + k, geometry: { coordinates: [lng, lat] } }, id, isSquid(id) ? 'shore' : 'hand');
    v = !r.ok ? 'no' : r.caution ? 'care' : 'ok';
    if (cache.size > 60000) cache.clear();
    cache.set(k, v);
  }
  return v;
}

// m metres out to sea from vertex i (land is on the LEFT of each OSM coastline line, so the sea is on the right)
function seaward(L, i, m = 40) {
  const a = L[Math.max(0, i - 1)], b = L[Math.min(L.length - 1, i + 1)];
  const kx = Math.cos(L[i][1] * Math.PI / 180);
  let dx = (b[0] - a[0]) * kx, dy = b[1] - a[1];
  const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
  const d = m / 111320;   // m metres in degrees of latitude
  return [L[i][0] + (dy * d) / kx, L[i][1] - dx * d];
}

export function clearLegalLine() {
  if (layer) { layer.remove(); layer = null; }
  if (legend) { legend.remove(); legend = null; }
}

export async function drawLegalLine(map) {
  const id = state.targetSpecies;
  if (!map || !(isReefPick(id) || isSquid(id)) || !state.data?.zones?.loaded) { clearLegalLine(); return; }
  const squid = isSquid(id), hab = squid ? await loadSquid() : null;
  const my = ++busy;
  const sh = await loadShore();
  if (my !== busy) return;
  const L = window.L;
  const b = map.getBounds().pad(0.2), zoom = map.getZoom();
  if (!map.getPane('legalLine')) { const pn = map.createPane('legalLine'); pn.style.zIndex = 460; pn.style.pointerEvents = 'none'; }
  const rend = (map._legalRend ||= L.svg({ pane: 'legalLine', padding: 0.3 }));
  const g = L.layerGroup();
  if (zoom >= 9) {
    const step = zoom >= 13 ? 1 : zoom >= 11 ? 2 : 4;   // fewer checks when zoomed out
    sh.lines.forEach((line, li) => {
      const hs = hab && hab[li] && hab[li].length === line.length ? hab[li] : null;   // habitat letters for this line (if it matches)
      let run = null, runSt = null;
      const flush = () => { if (run && run.length > 1) {
        L.polyline(run, { color: '#fff', weight: 11, opacity: 0.9, interactive: false, pane: 'legalLine', renderer: rend }).addTo(g);
        L.polyline(run, { color: COL[runSt], weight: 7, opacity: 1, interactive: false, pane: 'legalLine', renderer: rend }).addTo(g);
      } run = null; };
      for (let i = 0; i < line.length; i += (i + step < line.length ? step : Math.max(1, line.length - 1 - i))) {
        const [lng, lat] = line[i];
        if (!b.contains([lat, lng])) { flush(); continue; }
        // judged at 40, 150 and 300 m out: park and zone edges are drawn coarser than the shoreline, so a single point
        // just offshore can fall in a gap outside the park (green bits at Safety Bay and Point Peron, 19 Dec)
        let st = 'ok';
        for (const d of [40, 150, 300]) {
          const [sx, sy] = seaward(line, i, d), v = statusAt(sx, sy, id);
          if (v === 'no') { st = 'no'; break; }
          if (v === 'care') st = 'care';
        }
        if (squid && st !== 'no') st = hs ? hs[i] : '.';   // legal (other species' rules nearby don't matter): colour by seabed
        if (run && st !== runSt) { run.push([lat, lng]); flush(); }
        if (!run) { run = []; runSt = st; }
        run.push([lat, lng]);
        if (i === line.length - 1) break;
      }
      flush();
    });
  }
  if (my !== busy) return;
  if (layer) layer.remove();
  layer = g.addTo(map);
  if (!legend) {
    legend = document.createElement('div');
    legend.className = 'legal-legend';
    legend.setAttribute('role', 'note');
    keyDock().appendChild(legend);
    legend.addEventListener('click', e => { const a = e.target.closest('[data-guide]'); if (a) try { sessionStorage.setItem('wafi.openGuide', a.dataset.guide); } catch {} });
  }
  const sw = c => `<i style="background:${COL[c]}"></i>`;
  legend.innerHTML = squid
    ? (zoom >= 9
      ? `<b>Squid</b> <span>${sw('B')}Best · weed/seagrass edge</span> <span>${sw('G')}Good · weed or reef</span> <span>${sw('P')}Poor · bare sand</span> <span>${sw('.')}No seabed data</span> <span>${sw('no')}Not allowed</span> <span class="muted">Coast conditions colour hidden · Jetties and lit groynes work over any bottom. 15 a day (squid, cuttlefish, octopus).</span> <a href="#/fish/guides" data-guide="squid">Squid guide: jig colours, facts ›</a>`
      : `<b>Squid</b> <span>Zoom in to see the best shore for squid</span>`)
    : zoom >= 9
      ? `<b>${isTurban(id) ? 'Turban snails' : 'Sea urchins'}</b> <span>${sw('ok')}Allowed · ${isTurban(id) ? '10' : '20'} a day</span> <span>${sw('no')}Not allowed</span> <span>${sw('care')}Check rules</span> <span class="muted">(coast conditions colour hidden)</span>`
      : `<b>${isTurban(id) ? 'Turban snails' : 'Sea urchins'}</b> <span>Zoom in to see where they can be taken</span>`;
}
