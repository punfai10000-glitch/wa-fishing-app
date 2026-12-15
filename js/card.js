// The top of every place card, the same everywhere: one big answer, three facts, the main buttons.
// Everything else goes in folded sections underneath (cardSection), so the answer is never more than a glance away.
import { esc } from './ui.js';
import { icon } from './icons.js';
import { fmtHeight, fmtClock, fmtDateTime } from './units.js';
import { degToCompass, exposureOf } from './scoring/geo.js';

const HOUR = 3600e3;
const WORD = { go: 'Good', ok: 'OK', poor: 'Poor', care: 'Take care', unsafe: 'Not safe', dark: 'Too dark', legal: 'Not allowed', unknown: 'Unknown', na: 'Not rated' };

/** v = verdict(); score = the conditions score or null; why = one sentence */
export function verdictBlock(v, score) {
  const showNum = score != null && ['go', 'ok', 'poor', 'care'].includes(v.cls);
  const text = (v.text || '').replace(/\s+/g, ' ').trim();
  return `<div class="cd-verdict cv-${v.cls}" role="status">
    ${showNum ? `<b class="cd-num">${score}</b>` : `<span class="cd-mark">${v.cls === 'legal' ? icon('x') : v.cls === 'unsafe' ? icon('alert') : v.cls === 'dark' ? icon('clock') : icon('info')}</span>`}
    <div class="cd-vt"><span class="cd-word">${esc(WORD[v.cls] || v.title)}</span><span class="cd-why">${esc(text || v.title)}</span>${v.next ? `<span class="cd-next">${v.next}</span>` : ''}</div>
  </div>`;
}

/** three facts: wind, waves, tide (h = forecast hour row, turns = [{t, high}]) */
export function factsRow(h, loc, turns, t) {
  if (!h) return '';
  const sp = h.wind_speed, exp = exposureOf(h.wind_direction, loc.exposure);
  const strength = sp == null ? '—' : sp < 10 ? 'Light' : sp < 20 ? 'Moderate' : sp < 30 ? 'Fresh' : 'Strong';
  const wSub = sp == null ? 'No forecast' : `${Math.round(sp)} km/h ${degToCompass(h.wind_direction) || ''}${exp === 'sheltered' ? ' · off the land' : exp === 'onshore' ? ' · onshore' : ''}`;
  const wh = h.wave_height ?? h.swell_height, per = h.wave_period ?? h.swell_period;
  const waves = loc.estuary ? ['Sheltered', 'No ocean swell'] : wh == null ? ['—', 'No forecast'] : [fmtHeight(wh), per != null ? `every ${Math.round(per)} s` : 'height'];
  const rate = h.tide_rate, dir = rate == null ? '—' : rate > 0.012 ? 'Rising' : rate < -0.012 ? 'Falling' : 'Slack';
  const nx = (turns || [])[0], day = x => new Date(x + 8 * HOUR).getUTCDate() === new Date(t + 8 * HOUR).getUTCDate() ? '' : 'tmrw ';
  const tide = [dir, nx ? `${nx.high ? 'High' : 'Low'} ${day(nx.t)}${fmtClock(nx.t)}` : 'Tide model'];
  const f = (ic, k, v, s) => `<div class="cd-fact"><span class="cd-fk">${icon(ic)}${k}</span><b>${v}</b><span class="cd-fs">${s}</span></div>`;
  return `<div class="cd-facts">${f('wind', 'Wind', strength, esc(wSub))}${f('waves', 'Waves', esc(waves[0]), esc(waves[1]))}${f('tide', 'Tide', dir, esc(tide[1]))}</div>`;
}

/** small line above the answer: where · what · when, with hour steps */
export function cardMeta(parts, t, best) {
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  // Chloe, 15 Dec: make it obvious which hour everything on the card is for. A clear strip: "Right now" or, for any
  // other time, the day and hour in full with "not now" so a later forecast isn't read as the current conditions.
  const full = new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Perth', weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const when = t === now ? `Right now · ${fmtClock(Date.now())}` : full;
  return `<div class="cd-meta"><span class="cd-where">${parts.filter(Boolean).map(esc).join(' · ')}</span></div>
    <div class="cd-timebar${t === now ? '' : ' later'}" role="note">${icon('clock')}<span class="cd-tb-txt">Everything below is for <b>${esc(when)}</b>${t === now ? '' : ' <span class="cd-tb-not">(not now)</span>'}</span></div>
    <div class="cd-meta cd-meta-t">
    <span class="cd-when">
      <button class="t-btn" data-tstep="-1" ${t <= now ? 'disabled' : ''} aria-label="One hour earlier">‹</button><button class="t-btn" data-tstep="1" aria-label="One hour later">›</button>${t !== now ? '<button class="t-btn" data-tstep="now">Now</button>' : ''}${best && !(t >= best.start && t < best.end) ? `<button class="t-btn best" data-tjump="${best.start}">${icon('star')}Best</button>` : ''}</span></div>`;
}

export function cardActions(btns) {
  return `<div class="cd-acts">${btns.filter(Boolean).join('')}</div>`;
}
export const actBtn = (ic, label, attrs = '', primary = false) => `<button class="cd-btn${primary ? ' primary' : ''}" ${attrs}>${icon(ic)}<span>${label}</span></button>`;

/** folded section */
export function cardSection(ic, title, body, { open = false, id = '' } = {}) {
  return `<details class="cd-sec"${id ? ` id="${id}"` : ''}${open ? ' open' : ''}><summary>${icon(ic)}<span>${title}</span>${icon('chevron', 'cd-chev')}</summary><div class="cd-body">${body}</div></details>`;
}
