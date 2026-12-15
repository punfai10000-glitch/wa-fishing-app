// Hard safety and legal blocks (spec: stage-6 §5.4). Any block overrides the score.
import { effectiveWave } from './score.js';

const THUNDER_CODES = new Set([95, 96, 99]);

function metricValue(metric, hour, loc) {
  switch (metric) {
    case 'wind_gust_kmh': return hour.wind_gust;
    case 'wind_speed_kmh': return hour.wind_speed;
    case 'onshore_wave_m': {
      const ew = effectiveWave(hour, loc);
      return ew ? ew.height : null;
    }
    // Rocks & long-period checks: full height, NOT reduced for side-on/sheltered direction (waves wrap around)
    case 'wave_m_any_dir': {
      const h = hour.wave_height ?? hour.swell_height;
      return h == null ? null : h;
    }
    // 1 when the wave forecast is missing for an ocean spot (unknown = unsafe on rocks / for diving)
    case 'current_kmh': return hour.current_speed ?? null;
    case 'wave_missing':
      return loc.estuary || hour.sheltered ? null : ((hour.wave_height ?? hour.swell_height) == null ? 1 : 0);
    default: return null;
  }
}

function thresholdApplies(th, loc, activity) {
  if (th.applies_to.activity !== activity) return false;
  const types = th.applies_to.types;
  return types === '*' || (Array.isArray(types) && types.includes(loc.type));
}

/**
 * ctx: { thresholds, rules, zones, sun: {sunrise, sunset} (ms), warnings: [] }
 * returns [{ kind: 'safety'|'legal', reason }]
 */
export function checkBlocks(loc, hour, activity, ctx = {}) {
  const out = [];

  // Legal: sanctuary/prohibited zones (only when zone data is loaded)
  const hits = ctx.zoneHits || [];
  const permitted = hits.some(z => (z.permits || []).includes(activity));
  for (const z of hits) {
    if (z.zone_type === 'sanctuary' || (z.prohibits?.includes(activity) && !permitted)) {
      out.push({ kind: 'legal', reason: `${z.name} — ${z.note || (activity === 'spear' ? 'spearfishing' : 'fishing') + ' not permitted.'}` });
    }
  }

  // Legal: places open to the public in daylight only (e.g. Garden Island — Defence land)
  const sun = ctx.sun;
  for (const z of hits) {
    if (z.daylight_only && sun && (hour.t + 3600e3 <= sun.sunrise || hour.t >= sun.sunset))
      out.push({ kind: 'legal', reason: `${z.name} — open to the public in daylight only. Visitors must leave before dark.` });
  }

  // Legal: spearfishing is prohibited in all inland waters, creeks, estuaries and rivers (DPIRD)
  if (loc.estuary && activity === 'spear') out.push({ kind: 'legal', reason: 'Spearfishing is banned in WA rivers, estuaries, creeks and inland waters.' });

  // Legal: active closures from rules
  const now = hour.t;
  for (const r of (ctx.rules || [])) {
    if (!r.blocks) continue;
    if (!(loc.restrictions || []).includes(r.id)) continue;
    const from = r.effective_from ? Date.parse(r.effective_from) : -Infinity;
    const to = r.effective_to ? Date.parse(r.effective_to) : Infinity;
    if (now >= from && now <= to) out.push({ kind: 'legal', reason: r.summary });
  }

  // Safety thresholds (location type + activity specific; strictest wins)
  for (const th of (ctx.thresholds || [])) {
    if (!thresholdApplies(th, loc, activity)) continue;
    if (th.min_period_s != null) {
      const per = hour.wave_period ?? hour.swell_period;
      if (per == null || per < th.min_period_s) continue;
    }
    if (loc.estuary && th.metric !== 'wind_gust_kmh' && th.metric !== 'wind_speed_kmh') continue;
    const v = metricValue(th.metric, hour, loc);
    // near the limit: allowed, but "take care"
    if (v != null && th.caution != null && v > th.caution && v <= th.max && th.metric !== 'wave_missing') {
      const what = { onshore_wave_m: 'Swell reaching the spot', wave_m_any_dir: 'Waves', wind_speed_kmh: 'Wind', wind_gust_kmh: 'Gusts', current_kmh: 'Current' }[th.metric] || 'Conditions';
      const unit = th.metric.endsWith('_m') ? 'm' : 'km/h';
      out.push({ kind: 'caution', reason: `${what} ${v.toFixed(1)} ${unit}${th.min_period_s ? ` (long ${Math.round(hour.wave_period ?? hour.swell_period)} s swell)` : ''} — close to the ${th.max} ${unit} limit` });
    }
    if (v != null && v > th.max) {
      if (th.metric === 'wave_missing') { out.push({ kind: 'safety', reason: `${th.rationale}.` }); continue; }
      const unit = th.metric.includes('_m') && !th.metric.includes('kmh') ? 'm' : 'km/h';
      const per = th.min_period_s != null ? ` at ${Math.round(hour.wave_period ?? hour.swell_period)} s` : '';
      out.push({ kind: 'safety', reason: `${th.rationale} (${v.toFixed(1)} ${unit}${per}; limit ${th.max} ${unit}).` });
    }
  }

  // Calm-looking surge on rocks and reefs (Chloe's field reports, Penguin Island west side, 12 Dec 2026): about 1 m of
  // swell every 10-11 s with a glassy surface knocked sitting people over at the platform edge. The long-period checks
  // above only start at 13-14 s, so say it here as a "take care".
  if (['rock_platform', 'headland', 'shore_reef'].includes(loc.type) && !loc.estuary && !hour.sheltered && !out.some(b => /long|surge/i.test(b.reason))) {
    const sw = hour.swell_height ?? hour.wave_height, per = hour.swell_period ?? hour.wave_period;
    const calm = hour.wind_wave_height != null ? hour.wind_wave_height <= 0.25 : hour.wind_speed != null && hour.wind_speed <= 15;
    if (sw != null && per != null && sw >= 0.9 && per >= 9 && calm)
      out.push({ kind: 'caution', reason: `Looks calm, but ${sw.toFixed(1)} m of swell every ${Math.round(per)} s surges hard at the rock edge — don't sit or lie in the wash` });
  }

  // Thunderstorms forecast
  if (hour.weather_code != null && THUNDER_CODES.has(hour.weather_code)) {
    out.push({ kind: 'safety', reason: 'Thunderstorm forecast in this hour.' });
  }

  // Official BOM marine wind warnings for this coastal zone that day: Gale or worse = not safe, Strong Wind = take care
  for (const w of (ctx.warnings || [])) {
    const severe = !/^Strong Wind/i.test(w.type);
    out.push({ kind: severe ? 'safety' : 'caution', reason: `BOM ${w.type} Warning for the ${w.zone}${severe ? '' : ' — pick a sheltered spot'}` });
  }

  // Spearfishing only in daylight
  if (activity === 'spear' && ctx.sun && ctx.sun.sunrise && ctx.sun.sunset) {
    if (hour.t < ctx.sun.sunrise || hour.t >= ctx.sun.sunset) {
      out.push({ kind: 'dark', reason: 'Too dark — spearfishing is only rated in daylight.' });
    }
  }

  // Dedupe identical reasons
  const seen = new Set();
  return out.filter(b => !seen.has(b.reason) && seen.add(b.reason));
}
