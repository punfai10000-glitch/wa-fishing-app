// Tide scrubber on point and spot cards (Chloe, 15 Dec: "a time bar so I can move around to check the tide level at
// that exact point"). A small tide curve for every hour the forecast has (2 days back, 7 ahead) with its own slider —
// it doesn't move the map's time. Shows the water level, rising/falling, the next high or low and, when the depth
// survey covers the point, how much water there is.
import { tideExtrema, tideTrend } from './tideturns.js';
const picked = new Map(), lastT0 = new Map();   // card id -> chosen time (kept while the card redraws)
const W = 320, H = 92, PAD = 6;
const fmtT = t => new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtHM = t => new Date(t).toLocaleTimeString('en-AU', { timeZone: 'Australia/Perth', hour: 'numeric', minute: '2-digit' });
const cm = m => `${m >= 0 ? '+' : '−'}${Math.round(Math.abs(m) * 100)} cm`;

function series(ev) { return (ev?.hourly || []).filter(h => h.hour?.sea_level != null).map(h => [h.t, h.hour.sea_level]); }
function levelAt(s, t) {
  for (let i = 1; i < s.length; i++) if (t <= s[i][0]) { const [t0, a] = s[i - 1], [t1, b] = s[i]; const f = (t - t0) / (t1 - t0); return a + (b - a) * (0.5 - Math.cos(Math.PI * f) / 2); }
  return s[s.length - 1][1];
}
const turns = s => tideExtrema(s);   // highs and lows, ignoring the model's 1–2 cm wobbles while the tide stands (js/tideturns.js)
function readout(s, t, bed, label = 'Water here') {
  const v = levelAt(s, t), tt = turns(s), next = tt.find(x => x.t > t + 20 * 60e3), prev = [...tt].reverse().find(x => x.t <= t + 20 * 60e3);
  const dir = tideTrend(s, t, levelAt);
  const near = prev && Math.abs(t - prev.t) < 60 * 60e3 ? (prev.high ? 'high tide' : 'low tide') : next && next.t - t < 45 * 60e3 ? (next.high ? 'high tide' : 'low tide') : '';
  const depth = Number.isFinite(bed) ? v - bed : null;
  const when = (x, ref) => `${fmtHM(x)}${new Date(x + 8 * 3600e3).getUTCDate() !== new Date(ref + 8 * 3600e3).getUTCDate() ? ` ${new Date(x).toLocaleDateString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short' })}` : ''}`;
  return `<span class="ts-at">Tide at <b>${fmtT(t)}</b></span>
    <span class="ts-lvl">Water level <b>${cm(v)}</b> <span class="muted">(vs average sea level)</span>${near ? ` · <b>around ${near}</b>` : ` · <b>${dir}</b>`}</span>
    ${depth != null ? `<span>${label}: <b>${depth > 0.05 ? `about ${depth < 10 ? depth.toFixed(1) : Math.round(depth)} m` : 'dry or a few cm'}</b></span>` : ''}
    ${prev || next ? `<span class="muted">${prev ? `Last ${prev.high ? 'high' : 'low'}: ${when(prev.t, t)} (${cm(prev.v)})` : ''}${prev && next ? ' · ' : ''}${next ? `Next ${next.high ? 'high' : 'low'}: ${when(next.t, t)} (${cm(next.v)})` : ''}</span>` : ''}`;
}

export function tideScrubHTML(ev, id, t0) {
  const s = series(ev);
  if (s.length < 12) return '';
  const a = s[0][0], b = s[s.length - 1][0];
  const lo = Math.min(...s.map(x => x[1])), hi = Math.max(...s.map(x => x[1])), span = Math.max(0.1, hi - lo);
  const X = t => PAD + (t - a) / (b - a) * (W - 2 * PAD), Y = v => H - 18 - (v - lo) / span * (H - 30);
  const d = s.map(([t, v], i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const now = Date.now();
  // day lines + labels at Perth midnight
  const days = [];
  for (let t = Math.ceil((a + 8 * 3600e3) / 86400e3) * 86400e3 - 8 * 3600e3; t < b; t += 86400e3)
    days.push(`<line x1="${X(t)}" x2="${X(t)}" y1="4" y2="${H - 14}" class="ts-day"/><text x="${X(t) + 3}" y="${H - 3}" class="ts-dl">${new Date(t + 12 * 3600e3).toLocaleDateString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short' })}</text>`);
  // follow the card: when the card's hour changes (‹ › Now Best or the map's time), the slider jumps to it
  if (t0 != null && lastT0.get(id) !== t0) { picked.delete(id); lastT0.set(id, t0); }
  const t = Math.min(b, Math.max(a, picked.get(id) ?? t0 ?? now));
  const step = 15 * 60e3, max = Math.round((b - a) / step);
  return `<div class="tide-scrub" data-id="${id}" data-a="${a}" data-b="${b}" data-s='${JSON.stringify(s.map(([tt, v]) => [Math.round((tt - a) / 3600e3), +v.toFixed(3)]))}'>
    <svg viewBox="0 0 ${W} ${H}" class="ts-svg" aria-hidden="true">
      <path d="${d} L${X(b)},${H - 14} L${X(a)},${H - 14} Z" class="ts-area"/><path d="${d}" class="ts-line"/>
      ${days.join('')}
      ${now > a && now < b ? `<line x1="${X(now)}" x2="${X(now)}" y1="4" y2="${H - 14}" class="ts-now"/><text x="${X(now) + 2}" y="11" class="ts-nl">now</text>` : ''}
      ${turns(s).map(x => `<circle class="ts-turn" cx="${X(x.t).toFixed(1)}" cy="${Y(x.v).toFixed(1)}" r="2.6"/><text class="ts-tl" x="${X(x.t).toFixed(1)}" y="${(x.high ? Y(x.v) - 5 : Math.min(H - 16, Y(x.v) + 10)).toFixed(1)}" text-anchor="middle">${x.high ? 'H' : 'L'}</text>`).join('')}
      <line class="ts-cur" x1="${X(t)}" x2="${X(t)}" y1="2" y2="${H - 14}"/><circle class="ts-dot" cx="${X(t)}" cy="${Y(levelAt(s, t))}" r="5"/>
    </svg>
    <input class="ts-range" type="range" min="0" max="${max}" step="1" value="${Math.round((t - a) / step)}" aria-label="Pick a time to see the tide">
    <div class="ts-read small">${readout(s, t, NaN)}</div>
  </div>`;
}

function update(w) {
  const a = +w.dataset.a, b = +w.dataset.b, s = JSON.parse(w.dataset.s).map(([h, v]) => [a + h * 3600e3, v]);
  const t = a + +w.querySelector('.ts-range').value * 15 * 60e3;
  picked.set(w.dataset.id, t);
  const lo = Math.min(...s.map(x => x[1])), hi = Math.max(...s.map(x => x[1])), span = Math.max(0.1, hi - lo);
  const x = PAD + (t - a) / (b - a) * (W - 2 * PAD), y = H - 18 - (levelAt(s, t) - lo) / span * (H - 30);
  const cur = w.querySelector('.ts-cur'); cur.setAttribute('x1', x); cur.setAttribute('x2', x);
  const dot = w.querySelector('.ts-dot'); dot.setAttribute('cx', x); dot.setAttribute('cy', y);
  w.querySelector('.ts-read').innerHTML = readout(s, t, w.dataset.bed != null ? +w.dataset.bed : NaN, w.dataset.bedLabel || 'Water here');
}
/** seabed height (m vs mean sea level, negative = under water) once the depth survey answers */
export function setTideBed(root, bed, label = null) { root?.querySelectorAll('.tide-scrub').forEach(w => { if (Number.isFinite(bed)) { w.dataset.bed = bed; if (label) w.dataset.bedLabel = label; update(w); } }); }
if (typeof document !== 'undefined') document.addEventListener('input', e => { const w = e.target.closest?.('.tide-scrub'); if (w && e.target.classList.contains('ts-range')) update(w); });
