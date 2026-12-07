// Inland lakes, reservoirs and dams (Dec 2026). The fishing score is built for the sea and estuaries, so a lake gets its own
// card instead: wind, gusts, rain, storms, air temperature, sun and moon for the exact point, the calmest daylight times in
// the next 7 days, and the freshwater rules that have been checked against DPIRD's own guides.
// Lake outlines: data/inland-water.json (OpenStreetMap, built weekly by pipeline/fetch_inland_water.py).
import { esc } from './ui.js';
import { fmtWind, fmtTemp, fmtClock, fmtHour, dayKey } from './units.js';
import { degToCompass } from './scoring/geo.js';

const HOUR = 3600e3;
let lakes = null, lakesP = null;

export function loadInlandWater() {
  if (lakes) return Promise.resolve(lakes);
  if (!lakesP) lakesP = fetch('data/inland-water.json').then(r => (r.ok ? r.json() : null)).catch(() => null)
    .then(d => { lakes = d?.water || []; return lakes; });
  return lakesP;
}

function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inland lake / reservoir / dam containing the point (or within padKm of its edge, for pins on the bank). */
export async function inlandWaterAt(lat, lng, padKm = 0.03) {
  const list = await loadInlandWater();
  const pad = padKm / 111, k = Math.cos(lat * Math.PI / 180);
  let near = null;
  for (const w of list) {
    const [x0, y0, x1, y1] = w.bbox;
    if (lng < x0 - pad || lng > x1 + pad || lat < y0 - pad || lat > y1 + pad) continue;
    const r = w.rings[0];
    if (inRing(lng, lat, r)) return w;
    if (padKm > 0 && !near) {
      for (let i = 0; i < r.length - 1; i++) {
        const [ax, ay] = r[i], [bx, by] = r[i + 1];
        const vx = (bx - ax) * k, vy = by - ay, px = (lng - ax) * k, py = lat - ay;
        const t = Math.max(0, Math.min(1, (px * vx + py * vy) / ((vx * vx + vy * vy) || 1e-18)));
        if (Math.hypot(px - t * vx, py - t * vy) * 111 <= padKm) { near = w; break; }
      }
    }
  }
  return near;
}

const VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'precipitation', 'precipitation_probability', 'temperature_2m', 'weather_code', 'cloud_cover'];
const cache = new Map();
/** Hourly weather for the exact point (Open-Meteo forecast API, 7 days). */
export async function lakeForecast(lat, lng) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (cache.has(key) && Date.now() - cache.get(key).at < 30 * 60e3) return cache.get(key).hours;
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&hourly=${VARS.join(',')}&forecast_days=7&past_days=1&timeformat=unixtime&timezone=Australia%2FPerth&wind_speed_unit=kmh`;
  try {
    const r = await fetch(u); if (!r.ok) return null;
    const h = (await r.json()).hourly;
    const hours = h.time.map((t, i) => ({
      t: t * 1000, wind: h.wind_speed_10m?.[i] ?? null, dir: h.wind_direction_10m?.[i] ?? null, gust: h.wind_gusts_10m?.[i] ?? null,
      rain: h.precipitation?.[i] ?? null, rainP: h.precipitation_probability?.[i] ?? null, temp: h.temperature_2m?.[i] ?? null,
      code: h.weather_code?.[i] ?? null, cloud: h.cloud_cover?.[i] ?? null }));
    cache.set(key, { at: Date.now(), hours });
    return hours;
  } catch { return null; }
}

// Conditions on the bank / in a small boat or kayak — wind and storms only (no fish-activity model for lakes).
export function lakeCondition(h) {
  if (!h || h.wind == null) return { cls: 'unknown', icon: '?', label: 'No forecast', why: 'The weather forecast for this point did not load.' };
  if (h.code != null && h.code >= 95) return { cls: 'blocked', icon: '⛈', label: 'Thunderstorms', why: 'Lightning risk — keep off the water and away from the bank with a rod.' };
  if (h.wind >= 35 || (h.gust ?? 0) >= 55) return { cls: 'poor', icon: '🚫', label: 'Too windy', why: 'Strong wind — not safe for kayaks or small boats, and hard to fish from the bank.' };
  if (h.wind >= 22 || (h.gust ?? 0) >= 40) return { cls: 'poor', icon: '⚠', label: 'Windy', why: 'Whitecaps on open water — hard casting; kayaks and small boats take care.' };
  if (h.wind >= 12) return { cls: 'fair', icon: '👌', label: 'Breezy', why: 'Light chop — fine from the bank.' };
  return { cls: 'good', icon: '✅', label: 'Calm', why: 'Light wind — easy casting and calm water.' };
}

const hourAt = (hours, t) => hours?.find(h => h.t <= t && h.t + HOUR > t) ?? null;

function sunOf(lat, lng, t) {
  const S = window.SunCalc; if (!S) return null;
  const s = S.getTimes(new Date(t), lat, lng);
  return { rise: s.sunrise.getTime(), set: s.sunset.getTime() };
}

// calm daylight stretches (wind < 12 km/h, no storm, under 0.5 mm rain) per day, next 7 days
function calmWindows(hours, lat, lng, now) {
  const out = [];
  let cur = null;
  for (const h of hours) {
    if (h.t < now - HOUR) continue;
    const sun = sunOf(lat, lng, h.t), day = sun && h.t + HOUR > sun.rise - HOUR && h.t < sun.set + HOUR;
    const ok = day && h.wind != null && h.wind < 12 && (h.code ?? 0) < 95 && (h.rain ?? 0) < 0.5;
    if (ok && cur && dayKey(cur.end) === dayKey(h.t) && h.t === cur.end + HOUR) { cur.end = h.t; cur.maxWind = Math.max(cur.maxWind, h.wind); }
    else if (ok) { if (cur) out.push(cur); cur = { start: h.t, end: h.t, maxWind: h.wind }; }
  }
  if (cur) out.push(cur);
  const byDay = new Map();
  for (const w of out) { const k = dayKey(w.start), b = byDay.get(k); if (!b || w.end - w.start > b.end - b.start) byDay.set(k, w); }
  return [...byDay.values()].filter(w => w.end - w.start >= 2 * HOUR);
}

const dayName = t => new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', timeZone: 'Australia/Perth' }).format(new Date(t));

/** Card HTML for a lake at the selected time. `legal` = legalStatus(...) for line fishing (zones such as Lake Clifton). */
export function lakeHTML({ lake, lat, lng, hours, t, legal = null, moon = '' }) {
  const now = Date.now();
  const h = hourAt(hours, t), c = lakeCondition(h);
  const sun = sunOf(lat, lng, t);
  const kind = lake.salt ? 'Salt lake' : /reservoir|dam/i.test(lake.kind + ' ' + lake.name) ? 'Dam / reservoir' : 'Lake';
  const strip = (hours || []).filter(x => x.t >= Math.floor(now / HOUR) * HOUR && x.t < now + 48 * HOUR).map(x => {
    const k = lakeCondition(x), sel = x.t <= t && x.t + HOUR > t;
    const s = sunOf(lat, lng, x.t), night = s && (x.t + HOUR <= s.rise || x.t >= s.set);
    const cls = k.cls === 'blocked' ? 'blk-safety' : night ? 'blk-dark' : k.cls === 'poor' ? 'poor' : k.cls;
    const hr = +new Date(x.t + 8 * HOUR).toISOString().slice(11, 13);
    const label = hr === 0 ? dayName(x.t).slice(0, 3) : hr % 6 === 0 ? fmtHour(x.t).replace(':00', '') : '';
    return `<button class="hs-c hs-${cls}${sel ? ' sel' : ''}${hr === 0 ? ' day' : ''}" data-t="${x.t}" title="${esc(`${dayName(x.t)} ${fmtHour(x.t)} — ${k.label}${x.wind != null ? `, wind ${Math.round(x.wind)} km/h` : ''}`)}"><i></i><span>${label}</span></button>`;
  }).join('');
  const calm = hours ? calmWindows(hours, lat, lng, now) : [];
  const banned = legal && legal.allow && legal.allow.shore === false;
  return `
    <div class="verdict v-${banned ? 'blocked' : c.cls}"><strong>${banned ? '⛔ No fishing here' : `${c.icon} ${esc(c.label)}`}</strong>
      <br><span class="small">${banned ? esc(legal.why?.shore || legal.text || '') : esc(c.why)}</span></div>
    <p class="small muted" style="margin:4px 0">💧 ${esc(kind)}${lake.ha ? ` · about ${lake.ha >= 100 ? Math.round(lake.ha / 100) + ' km²' : Math.round(lake.ha) + ' ha'}` : ''} — freshwater card: weather and rules only. The fishing score is for the sea and estuaries, so lakes don't get one.</p>
    <table class="glance"><tbody>
      <tr><th>💨 Wind</th><td>${h?.wind != null ? `${fmtWind(h.wind)}${h.dir != null ? ` from the ${degToCompass(h.dir)}` : ''}${h.gust != null ? `, gusts ${fmtWind(h.gust)}` : ''}` : '—'}</td></tr>
      <tr><th>🌧 Rain</th><td>${h?.rain != null ? `${h.rain.toFixed(1)} mm this hour${h.rainP != null ? ` (${h.rainP}% chance)` : ''}` : '—'}</td></tr>
      <tr><th>🌡 Air</th><td>${h?.temp != null ? fmtTemp(h.temp) : '—'}${h?.cloud != null ? ` · ${h.cloud}% cloud` : ''}</td></tr>
      <tr><th>🌅 Sun</th><td>${sun ? `up ${fmtClock(sun.rise)} · down ${fmtClock(sun.set)}` : '—'}${moon ? ` · 🌙 ${esc(moon)}` : ''}</td></tr>
    </tbody></table>
    ${strip ? `<div class="hstrip" role="group" aria-label="Next 48 hours — tap an hour"><div class="hs-row">${strip}</div>
      <div class="hs-key small muted"><i class="hs-good"></i>calm <i class="hs-fair"></i>breezy <i class="hs-poor"></i>windy <i class="hs-blk-safety"></i>storms <i class="hs-blk-dark"></i>dark · tap an hour</div></div>` : ''}
    <h3 class="sheet-h3">Calmest daylight times (next 7 days)</h3>
    ${calm.length ? `<ul class="small">${calm.slice(0, 7).map(w => `<li><button class="linklike" data-t="${w.start}">${esc(dayName(w.start))} ${esc(fmtHour(w.start))}–${esc(fmtHour(w.end + HOUR))}</button> · wind under ${Math.max(1, Math.round(w.maxWind))} km/h</li>`).join('')}</ul>
      <p class="small muted">Days 4–7 are a rough guide.</p>` : `<p class="small muted">${hours ? 'No calm (under 12 km/h), dry daylight stretch of 2 hours or more in the next 7 days.' : 'Forecast not loaded.'}</p>`}
    <h3 class="sheet-h3">Freshwater rules</h3>
    <ul class="small rules-list">
      ${banned ? `<li>⛔ ${esc(legal.why?.shore || '')}</li>` : ''}
      <li>✗ <b>Spearfishing:</b> all WA inland waters (rivers, dams, lakes) are closed to spearfishing.</li>
      ${lat < -29 ? '<li>🎫 <b>Licence:</b> a south-west freshwater angling licence is required for all freshwater angling south of Greenough (29°S) and above the tidal influence, including all lakes, dams, rivers and their tributaries. Under-16s don\'t need one. Marron need a separate licence and have their own season and rules.</li>' : ''}
      <li>⚠ Councils, DBCA and Water Corporation can close a lake or dam to fishing, boating or swimming (wildlife areas, drinking-water reservoirs) — these local rules aren't in the app, so read the signs.</li>
      ${lake.salt ? '<li>ⓘ Mapped as a salt lake.</li>' : ''}
    </ul>
    <p class="small muted">Sources: DPIRD recreational fishing guide 2026 (spearfishing), DPIRD south-west freshwater angling guide (licence). Weather: Open-Meteo. Lake outline: OpenStreetMap.</p>`;
}
