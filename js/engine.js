// Ties data + scoring together for a location/activity.
import { scoreHour, band, explain } from './scoring/score.js';
import { checkBlocks } from './scoring/blocks.js';
import { computeConfidence } from './scoring/confidence.js';
import { bestWindow } from './scoring/window.js';
import { dayKey } from './units.js';
import { exposureOf } from './scoring/geo.js';

const HOUR = 3600 * 1000;

function sunFor(loc, t, sunFn) {
  if (!sunFn) return null;
  const [lng, lat] = loc.geometry.coordinates;
  // Use local (Perth) noon of that day so results don't depend on the device's time zone.
  const times = sunFn(new Date(`${dayKey(t)}T12:00:00+08:00`), lat, lng);
  return { sunrise: +times.sunrise, sunset: +times.sunset };
}


// Prior-hours context for the visibility estimate (swell over last 24 h, rain over 48 h, onshore wind 12 h).
// One pass per hour with plain loops (no slicing), and cached per forecast + exposure: spots that share a coast
// point and face the same way reuse it. (Was the biggest cost when a map area was scored for the first time.)
const visCache = new WeakMap();
export function addVisibilityContext(hours, loc) {
  const ex = loc.exposure || {};
  const ek = JSON.stringify([ex.onshore_dirs, ex.sheltered_dirs]);
  let byExp = visCache.get(hours);
  if (!byExp) visCache.set(hours, byExp = new Map());
  let ctx = byExp.get(ek);
  if (!ctx) {
    const n = hours.length;
    const wave = new Float64Array(n), hasWave = new Uint8Array(n), hasDir = new Uint8Array(n), onDir = new Uint8Array(n);
    const rain = new Float64Array(n), hasRain = new Uint8Array(n), onWind = new Float64Array(n), hasOnWind = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const x = hours[i], w = x.wave_height ?? x.swell_height, d = x.wave_direction ?? x.swell_direction;
      if (w != null) { wave[i] = w; hasWave[i] = 1; }
      if (d != null) { hasDir[i] = 1; onDir[i] = exposureOf(d, loc.exposure) === 'onshore' ? 1 : 0; }
      if (x.precipitation != null) { rain[i] = x.precipitation; hasRain[i] = 1; }
      if (x.wind_speed != null && exposureOf(x.wind_direction, loc.exposure) === 'onshore') { onWind[i] = x.wind_speed; hasOnWind[i] = 1; }
    }
    ctx = new Array(n);
    for (let i = 0; i < n; i++) {
      let wN = 0, wMax = -Infinity, dN = 0, dOn = 0, rN = 0, rSum = 0, oN = 0, oSum = 0, w48 = -Infinity;
      for (let j = Math.max(0, i - 24); j <= i; j++) { if (hasWave[j]) { wN++; if (wave[j] > wMax) wMax = wave[j]; } if (hasDir[j]) { dN++; dOn += onDir[j]; } }
      for (let j = Math.max(0, i - 48); j < Math.max(0, i - 24); j++) if (hasWave[j] && wave[j] > w48) w48 = wave[j];   // swell 24–48 h ago still stirs things up (75 %)
      for (let j = Math.max(0, i - 48); j <= i; j++) if (hasRain[j]) { rN++; rSum += rain[j]; }
      for (let j = Math.max(0, i - 12); j <= i; j++) if (hasOnWind[j]) { oN++; oSum += onWind[j]; }
      ctx[i] = {
        maxWave24: wN >= 6 ? Math.max(wMax, w48 > -Infinity ? 0.75 * w48 : -Infinity) : null,
        onshoreShare: dN ? dOn / dN : 0,
        rain48: rN >= 12 ? rSum : null,
        onshoreWind12: oN ? oSum / oN : 0
      };
    }
    byExp.set(ek, ctx);
  }
  for (let i = 0; i < hours.length; i++) hours[i].vis_ctx = ctx[i];
}

/**
 * ctx: { thresholds, rules, zones, staleSources, sunFn, now, species }
 */
// Why something is blocked, most serious first: 'legal' (not allowed), 'safety' (not safe), 'dark' (night, spear)
export function blockKindOf(blocks) {
  if (!blocks?.length) return null;
  if (blocks.some(b => b.kind === 'legal')) return 'legal';
  if (blocks.some(b => b.kind === 'safety')) return 'safety';
  return 'dark';
}

const cautionRank = c => /^Danger/.test(c.reason) ? -1 : /zone|Marine park/i.test(c.reason) ? 0 : /^BOM/.test(c.reason) ? 1 : 2;

export function evaluate(loc, hours, activity, ctx = {}) {
  const now = ctx.now ?? Date.now();
  if (!loc.activities.includes(activity)) return { applicable: false, activity };
  if (!hours || !hours.length) {
    return { applicable: true, noData: true, band: 'unknown', score: null, confidence: { level: 'low', reasons: ['No forecast data loaded'] } };
  }
  if (loc.estuary) hours = hours.map(h => ({ ...h, wave_height: null, swell_height: null, wave_period: null, swell_period: null, wind_wave_height: null, sheltered: true }));
  const legalUnchecked = !ctx.zones?.loaded;
  // rules that can't be confirmed (zone map not loaded, park zones not mapped, edge of a traced zone): never 'Good to go'
  const lsNow = legalUnchecked ? null : ctx.legalFn?.(loc, activity);
  const legalNote = legalUnchecked ? 'Marine park zones not loaded — can\'t confirm fishing is allowed here'
    : lsNow?.unverified ? `Check the zone map before fishing: ${lsNow.text}`
    : lsNow?.danger ? `Danger: ${lsNow.text.replace(/\.\s*$/, "")}` : null;   // e.g. Penguin Island sandbar (drownings)
  // BOM's Coastal Waters Forecast (the forecasters' text forecast for this coastal zone) gives a wind range per part
  // of the day. Where the model is clearly below the LOWER end of BOM's range for that hour, use BOM's lower end.
  // Only ever raises; each hour uses only BOM's wind for that hour (an afternoon increase never touches the morning),
  // and never when the wind blows off the land at this spot.
  if (ctx.bomFloorFn && !loc.estuary) {
    hours = hours.map(h => {
      if (h.t < now - HOUR || h.wind_speed == null) return h;
      const b = ctx.bomFloorFn(loc, h.t);
      if (!b || b.lo == null || h.wind_speed >= b.lo - 2) return h;
      // BOM's range is for the open coastal waters. Wind blowing off the land (e.g. the early-morning easterly on the
      // west coast) is lighter at the shore, so only onshore / along-shore wind (the sea breeze) is raised.
      if (exposureOf(h.wind_direction, loc.exposure) === 'sheltered') return h;
      // at most double the model: fixes a sea breeze the model has too weak, but can't turn a calm dawn into a fresh wind
      const w = Math.min(b.lo, h.wind_speed * 2);
      if (w < h.wind_speed + 2) return h;
      const gust = h.wind_gust == null ? null : Math.max(h.wind_gust, Math.min(h.wind_gust * w / Math.max(h.wind_speed, 1), w * 1.4));
      return { ...h, wind_speed: w, wind_gust: gust, bomFloor: { ...b, model: h.wind_speed, modelGust: h.wind_gust, used: w } };
    });
  }
  // Forecast wind is often too low near the coast. If a BOM station close by is MEASURING clearly stronger wind
  // right now, use the measured value for the current hour (only ever raises the wind — never makes it look calmer).
  const meas = ctx.measuredFn?.(loc);
  let measNote = null;
  if (meas && meas.wind_kmh != null) {
    const i = hours.findIndex(h => h.t <= now && h.t + HOUR > now);
    const h = hours[i];
    if (h && h.wind_speed != null && meas.wind_kmh > h.wind_speed * 1.4 && meas.wind_kmh - h.wind_speed >= 8) {
      hours = hours.slice();
      hours[i] = { ...h, wind_speed: meas.wind_kmh, wind_gust: Math.max(h.wind_gust ?? 0, meas.gust_kmh ?? meas.wind_kmh), measuredWind: meas, forecastWind: h.wind_speed, forecastGust: h.wind_gust,
        types: { ...(h.types || {}), wind_speed: 'measured', wind_gust: 'measured' } };
      measNote = `Windier than forecast: ${meas.site} is measuring ${Math.round(meas.wind_kmh)} km/h${meas.gust_kmh != null ? ` (gusts ${Math.round(meas.gust_kmh)})` : ''} right now, forecast said ${Math.round(h.wind_speed)} km/h`;
    }
  }
  // Same idea for waves: a DoT wave buoy within 50 km measuring clearly bigger seas than the model forecast AT THE BUOY
  // (reading under 3 h old) raises the wave forecast here by that ratio for the next few hours (never lowers it).
  const mw = ctx.measuredWavesFn?.(loc);
  let waveNote = null;
  if (mw && mw.hs != null && mw.fc_hs > 0 && now - mw.time < 3 * HOUR && mw.hs >= mw.fc_hs * 1.25 && mw.hs - mw.fc_hs >= 0.3) {
    const k = Math.min(2, mw.hs / mw.fc_hs);
    const up = v => v == null ? v : Math.round(v * k * 100) / 100;
    let changed = false;
    hours = hours.map(h => {
      if (h.t + HOUR <= now || h.t >= now + 3 * HOUR || (h.wave_height == null && h.swell_height == null)) return h;
      changed = true;
      return { ...h, wave_height: up(h.wave_height), swell_height: up(h.swell_height), measuredWaves: mw, forecastWave: h.wave_height ?? h.swell_height,
        types: { ...(h.types || {}), wave_height: 'measured', swell_height: 'measured' } };
    });
    if (changed) waveNote = `Bigger waves than forecast: the ${mw.site} buoy measured ${mw.hs.toFixed(1)} m at ${new Date(mw.time).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' })}, `
      + `the forecast there was ${mw.fc_hs.toFixed(1)} m — waves here raised ×${k.toFixed(1)} for the next few hours`;
  }
  addVisibilityContext(hours, loc);   // spear score + species targets (squid needs clear water)
  const sunCache = new Map();
  // Faster start (Chloe, 15 Dec): hours before the start of yesterday (Perth) are kept for the tide and live-vs-
  // forecast charts but not scored: nothing shows a score that old, and the forecast holds 2 past days
  const oldBefore = Math.floor((now + 8 * HOUR) / (24 * HOUR)) * 24 * HOUR - 8 * HOUR - 24 * HOUR;
  const hourly = hours.map(h => {
    if (h.t < oldBefore && !ctx.fullHistory) return { t: h.t, hour: h, result: null, score: null, blocks: [], cautions: [], blocked: false, blockKind: null, old: true };
    const dk = dayKey(h.t);
    if (!sunCache.has(dk)) sunCache.set(dk, sunFor(loc, h.t, ctx.sunFn));
    const sun = sunCache.get(dk);
    if (sun) h.light = (Math.abs(h.t + 1800e3 - sun.sunrise) <= 5400e3 || Math.abs(h.t + 1800e3 - sun.sunset) <= 5400e3) ? 'twilight' : (h.t > sun.sunrise && h.t < sun.sunset ? 'day' : 'night');
    const result = scoreHour(loc, h, activity, { species: ctx.species, seasonFn: ctx.seasonFn });
    const all = checkBlocks(loc, h, activity, { thresholds: ctx.thresholds, rules: ctx.rules, sun: sunCache.get(dk), zoneHits: ctx.zoneHits?.(loc) ?? [],
      warnings: ctx.warningsFn?.(loc, h.t) ?? [] });
    if (legalNote) all.push({ kind: 'caution', reason: legalNote });
    if (measNote && h.measuredWind) all.push({ kind: 'caution', reason: measNote, measured: true });
    if (waveNote && h.measuredWaves) all.push({ kind: 'caution', reason: waveNote, measured: true });
    const blocks = all.filter(b => b.kind !== 'caution'), cautions = blocks.some(b => b.kind === 'safety') ? [] : all.filter(b => b.kind === 'caution')
      .sort((a, b) => cautionRank(a) - cautionRank(b));
    return { t: h.t, hour: h, result, score: result.score, blocks, cautions, blocked: blocks.length > 0, blockKind: blockKindOf(blocks) };
  });

  const window24 = hourly.filter(h => h.t >= now - HOUR && h.t < now + 24 * HOUR);
  const current = window24.find(h => h.t <= now && h.t + HOUR > now) ?? window24[0] ?? null;
  const best = bestWindow(hourly, { now });
  const usable = window24.filter(h => !h.blocked && h.score != null);
  const allBlocked = window24.length > 0 && window24.every(h => h.blocked);
  const topHour = usable.sort((a, b) => b.score - a.score)[0] ?? null;

  const conf = computeConfidence((topHour ?? current)?.result ?? { missing: [] }, activity, loc, { staleSources: ctx.staleSources ?? 0, legalUnchecked });

  // 7-day outlook: best non-blocked daylight-ish score per day
  const days = new Map();
  for (const h of hourly) {
    if (h.t < now - HOUR) continue;
    const k = dayKey(h.t);
    const d = days.get(k) ?? { day: k, t: h.t, best: null, blockedHours: 0, hours: 0, bestHour: null };
    d.hours++;
    if (h.blocked) d.blockedHours++;
    else if (h.score != null && (d.best == null || h.score > d.best)) { d.best = h.score; d.bestHour = h.t; }
    days.set(k, d);
  }

  const headline = allBlocked ? 'blocked' : best ? band(best.score) : topHour ? band(topHour.score) : 'unknown';
  return {
    applicable: true,
    hourly, current, best,
    score: allBlocked ? null : best?.score ?? topHour?.score ?? null,
    band: headline,
    blocked: allBlocked,
    blockKind: allBlocked ? blockKindOf(window24.flatMap(h => h.blocks)) : null,
    // Most informative reasons first: the generic night-time spear rule goes last.
    blockReasons: allBlocked ? [...new Set(window24.flatMap(h => h.blocks.map(b => b.reason)))]
      .sort((a, b) => /daylight/.test(a) - /daylight/.test(b)) : [],
    currentBlocks: current?.blocks ?? [],
    confidence: conf,
    explanation: (topHour ?? current) ? explain((topHour ?? current).result, activity) : '',
    daily: [...days.values()].slice(0, 7),
    legalUnchecked
  };
}
