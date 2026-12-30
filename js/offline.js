// Offline pack for road trips (Chloe, 15 Dec): one button downloads everything the app needs into the phone, an
// Offline mode switch makes the app use only what's saved, and "Update" re-downloads whenever there's signal.
// What goes in (each part is optional except the first):
//   1. the app itself, all fishing data (spots, rules, zones, species, coastline, places) and the latest live data
//      (coast forecast, BOM warnings, buoys, tides, water clarity), plus the 7-day spot forecasts
//   2. fish photos for the library (Wikipedia / Wikimedia Commons)
//   3. depth and seabed maps (the app's own tiles)
//   4. the satellite map (Sentinel-2, EOX — free for non-commercial use) for the area on screen, up to zoom 13.
//      Satellite HD (Esri) is never saved: Esri's terms don't allow offline copies, so offline the map uses Sentinel-2.
import { CONFIG } from './config.js';
import * as store from './storage.js';

export const PACK = 'wafi-offline';
// tests/offline.test.js checks these lists still cover every app and data file
export const APP_FILES = [
  './', 'js/offline.js', 'js/roads.js', 'js/where.js', 'js/tidescrub.js', 'js/tideturns.js', 'js/journey.js', 'js/hscroll.js', 'js/fishai.js', 'js/fishai-local.js', 'js/fishai-worker.js', 'fonts/nunito-latin.woff2', 'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/icon.svg', 'css/app.css', 'css/theme.css',
  'index.html', 'js/actswipe.js', 'js/amenities.js', 'js/app.js', 'js/bomwarn.js', 'js/buoys.js',
  'js/card.js', 'js/checks.js', 'js/clarity-forecast.js', 'js/coast.js', 'js/coastmap.js', 'js/config.js',
  'js/data.js', 'js/declutter.js', 'js/depth.js', 'js/diary.js', 'js/directions.js', 'js/engine.js',
  'js/flow.js', 'js/icons.js', 'js/lakes.js', 'js/map.js', 'js/ocean.js', 'js/osm.js',
  'js/osmspots.js', 'js/pins.js', 'js/pipis.js', 'js/places.js', 'js/plain.js', 'js/routeutil.js',
  'js/scoring/blocks.js', 'js/scoring/confidence.js', 'js/scoring/geo.js', 'js/scoring/score.js', 'js/scoring/window.js', 'js/search.js',
  'js/sfx.js', 'sounds/spear.mp3', 'js/sheet.js', 'js/shore.js', 'js/sightings.js', 'js/storage.js', 'js/streetview.js',
  'js/tabbar.js', 'js/targets.js', 'js/ui.js', 'js/units.js', 'js/vendor/leaflet-rotate.js', 'js/vendor/leaflet.css',
  'js/vendor/leaflet.js', 'js/vendor/suncalc.js', 'js/verdict.js', 'js/views/community.js', 'js/views/diary.js', 'js/views/fish.js',
  'js/views/fishid.js', 'js/views/guides.js', 'js/views/key.js', 'js/views/live.js', 'js/views/location.js', 'js/views/measure.js',
  'js/views/more.js', 'js/views/pipis.js', 'js/views/rules.js', 'js/views/spots.js', 'js/wheretocatch.js', 'js/legalline.js', 'js/summary.js', 'js/prefetch.js', 'js/saved.js', 'js/wiki.js',
  'js/zones.js', 'js/sync.js', 'js/vendor/supabase.js', 'manifest.webmanifest'
];
export const DATA_FILES = [
  'data/fish-ref.json',
  'data/amenities.geojson', 'data/coast.json', 'data/coastline.json', 'data/community.json', 'data/depth/index.json', 'data/habitat-est/index.json',
  'data/habitat/index.json', 'data/incidents.json', 'data/inland-water.json', 'data/locations.json', 'data/osm-spots.geojson', 'data/pipi-evidence.json',
  'data/pipis.json', 'data/places.json', 'data/rules.json', 'data/sources.json', 'data/species-spots.json', 'data/species.json', 'data/squid-coast.json',
  'data/targets.json', 'data/thresholds.json', 'data/zones/access.geojson', 'data/zones/closures.geojson', 'data/zones/councils.geojson', 'data/zones/marine-parks.geojson',
  'data/zones/shellfish.geojson', 'data/zones/south-coast.geojson'
];
const LIVE = ['coast_forecast.json', 'bom_warnings.json', 'bom_cwf.json', 'bom_obs.json', 'buoys.json', 'tides.json', 'clarity.json', 'status.json'];
const liveUrl = n => `https://raw.githubusercontent.com/${CONFIG.GITHUB_REPO}/live-data/${n}`;
const EOX = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`;
export const MAP_MAX_TILES = 4000;

export const isOffline = () => !!store.get('offlineMode');
export function setOffline(on) {
  store.set('offlineMode', !!on);
  tellWorker();
}
export function tellWorker() {
  const on = isOffline();
  navigator.serviceWorker?.controller?.postMessage({ type: 'offline-mode', on });
  // also leave the flag where the worker can read it after a restart
  caches.open('wafi-flags').then(c => c.put('/__offline-mode', new Response(on ? '1' : '0'))).catch(() => {});
}
export const packInfo = () => store.get('offlinePack');

// tiles covering a lat/lng box at zoom z
function tilesFor(b, z) {
  const n = 2 ** z, x = lng => Math.floor((lng + 180) / 360 * n), y = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const out = [];
  for (let tx = x(b.west); tx <= x(b.east); tx++) for (let ty = y(b.north); ty <= y(b.south); ty++) out.push([z, tx, ty]);
  return out;
}
export function mapTiles(bounds, fromZ = 6, toZ = 13) {
  const out = [];
  // whole zoom levels only, up to the cap, so the saved map is never half-sharp
  for (let z = fromZ; z <= toZ; z++) { const t = tilesFor(bounds, z); if (out.length + t.length > MAP_MAX_TILES && z > fromZ) break; out.push(...t); out.maxZ = z; }
  return out;
}

async function indexTiles(dir) {
  try {
    const j = await (await fetch(`data/${dir}/index.json`)).json();
    if (Array.isArray(j.tiles)) return [...j.tiles.map(k => `data/${dir}/${j.z}/${k}.png`), ...Object.entries(j.overviews || {}).flatMap(([z, ks]) => ks.map(k => `data/${dir}/${z}/${k}.png`))];
    return Object.entries(j.tiles).flatMap(([z, ks]) => ks.map(k => `data/${dir}/${z}/${k}.png`));
  } catch { return []; }
}

/** Download the pack. opts: { photos, depth, map: bounds|null, onProgress(done, total, label), refresh() } */
export async function download(opts = {}) {
  const c = await caches.open(PACK);
  try { await navigator.storage?.persist?.(); } catch { /* not supported */ }
  const jobs = [];
  const add = (label, items) => items.forEach(it => jobs.push({ label, ...it }));
  add('App', APP_FILES.map(u => ({ url: u })));
  add('Fishing data', DATA_FILES.map(u => ({ url: u })));
  add('Live data', LIVE.map(n => ({ url: `${liveUrl(n)}?t=${Date.now()}`, key: liveUrl(n) })));
  if (opts.depth) for (const d of ['depth', 'habitat', 'habitat-est']) add('Depth & seabed maps', (await indexTiles(d)).map(u => ({ url: u })));
  try {   // road surfaces (2WD layer): small, and most useful exactly when there's no signal
    const r = await (await fetch('data/roads/index.json')).json();
    add('Road surfaces', ['data/roads/index.json', ...(r.tiles || []).map(([k]) => `data/roads/${k}.json`)].map(u => ({ url: u })));
  } catch {}
  if (opts.map) add('Satellite map', mapTiles(opts.map).slice(0, MAP_MAX_TILES).map(([z, x, y]) => ({ url: EOX(z, x, y), cors: false })));
  if (opts.photos) {
    const { speciesPhoto } = await import('./wiki.js');
    const sp = await (await fetch('data/species.json')).json();
    const titles = [...new Set((sp.species || []).map(s => s.wiki).filter(Boolean)), 'Donax deltoides'];
    add('Fish photos', titles.map(t => ({ photo: t })));
    jobs.photoFn = speciesPhoto;
  }
  let done = 0, failed = 0, bytes = 0;
  const total = jobs.length + 1;
  const one = async j => {
    try {
      let url = j.url, key = j.key || j.url;
      if (j.photo) { const p = await jobs.photoFn(j.photo); if (!p) return; url = key = p.sharp || p.src;
        if (p.src && p.src !== url) { const r0 = await fetch(p.src, { mode: 'cors' }).catch(() => null); if (r0?.ok) await c.put(p.src, r0); } }
      // CORS first (opaque copies are counted as several MB each against the phone's storage allowance)
      const r = await fetch(url, j.cors === false || j.photo ? { mode: 'cors' } : { cache: 'no-cache' }).catch(() => fetch(url, { mode: 'no-cors' }));
      if (r.type !== 'opaque' && !r.ok) throw new Error(r.status);
      const len = +r.headers.get('content-length') || 0; bytes += len;
      await c.put(key, r);
    } catch { failed++; }
    finally { done++; opts.onProgress?.(done, total, j.label); }
  };
  // a few at a time so the phone stays usable
  let i = 0; const workers = Array.from({ length: 6 }, async () => { while (i < jobs.length) await one(jobs[i++]); });
  await Promise.all(workers);
  // the 7-day spot forecasts: the app reloads them now and the worker keeps the copies
  opts.onProgress?.(done, total, 'Forecasts');
  try { await opts.refresh?.(); } catch { failed++; }
  done++; opts.onProgress?.(done, total, 'Done');
  let size = null; try { size = (await navigator.storage?.estimate?.())?.usage ?? null; } catch { /* ignore */ }
  const info = { at: Date.now(), items: jobs.length, failed, size, photos: !!opts.photos, depth: !!opts.depth, map: opts.map || null };
  store.set('offlinePack', info);
  return info;
}

export async function clearPack() {
  await caches.delete(PACK);
  store.remove('offlinePack');
  if (isOffline()) setOffline(false);
}
