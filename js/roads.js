// Road surface layer for 2WD drivers (Chloe, 30 Dec): sealed, gravel, and 4WD-only roads near the coast, from
// OpenStreetMap (pipeline/fetch_roads.py). Tiles of 0.5 deg load only for what's on screen, from zoom 10.
// Town streets aren't drawn (sealed almost everywhere) unless OSM says they're unsealed.
// Road colours are kept apart from the rules/score colours (green = allowed/good, amber = check, red = not allowed):
// white like a normal road map, brown for dirt, purple for 4WD — so a red line on the map always means a rule.
const COL = { s: '#ffffff', a: '#ffffff', g: '#b0743a', x: '#a64dff', t: '#a64dff', u: '#c9d1d9' };
const CASE = '#3a3f44';   // thin dark edge so white roads show on pale sand and photos
const DASH = { t: '6 6', u: '4 6' };   // main roads with no surface tag are drawn solid: in WA they're sealed
const LABEL = { s: 'Sealed', a: 'Main road — probably sealed (surface not recorded)', g: 'Gravel / dirt — 2WD usually OK when dry, slow down',
  x: '4WD only — sand or very rough. Not for a 2WD', t: 'Track — surface not recorded. Treat as 4WD until you know', u: 'Minor road — surface not recorded' };
const MINZ = 10;
import { keyDock } from './map.js';

let index = null, layer = null, renderer = null, legend = null, on = false, mapRef = null;
const loaded = new Map();   // tile key -> L.layerGroup

async function loadIndex() {
  if (index) return index;
  try { index = await (await fetch('data/roads/index.json')).json(); } catch { index = { tiles: [] }; }
  return index;
}

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

async function draw() {
  if (!on || !mapRef) return;
  const L = window.L, z = mapRef.getZoom();
  showLegend(true, z);
  if (z < MINZ) { layer?.remove(); return; }
  if (!mapRef.hasLayer(layer)) layer.addTo(mapRef);
  const idx = await loadIndex(), b = mapRef.getBounds().pad(0.2), T = idx.tile || 0.5;
  const w = Math.max(1.5, Math.min(4, z - 9));
  for (const [key, s, west] of idx.tiles || []) {
    if (s > b.getNorth() || s + T < b.getSouth() || west > b.getEast() || west + T < b.getWest()) continue;
    if (loaded.has(key)) continue;
    loaded.set(key, null);
    try {
      const d = await (await fetch(`data/roads/${key}.json`)).json();
      const g = L.layerGroup();
      for (const [k, name, pts] of d.lines) {
        const ll = pts.map(([x, y]) => [y, x]);
        if (k === 's' || k === 'a') L.polyline(ll, { pane: 'roads', renderer, color: CASE, weight: w + 2, opacity: 0.55, lineCap: 'round', interactive: false }).addTo(g);
        L.polyline(ll, { pane: 'roads', renderer, color: COL[k] || '#999', weight: k === 'a' || k === 's' ? w : w + 0.5,
          opacity: k === 'a' ? 0.75 : 0.95, dashArray: DASH[k], lineCap: 'round', bubblingMouseEvents: false })
          .on('click', e => L.popup({ className: 'road-pop' }).setLatLng(e.latlng).setContent(`<b>${esc(name || 'Unnamed road')}</b><br>${esc(LABEL[k] || '')}<br><small>OpenStreetMap — may be out of date; check before you drive</small>`).openOn(mapRef))
          .addTo(g);
      }
      loaded.set(key, g);
      if (on) g.addTo(layer);
    } catch { loaded.delete(key); }
  }
}

function showLegend(show, z) {
  if (!show) { legend?.remove(); legend = null; return; }
  if (!legend) {
    legend = document.createElement('div'); legend.className = 'roads-legend';
    keyDock().appendChild(legend);
  }
  legend.innerHTML = z < MINZ ? '<b>🚗 Roads</b> <span>Zoom in to see road surfaces</span>'
    : `<b>🚗 Roads</b> <span><i style="background:${COL.s};box-shadow:0 0 0 1px ${CASE}"></i>Sealed</span> <span><i style="background:${COL.g}"></i>Gravel</span> <span><i style="background:${COL.x}"></i>4WD only</span> <span><i class="dash" style="--c:${COL.t}"></i>Track (unknown)</span> <span><i class="dash" style="--c:${COL.u}"></i>Surface unknown</span>`;
}

export function syncRoads(map, want) {
  const L = window.L;
  mapRef = map;
  if (!map.getPane('roads')) { const p = map.createPane('roads', map._rotatePane || undefined); p.style.zIndex = 440; }
  if (!renderer) renderer = L.canvas({ pane: 'roads', padding: 0.3, tolerance: 6 });
  if (!layer) layer = L.layerGroup();
  if (want && !on) { on = true; map.on('moveend', draw); for (const g of loaded.values()) g?.addTo(layer); layer.addTo(map); draw(); }
  else if (!want && on) { on = false; map.off('moveend', draw); layer.clearLayers(); layer.remove(); showLegend(false); }
}
