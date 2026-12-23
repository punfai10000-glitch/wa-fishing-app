// "Conditions summary" on the spot card (Chloe, 20 Dec): in plain words, why the chosen hour is a good or bad time for
// fishing AND for spearfishing, and how each of swell/waves, wind, tide, water temperature (and visibility, light) helps or
// hurts the score and safety. Uses the same scoring and safety checks as the rest of the app, for both activities.
import { scoreHour, band, effectiveWave } from './scoring/score.js';
import { exposureOf, degToCompass } from './scoring/geo.js';
import { checkBlocks } from './scoring/blocks.js';
import { state } from './app.js';
import { esc } from './ui.js';

const ACTS = [['shore', 'Fishing'], ['spear', 'Spearfishing']];
const effect = s => s == null ? ['unk', 'no data'] : s >= 70 ? ['up', 'helps'] : s >= 40 ? ['mid', 'so-so'] : ['down', 'hurts'];
const r1 = x => Math.round(x * 10) / 10;

// one plain sentence per factor: what it is, and what it means for each activity
function wavesText(h, loc) {
  const ew = effectiveWave(h, loc);
  if (!ew) return null;
  const at = r1(ew.height), per = ew.period != null ? Math.round(ew.period) : null;
  const shelter = ew.exposure === 'sheltered' ? ' — this spot is sheltered from that direction' : ew.exposure === 'cross' ? ' — side-on to this spot' : ew.exposure === 'onshore' ? ' — straight onto this spot' : '';
  const feel = at < 0.3 ? 'flat' : at < 0.6 ? 'small' : at < 1.2 ? 'moderate' : at < 2 ? 'big' : 'very big';
  return `${r1(ew.raw)} m${per ? ` every ${per} s` : ''}${shelter}; about ${at} m reaches the shore (${feel}).` +
    (per && per >= 12 ? ' Long-period swell surges harder than it looks.' : '') +
    ` Spearfishing wants under ~0.5 m (clearer water, safer entry and exit); line fishing copes with up to ~1–1.5 m${loc.type === 'rock_platform' ? ', but rocks get dangerous much sooner' : ''}.`;
}
function windText(h, loc) {
  if (h.wind_speed == null) return null;
  const s = Math.round(h.wind_speed), g = h.wind_gust != null ? Math.round(h.wind_gust) : null;
  const feel = s < 10 ? 'light' : s < 20 ? 'moderate' : s < 30 ? 'fresh' : 'strong';
  const exp = exposureOf(h.wind_direction, loc.exposure), from = degToCompass(h.wind_direction);
  const here = exp === 'onshore' ? 'onshore here — brings chop, weed and dirty water' : exp === 'sheltered' ? 'offshore/sheltered here — cleaner, calmer water' + (s >= 20 ? ', but it can blow you or your float out to sea' : '') : exp === 'cross' ? 'side-on here — some chop and drift' : '';
  return `${from ? `From ${from}, ` : ''}${s} km/h${g ? `, gusts ${g}` : ''} (${feel})${here ? `; ${here}` : ''}. Over ~20 km/h casting gets hard; over ~15 km/h onshore, snorkelling gets choppy and murky.`;
}
function tideText(h) {
  if (h.tide_rate == null) return null;
  const r = h.tide_rate, trend = r > 0.005 ? 'rising' : r < -0.005 ? 'falling' : 'slack (turning)';
  const cm = Math.abs(r * 100).toFixed(1);
  return `${trend[0].toUpperCase() + trend.slice(1)}${trend.startsWith('slack') ? '' : ` (${cm} cm an hour)`}. ${trend.startsWith('slack') ? 'Slack water is a quieter bite, but the easiest, calmest time to dive.' : 'A moving tide usually switches fish on (a small effect in WA, where tides are small).'} Low tide exposes reef platforms for walking; high tide gives more water over the reef for diving.`;
}
function sstText(h) {
  if (h.sst == null) return null;
  const t = r1(h.sst);
  return `${t} °C. ${t < 17 ? 'Cold — a 5–7 mm wetsuit for diving; fish can be sluggish.' : t < 20 ? 'Cool — a 3–5 mm wetsuit; normal for Perth.' : t <= 24 ? 'Comfortable for diving; most inshore fish active.' : 'Warm — pelagics and tropical visitors more likely.'} Water temperature only counts in the spearfishing score.`;
}
function visText(h, f) {
  if (!f) return null;
  const d = f.detail.replace(/ \(estimate.*$/, ''); return `${d[0].toUpperCase() + d.slice(1)} — an estimate from swell, wind and rain, not measured. It matters most for spearfishing.`;
}
function lightText(h) {
  if (!h.light) return null;
  return h.light === 'twilight' ? 'Dawn/dusk — the best feeding time for most inshore fish.' : h.light === 'night' ? 'Night — some fish (mulloway, squid) bite well; no spearfishing at night.' : 'Daytime — slower for most fish, but best light for diving.';
}

export function conditionSummary(loc, hr) {
  const h = hr?.hour;
  if (!h) return '<p class="small muted">No forecast for this hour.</p>';
  const ctx = { thresholds: state.data?.thresholds || [], rules: state.data?.rules || [] };
  const res = {}, safety = {};
  for (const [a] of ACTS) {
    res[a] = scoreHour(loc, h, a);
    const bl = checkBlocks(loc, h, a, ctx);
    const unsafe = bl.find(b => b.kind === 'safety'), care = bl.find(b => b.kind === 'caution');
    safety[a] = unsafe ? ['down', `Not safe: ${unsafe.reason}`] : care ? ['mid', `Take care: ${care.reason}`] : ['up', 'Within the safety limits used by the app'];
    if (a === 'spear' && loc.estuary) safety[a] = ['down', 'Spearfishing is banned in rivers and estuaries'];
    if (a === 'spear' && h.light === 'night') safety[a] = ['down', 'Too dark to spearfish'];
  }
  const fac = (a, id) => res[a]?.factors?.find(f => f.id === id);
  const rows = [
    ['Swell & waves', 'waves', wavesText(h, loc)],
    ['Wind', 'wind', windText(h, loc)],
    ['Tide', 'tide', tideText(h)],
    ['Water temp', 'sst', sstText(h)],
    ['Visibility', 'visibility', visText(h, fac('spear', 'visibility'))],
    ['Light', 'light', lightText(h)]
  ].filter(r => r[2]);
  const pill = (a, id) => {
    const f = fac(a, id);
    if (!f) return '<span class="cs-eff na">—</span>';
    const [k, w] = effect(f.score);
    return `<span class="cs-eff ${k}">${w}</span>`;
  };
  // headline: per activity, the score band plus the two factors pulling it down most (or up most)
  const head = ACTS.map(([a, label]) => {
    const r = res[a], sc = r?.score != null ? Math.round(r.score) : null, b = sc == null ? 'unknown' : band(sc);
    const known = (r?.factors || []).filter(f => f.score != null && !['season', 'terrain', 'access'].includes(f.id));
    const bad = known.filter(f => f.score < 40).sort((x, y) => x.score - y.score).slice(0, 2).map(f => f.label.toLowerCase());
    const good = known.filter(f => f.score >= 70).sort((x, y) => y.score - x.score).slice(0, 2).map(f => f.label.toLowerCase());
    const why = safety[a][0] === 'down' ? safety[a][1] : bad.length ? `held back by ${bad.join(' and ')}` : good.length ? `helped by ${good.join(' and ')}` : 'nothing stands out';
    const word = safety[a][0] === 'down' ? 'No' : b === 'good' ? 'Good time' : b === 'fair' ? 'OK time' : b === 'poor' ? 'Poor time' : 'Unknown';
    return `<li><b>${label}:</b> <span class="cs-word ${safety[a][0] === 'down' ? 'down' : b}">${word}${sc != null && safety[a][0] !== 'down' ? ` (${sc}/100)` : ''}</span> — ${esc(why.replace(/\.$/, ""))}.</li>`;
  }).join('');
  return `<ul class="cs-head">${head}</ul>
    <details class="cs-more"><summary>How swell, wind, tide and water temp affect it ›</summary>
    <table class="cs-tab"><thead><tr><th></th><th>Fishing</th><th>Spear</th></tr></thead><tbody>
    ${rows.map(([label, id, text]) => `<tr><th scope="row">${label}</th><td>${pill('shore', id)}</td><td>${pill('spear', id)}</td></tr>
      <tr class="cs-txt"><td colspan="3">${esc(text)}</td></tr>`).join('')}
    <tr><th scope="row">Safety</th><td><span class="cs-eff ${safety.shore[0]}">${safety.shore[0] === 'up' ? 'ok' : safety.shore[0] === 'mid' ? 'care' : 'no'}</span></td><td><span class="cs-eff ${safety.spear[0]}">${safety.spear[0] === 'up' ? 'ok' : safety.spear[0] === 'mid' ? 'care' : 'no'}</span></td></tr>
    <tr class="cs-txt"><td colspan="3">Fishing: ${esc(safety.shore[1].replace(/\.$/, ""))}. Spear: ${esc(safety.spear[1].replace(/\.$/, ""))}.</td></tr>
    </tbody></table></details>
    <p class="small muted">Scores rate conditions only (forecast models, not measured at this spot). "Helps / hurts" shows how each one moves the score. Always check on site.</p>`;
}
