// Street view for a tapped point on land (a road, track, car park): a Google Street View photo if one exists within
// ~60 m, otherwise a clear "No street view here". Uses the Street View Static API: the metadata check is free,
// each photo shown counts towards Google's free monthly allowance. The key is a browser key locked to this app's
// web address (Google Cloud → Credentials → Website restrictions), so it is safe in the page.
// Key: CONFIG.streetViewKey, or one pasted in My Fishing → App settings (stored on this device only).
import { CONFIG } from './config.js';
import * as store from './storage.js';
import { esc } from './ui.js';

export const svKey = () => (store.get('svKey', '') || CONFIG.streetViewKey || '').trim();
const API = 'https://maps.googleapis.com/maps/api/streetview';
const cache = new Map();

const bearing = (a, b) => {   // degrees from a to b ([lat, lng])
  const r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
};
const metres = (a, b) => Math.hypot((a[1] - b[1]) * Math.cos(a[0] * Math.PI / 180), a[0] - b[0]) * 111200;
const panoLink = (lat, lng, pano, heading) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}${pano ? `&pano=${encodeURIComponent(pano)}` : ''}${heading != null ? `&heading=${Math.round(heading)}` : ''}`;

export async function lookup(lat, lng) {
  const key = svKey();
  if (!key) return { state: 'nokey' };
  const ck = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (cache.has(ck)) return cache.get(ck);
  try {
    const r = await fetch(`${API}/metadata?location=${lat},${lng}&radius=60&source=outdoor&key=${encodeURIComponent(key)}`);
    const j = await r.json();
    let out;
    if (j.status === 'OK') {
      const p = [j.location.lat, j.location.lng], d = metres(p, [lat, lng]);
      out = { state: 'ok', pano: j.pano_id, date: j.date, lat: p[0], lng: p[1], d, heading: d > 5 ? bearing(p, [lat, lng]) : null };
    } else if (j.status === 'ZERO_RESULTS' || j.status === 'NOT_FOUND') out = { state: 'none' };
    else out = { state: 'error', msg: j.error_message || j.status };
    cache.set(ck, out);
    return out;
  } catch { return { state: 'error', msg: 'no connection' }; }
}

const month = d => { if (!d) return ''; const [y, m] = d.split('-'); return m ? new Date(+y, +m - 1).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' }) : y; };

export function html(res, lat, lng) {
  if (res.state === 'nokey') return `<div class="sv sv-none"><b>Street view</b> isn't switched on yet. <a href="${panoLink(lat, lng)}" target="_blank" rel="noopener">Try Google Street View ↗</a></div>`;
  if (res.state === 'none') return `<div class="sv sv-none" role="status"><span class="sv-no">🚫 No street view here</span><span class="small muted">Google has no street photos within 60 m — common on sand and 4WD tracks.</span></div>`;
  if (res.state === 'error') return `<div class="sv sv-none"><span class="small muted">Street view couldn't be checked (${esc(res.msg)}).</span> <a class="small" href="${panoLink(lat, lng)}" target="_blank" rel="noopener">Try Google Street View ↗</a></div>`;
  const h = res.heading != null ? `&heading=${Math.round(res.heading)}` : '';
  const src = `${API}?size=640x320&scale=2&pano=${encodeURIComponent(res.pano)}${h}&fov=90&pitch=0&key=${encodeURIComponent(svKey())}`;
  return `<a class="sv" href="${panoLink(res.lat, res.lng, res.pano, res.heading)}" target="_blank" rel="noopener" aria-label="Open this street view in Google Maps to look around">
    <img src="${src}" alt="Google Street View photo near this point" loading="lazy" width="640" height="320">
    <span class="sv-cap"><b>Street view</b>${res.date ? ` · ${esc(month(res.date))}` : ''}${res.d > 8 ? ` · taken ${Math.round(res.d / 5) * 5} m from your pin` : ''}<span class="sv-go">Look around ↗</span></span></a>`;
}

// fill a placeholder element (id="pop-sv") in a sheet
export async function fill(root, lat, lng) {
  const el = root.querySelector('#pop-sv'); if (!el) return;
  el.innerHTML = svKey() ? '<div class="sv sv-none"><span class="small muted">Street view: checking…</span></div>' : '';
  const res = await lookup(lat, lng);
  if (!el.isConnected) return;
  el.innerHTML = html(res, lat, lng);
  el.querySelector('img')?.addEventListener('error', () => { el.innerHTML = html({ state: 'error', msg: 'photo not available' }, lat, lng); }, { once: true });
}
