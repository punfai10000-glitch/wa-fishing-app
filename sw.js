// Offline support: the app shell and its data are served from the phone (checked in the background); live
// forecasts are network-first unless the saved copy is under 20 minutes old.
// Map tiles are NOT cached on the fly (Esri terms prohibit offline tile export). The road-trip download
// (js/offline.js, Me tab) saves the app, data, forecasts, fish photos, depth/seabed tiles and Sentinel-2 (EOX)
// satellite tiles for an area into PACK; data copies live in DATA, which survives app updates.
const VERSION = 'wafi-v198';
// depth and seabed tiles never change between monthly data updates: serve them from the phone instantly
const TILES = 'wafi-tiles-' + new Date().toISOString().slice(0, 7);
const DATA = 'wafi-data', PACK = 'wafi-offline', FLAGS = 'wafi-flags';
// on-phone fish AI: its library, the model weights (Transformers.js keeps them in 'transformers-cache') and the
// species descriptions it worked out are big and don't change with app versions, so updates never delete them
const AILIB = 'wafi-ai-lib-3.8.1';   // also holds vendor/ort (ONNX Runtime 1.22) for BioCLIP
const KEEP = new Set([TILES, DATA, PACK, FLAGS, AILIB, 'wafi-ai', 'transformers-cache']);
// Offline mode (Me tab): use saved copies first, the network only for what was never saved
let offlineMode = null;
const isOfflineMode = async () => {
  if (offlineMode == null) { try { const r = await (await caches.open(FLAGS)).match('/__offline-mode'); offlineMode = r ? (await r.text()) === '1' : false; } catch { offlineMode = false; } }
  return offlineMode;
};
self.addEventListener('message', e => { if (e.data?.type === 'offline-mode') offlineMode = !!e.data.on; });
const anyCache = req => caches.match(req);
const SHELL = [
  './', 'index.html', 'css/app.css', 'css/theme.css', 'manifest.webmanifest', 'assets/icon.svg', 'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png',
  'js/app.js', 'js/config.js', 'js/data.js', 'js/engine.js', 'js/map.js', 'js/storage.js', 'js/ui.js', 'js/units.js',
  'js/scoring/score.js', 'js/scoring/blocks.js', 'js/scoring/confidence.js', 'js/scoring/window.js', 'js/scoring/geo.js',
  'js/amenities.js', 'js/coast.js', 'js/coastmap.js', 'js/directions.js', 'js/routeutil.js', 'js/streetview.js', 'js/declutter.js', 'js/flow.js', 'js/shore.js', 'js/views/key.js', 'data/coastline.json', 'js/buoys.js', 'js/zones.js', 'js/osm.js', 'js/osmspots.js', 'js/views/community.js', 'data/coast.json', 'data/incidents.json', 'js/wiki.js', 'js/views/live.js', 'js/views/fish.js', 'js/views/spots.js', 'js/views/location.js', 'js/views/rules.js', 'js/views/fishid.js', 'js/views/more.js',
  'js/vendor/leaflet.js', 'js/vendor/leaflet-rotate.js', 'js/vendor/leaflet.css', 'js/vendor/suncalc.js',
  'js/sheet.js', 'js/depth.js', 'js/checks.js', 'js/targets.js', 'data/targets.json', 'data/zones/closures.geojson', 'data/zones/south-coast.geojson', 'data/zones/access.geojson', 'data/zones/councils.geojson', 'js/bomwarn.js', 'js/lakes.js',
  'js/verdict.js', 'js/card.js', 'js/actswipe.js', 'js/tabbar.js', 'js/sfx.js', 'sounds/spear.mp3', 'js/offline.js', 'js/where.js', 'js/tidescrub.js', 'js/tideturns.js', 'js/journey.js', 'js/hscroll.js', 'js/fishai.js', 'fonts/nunito-latin.woff2', 'js/search.js', 'js/clarity-forecast.js', 'js/icons.js', 'js/plain.js', 'js/places.js', 'js/views/measure.js', 'js/ocean.js', 'js/diary.js', 'js/views/diary.js', 'js/sightings.js', 'js/wheretocatch.js', 'js/pins.js', 'data/species-spots.json', 'data/zones/shellfish.geojson', 'js/sync.js', 'js/views/guides.js', 'js/pipis.js', 'js/views/pipis.js', 'data/pipis.json',
  'data/locations.json', 'data/species.json', 'data/rules.json', 'data/thresholds.json', 'data/sources.json', 'data/zones/marine-parks.geojson',
  'js/prefetch.js', 'js/summary.js', 'data/osm-spots.geojson', 'js/legalline.js', 'data/squid-coast.json', 'js/saved.js'   // start-up files found missing in the bug sweep (22 Dec); saved.js loads at start-up too
];

self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's own HTTP cache, so every file saved is from this version
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && !KEEP.has(k) && !k.startsWith('wafi-tiles-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const isTile = url => /tile\.openstreetmap\.org|arcgis\.com|arcgisonline\.com|eox\.at|gebco\.net|imas\.utas\.edu\.au|wikimedia\.org|windy\.com|githubusercontent\.com|inaturalist\.org|static\.inaturalist\.org|nominatim\.openstreetmap\.org|services\.ga\.gov\.au|slip\.wa\.gov\.au/.test(url.hostname);
const isNetworkFirst = url => url.pathname.includes('/data/') || /open-meteo\.com$|wikipedia\.org$/.test(url.hostname);

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // cloud backup / Google sign-in (Supabase): never cached
  if (/(^|\.)supabase\.co$/.test(url.hostname)) return;
  // fish AI model files (huggingface.co and its download hosts): Transformers.js keeps its own copy, so leave them alone
  if (/(^|\.)(huggingface\.co|hf\.co|xethub\.hf\.co)$/.test(url.hostname)) return;
  // hourly live data (coast forecasts, buoys, tides, clarity): network first, last copy kept for offline use
  if (url.hostname === 'raw.githubusercontent.com' && url.pathname.includes('/live-data/')) {
    const key = url.origin + url.pathname;
    const net = () => fetch(e.request).then(res => {
      if (res.ok) { const h = new Headers(res.headers); h.set('x-saved-at', String(Date.now())); res.clone().blob().then(b => caches.open(DATA).then(c => c.put(key, new Response(b, { status: 200, headers: h })))); }
      return res;
    });
    // Faster start (Chloe, 15 Dec): a copy saved in the last 20 minutes is used straight away (the job only runs
    // hourly); anything older goes to the network first, as before
    e.respondWith(isOfflineMode().then(off => off ? anyCache(key).then(hit => hit || net()) : anyCache(key).then(hit => {
      const age = hit ? Date.now() - Number(hit.headers.get('x-saved-at') || 0) : Infinity;
      return age < 20 * 60 * 1000 ? hit : net().catch(() => hit || anyCache(key));
    })));
    return;
  }
  // the fish AI model (90 MB, models/): the worker keeps its own copy in 'wafi-ai', so leave it alone
  if (url.origin === location.origin && url.pathname.includes('/models/')) return;
  // the fish AI library (23 MB): fetched the first time someone uses the camera ID, then kept across app versions
  if (url.origin === location.origin && (url.pathname.includes('/vendor/tf/') || url.pathname.includes('/vendor/ort/'))) {
    e.respondWith(caches.open(AILIB).then(c => c.match(url.origin + url.pathname).then(hit => hit || fetch(e.request).then(res => { if (res.ok) c.put(url.origin + url.pathname, res.clone()); return res; }))));
    return;
  }
  // map tiles and photos: only ever served from the road-trip download (saved on purpose), otherwise straight to the network
  if (isTile(url)) {
    e.respondWith(caches.open(PACK).then(c => c.match(e.request.url)).then(hit => hit || fetch(e.request)));
    return;
  }
  if (url.origin === location.origin && /\/data\/(depth|habitat|habitat-est)\/\d+\//.test(url.pathname)) {
    e.respondWith(anyCache(e.request).then(hit => hit || caches.open(TILES).then(c => fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  // The app's own data files (spots, zones, coastline, species): straight from the phone, then checked with the
  // server in the background so the next start has any update. The copy saved with this app version comes first,
  // so new code always gets the data it was built with. (Faster start, Chloe 15 Dec: this used to wait on the
  // network for every file, every time.)
  if (url.origin === location.origin && url.pathname.includes('/data/')) {
    const plain = new Request(url.origin + url.pathname);
    const refresh = c => fetch(new Request(plain, { cache: 'no-cache' })).then(res => { if (res.ok) c.put(plain, res.clone()); return res; });
    e.respondWith(isOfflineMode().then(async off => {
      const v = await caches.open(VERSION), d = await caches.open(DATA);
      const inV = await v.match(plain), hit = inV || await d.match(plain);
      if (hit) { if (!off) e.waitUntil(refresh(inV ? v : d).catch(() => {})); return hit; }
      return refresh(d).catch(() => anyCache(plain));
    }));
    return;
  }
  if (isNetworkFirst(url)) {
    const net = () => fetch(url.origin === location.origin ? new Request(e.request, { cache: 'no-cache' }) : e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(DATA).then(c => c.put(e.request, copy)); }
      return res;
    });
    e.respondWith(isOfflineMode().then(off => off ? anyCache(e.request).then(hit => hit || net()) : net().catch(() => anyCache(e.request))));
    return;
  }
  // App files (same origin): from the copy saved when this version installed, so a start needs no network at all
  // and the page and its scripts always come from the same version. A new version arrives with a new sw.js
  // (the browser checks it on every start); the page then reloads itself once (js/app.js).
  if (url.origin === location.origin) {
    e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => anyCache(e.request))));
    return;
  }
  const req = url.origin === location.origin ? new Request(e.request, { cache: 'no-cache' }) : e.request;
  const net = () => fetch(req).then(res => {
    if (res.ok && url.origin === location.origin) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return res;
  });
  // offline mode: the version saved with this app update first, then the road-trip copy
  e.respondWith(isOfflineMode().then(off => off ? caches.open(VERSION).then(c => c.match(e.request)).then(h => h || anyCache(e.request)).then(hit => hit || net()) : net().catch(() => caches.open(VERSION).then(c => c.match(e.request)).then(h => h || anyCache(e.request)))));
});
