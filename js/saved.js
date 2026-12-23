// Saved spots and places (Chloe, 24 Dec: "can't find anywhere to save a location").
// ★ Saved chip on the map opens the list; tap one to fly there and open its card. Saved places (any coast point,
// not a listed spot) also get a small star on the map.
import { state } from './app.js';
import * as store from './storage.js';
import { openSheet, closeSheet } from './sheet.js';
import { esc } from './ui.js';

let layer = null;

const allSpots = () => [...(state.data?.locations || []), ...(state.osmSpots || [])];

export function savedItems() {
  const favs = store.favourites(), spots = allSpots();
  const a = [...favs].map(id => spots.find(l => l.id === id)).filter(Boolean)
    .map(l => ({ kind: 'spot', id: l.id, name: l.name, lat: l.geometry.coordinates[1], lng: l.geometry.coordinates[0] }));
  const b = store.savedPlaces().map(p => ({ kind: 'place', ...p }));
  return [...b, ...a];
}

export async function openItem(it) {
  const m = await import('./map.js'), map = m.getMap();
  closeSheet();
  if (location.hash && !/^#\/(map)?$/.test(location.hash)) location.hash = '#/map';
  let done = false;
  const go = async () => {
    if (done) return; done = true;
    if (it.kind === 'spot') { const l = allSpots().find(x => x.id === it.id); if (l) m.openSpotSheet(l); }
    else (await import('./coastmap.js')).placeReport(it.lat, it.lng, it.name);
  };
  setTimeout(() => {
    const z = Math.max(map.getZoom(), 15);
    if (map.distance(map.getCenter(), [it.lat, it.lng]) < 30 && map.getZoom() === z) { go(); return; }   // already there: flyTo wouldn't move
    map.once('moveend', go); setTimeout(go, 1800);
    map.flyTo([it.lat, it.lng], z, { duration: 0.6 });
  }, 250);
}

export function openSavedSheet() {
  const draw = () => {
    const items = savedItems();
    return items.length ? `<ul class="saved-list">${items.map((it, i) => `<li>
        <button class="saved-go" data-i="${i}"><span class="saved-ic">${it.kind === 'spot' ? '★' : '📍'}</span><span><b>${esc(it.name)}</b><small>${it.kind === 'spot' ? 'Fishing spot' : `Saved place · ${it.lat.toFixed(4)}, ${it.lng.toFixed(4)}`}</small></span></button>
        <button class="saved-del ctl-sm" data-del="${i}" aria-label="Remove ${esc(it.name)}">✕</button></li>`).join('')}</ul>`
      : `<p>Nothing saved yet.</p><p class="small muted">Tap <b>Save</b> on any spot card, or tap the coast anywhere and press <b>Save</b>, to keep it here. Saved places come back with your backup if you're logged in.</p>`;
  };
  const body = openSheet(`<div data-saved>${draw()}</div>`, { title: '★ Saved', state: 'half' });
  body.onclick = e => {
    const items = savedItems();
    const d = e.target.closest('[data-del]');
    if (d) {
      const it = items[+d.dataset.del];
      if (it.kind === 'spot') store.toggleFavourite(it.id); else store.toggleSavedPlace(it.lat, it.lng);
      body.querySelector('[data-saved]').innerHTML = draw(); drawSavedPins(); return;
    }
    const g = e.target.closest('[data-i]');
    if (g) openItem(items[+g.dataset.i]);
  };
}

export async function drawSavedPins() {
  const L = window.L, map = (await import('./map.js')).getMap();
  if (!L || !map) return;
  if (!layer) layer = L.layerGroup().addTo(map);
  layer.clearLayers();
  for (const p of store.savedPlaces()) {
    L.marker([p.lat, p.lng], { keyboard: false, zIndexOffset: 900, title: p.name,
      icon: L.divIcon({ className: 'saved-pin', html: '<span>★</span>', iconSize: [22, 22], iconAnchor: [11, 11] }) })
      .on('click', () => openItem({ kind: 'place', ...p })).addTo(layer);
  }
}
