// "Where exactly is this?" strip at the top of every point card (Chloe, 15 Dec: tapping an exact point didn't show
// the coordinates, and she wants "450 m NW of Cottesloe Beach · car park 300 m SE" so it's easy to find on Google).
// Coordinates show straight away; the near-by line fills in from the app's own offline lists (places, car parks).
import { esc } from './ui.js';
import { loadPlaceIndex } from './search.js';
import { loadAmenities, distanceKm } from './amenities.js';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const bearing = (a, b) => {   // [lng, lat] from a to b, degrees
  const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
};
const dir = deg => COMPASS[Math.round(deg / 45) % 8];
const dist = km => km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
const gm = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
// coastal names first: a beach, point or jetty 2 km away says more than the suburb
const COASTAL = new Set(['Beach', 'Bay', 'Point / cape', 'Reef', 'Boat ramp', 'Jetty / groyne', 'Marina / harbour', 'Cave', 'Cliff / rock', 'Coastal park / lookout', 'Island']);
const AREA = new Set(['Town', 'Suburb', 'Locality']);

export function whereHTML(lat, lng) {
  const ll = `${(+lat).toFixed(5)}, ${(+lng).toFixed(5)}`;
  return `<div class="pt-where" data-where="${lat},${lng}">
    <div class="cw-ll"><span class="cw-pin" aria-hidden="true">📍</span><b>${ll}</b>
      <button class="cw-btn" data-copy-ll="${ll}">Copy</button><a class="cw-btn" href="${gm(+lat, +lng)}" target="_blank" rel="noopener">Google Maps ↗</a></div>
    <div class="cw-near small muted">Finding what's close…</div></div>`;
}

const done = new Map();   // "lat,lng" -> html (cards redraw on every time step)
export async function fillWhere(el) {
  if (!el || el.dataset.filled) return; el.dataset.filled = '1';
  const key = el.dataset.where, near = el.querySelector('.cw-near');
  if (done.has(key)) { near.classList.remove('muted'); near.innerHTML = done.get(key); return; }
  const [lat, lng] = key.split(',').map(Number), pt = [lng, lat];
  const [places, am] = await Promise.all([loadPlaceIndex().catch(() => []), loadAmenities().catch(() => null)]);
  let coast = null, area = null;
  for (const p of places || []) {
    const isC = COASTAL.has(p.sub), isA = AREA.has(p.sub); if (!isC && !isA) continue;
    if (Math.abs(p.lat - lat) > 0.3 || Math.abs(p.lng - lng) > 0.35) continue;
    const d = distanceKm(pt, [p.lng, p.lat]);
    if (isC && d <= 3 && (!coast || d < coast.d)) coast = { p, d };
    if (isA && d <= 30 && (!area || d < area.d)) area = { p, d };
  }
  let park = null;
  for (const f of am?.features || []) {
    if (f.properties.kind !== 'parking') continue;
    const [x, y] = f.geometry.coordinates; if (Math.abs(y - lat) > 0.06 || Math.abs(x - lng) > 0.07) continue;
    const d = distanceKm(pt, [x, y]); if (d <= 5 && (!park || d < park.d)) park = { f, d };
  }
  const bits = [];
  const ref = coast || area;
  if (ref) bits.push(ref.d < 0.05 ? `At <b>${esc(ref.p.name)}</b>` : `${dist(ref.d)} ${dir(bearing([ref.p.lng, ref.p.lat], pt))} of <b>${esc(ref.p.name)}</b>${coast && area && area.p.name !== coast.p.name ? `, ${esc(area.p.name)}` : ''}`);
  if (park) {
    const [x, y] = park.f.geometry.coordinates;
    bits.push(`🅿 car park ${dist(park.d)} ${dir(bearing(pt, [x, y]))}${park.f.properties.name ? ` (${esc(park.f.properties.name)})` : ''} · <a href="https://www.google.com/maps/dir/?api=1&destination=${y.toFixed(6)},${x.toFixed(6)}" target="_blank" rel="noopener">drive there ↗</a>`);
  }
  const html = bits.length ? bits.join('<br>') : 'No named place or car park close by in the offline lists.';
  done.set(key, html); if (done.size > 200) done.delete(done.keys().next().value);
  near.classList.remove('muted'); near.innerHTML = html;
}
// fill every strip that appears in a card, whoever drew it
export function initWhere() {
  const sheet = document.getElementById('sheet'); if (!sheet || !window.MutationObserver) return;
  new MutationObserver(() => sheet.querySelectorAll('.pt-where:not([data-filled])').forEach(fillWhere)).observe(sheet, { childList: true, subtree: true });
}
