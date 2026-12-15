import { esc } from './ui.js';
import { nearestShore } from './shore.js';
// Water depth: detailed nearshore tiles from Transport WA surveys (LiDAR / multibeam, 5 m source grids,
// pre-cut into z13 tiles by pipeline/fetch_depth.py), with Geoscience Australia's 250 m national grid as a
// coarse fallback. Values are metres relative to the survey datum: negative = below (water), positive = above.
let Z = 13;   // finest tile zoom — read from data/depth/index.json (14 = ~8 m pixels)
let index = null, indexP = null;
const tileCache = new Map();   // "x/y" -> Promise<Float32Array|null>

export function loadDepthIndex() {
  if (!indexP) indexP = fetch('data/depth/index.json').then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(j => { index = j; if (j?.z) Z = j.z; if (j) { j.set = new Set(j.tiles); j.ov = Object.fromEntries(Object.entries(j.overviews || {}).map(([z, t]) => [z, new Set(t)])); } return j; });
  return indexP;
}
export const depthMeta = () => index;

function tileXY(lat, lng, z = Z) {
  const n = 2 ** z, x = (lng + 180) / 360 * n;
  const r = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
  return { x, y };
}

export function depthTile(x, y, z = Z) {
  const k = `${x}/${y}`, ck = `${z}/${k}`;
  const has = z === Z ? index?.set?.has(k) : index?.ov?.[z]?.has(k);
  if (!has) return Promise.resolve(null);
  if (!tileCache.has(ck)) {
    tileCache.set(ck, fetch(`data/depth/${z}/${k}.png`).then(r => (r.ok ? r.blob() : null))
      .then(b => b && createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then(img => {
        if (!img) return null;
        const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, 256, 256).data, out = new Float32Array(256 * 256);
        for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] < 128 ? NaN : (d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256) - 32768;
        return out;
      }).catch(() => null));
  }
  return tileCache.get(ck);
}

// survey value at a point from the detailed tiles only (no network fallback), or NaN
async function tileValue(lat, lng) {
  const t = tileXY(lat, lng), x = Math.floor(t.x), y = Math.floor(t.y);
  const a = await depthTile(x, y);
  if (!a) return NaN;
  const px = Math.max(0, Math.min(255, Math.floor((t.x - x) * 256))), py = Math.max(0, Math.min(255, Math.floor((t.y - y) * 256)));
  return a[py * 256 + px];
}

/** Shallowest and deepest survey values within `r` metres (rings at r/3, 2r/3 and r, 8 directions each), or null.
 *  On sand bars the depth changes a lot over a few tens of metres, and bars move after the survey, so one number
 *  at the exact tap can be far off (Chloe walked the Penguin Island bar; a tap ~200 m off the survey's bar read 2 m). */
export async function depthSpread(lat, lng, r = 60) {
  await loadDepthIndex();
  const k = Math.cos(lat * Math.PI / 180), vals = [];
  for (const rr of [r / 3, 2 * r / 3, r]) for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const v = await tileValue(lat + rr * Math.cos(a) / 111320, lng + rr * Math.sin(a) / (111320 * k));
    if (Number.isFinite(v)) vals.push(v);
  }
  if (vals.length < 8) return null;
  return { shallow: Math.max(...vals), deep: Math.min(...vals), r };
}

// what the survey can't promise in shallow sand, and how rough the tide is (shown under the depth rows)
const lvl = m => m < -0.05 ? `${fmtLen(m)} deep` : m > 0.05 ? `${fmtLen(m)} above the water` : 'at the water line';
export function depthCaveats(d, spread = null) {
  if (!d || d.coarse) return { fast: null, sand: null };
  const fast = spread && spread.shallow - spread.deep >= 0.8 && spread.shallow > -0.5 && spread.deep < -0.3
    ? `Within ${spread.r} m it goes from ${lvl(spread.shallow)} to ${lvl(spread.deep)} (at mean sea level): a bar, channel or reef edge. A few steps can change it a lot.` : null;
  const sand = d.value > -3 && d.value < 1
    ? 'Sand bars and channels move from year to year, and the Transport WA survey is several years old (the set was last updated in 2017). The shallow parts may not be where the map shows them now.' : null;
  return { fast, sand };
}
export const TIDE_NOTE = 'The tide is a forecast model on a ~8 km grid (Open-Meteo / MeteoFrance), which says accuracy at the coast is limited. Use it as a guide.';

/** { value (m, negative = below), source, detail, coarse } or null */
export async function depthAt(lat, lng) {
  await loadDepthIndex();
  const t = tileXY(lat, lng), x = Math.floor(t.x), y = Math.floor(t.y);
  const a = await depthTile(x, y);
  if (a) {
    // small 3x3 look-around so a tap a few metres off a surveyed cell still gets a value
    const fx = (t.x - x) * 256 - 0.5, fy = (t.y - y) * 256 - 0.5;
    const px = Math.max(0, Math.min(255, Math.round(fx))), py = Math.max(0, Math.min(255, Math.round(fy)));
    let v = a[py * 256 + px];
    const x0 = Math.max(0, Math.floor(fx)), y0 = Math.max(0, Math.floor(fy)), x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1);
    const q = [a[y0 * 256 + x0], a[y0 * 256 + x1], a[y1 * 256 + x0], a[y1 * 256 + x1]];
    // the shallowest of the four surrounding squares, not a blend: blending a ledge with the hole next to it read too
    // deep (Chloe, 15 Dec: "many spots overestimate the water"). Erring shallow is the safe side.
    if (q.every(Number.isFinite)) v = Math.max(...q);
    if (!Number.isFinite(v)) for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) {
      const q = a[Math.min(255, Math.max(0, py + dy)) * 256 + Math.min(255, Math.max(0, px + dx))];
      if (Number.isFinite(q)) { v = q; break; }
    }
    if (Number.isFinite(v)) return { value: v, source: 'Transport WA survey (LiDAR / multibeam)', detail: `shallowest point in ~${Z >= 14 ? '8' : '16'} m squares — narrow ledges and holes can still differ, and sand moves`, coarse: false };
  }
  // coarse fallback: Geoscience Australia national grid (250 m) — fine offshore, often wrong right at the shore,
  // because a 250 m square there is part land and part sea and its value is pulled towards 0
  const ga = async (la, ln) => {
    try {
      const d = 0.01;
      const u = `https://services.ga.gov.au/gis/rest/services/DEM_SRTM_1Second_over_Bathymetry_Topography_2024/MapServer/identify?f=json&geometry=${ln},${la}&geometryType=esriGeometryPoint&sr=4326&layers=all&tolerance=1&mapExtent=${ln - d},${la - d},${ln + d},${la + d}&imageDisplay=400,400,96&returnGeometry=false`;
      const j = await fetch(u).then(r => r.json());
      const pv = j?.results?.[0]?.attributes?.['Stretch.Pixel Value'] ?? j?.results?.[0]?.attributes?.['Pixel Value'];
      const v = pv != null && pv !== 'NoData' ? Number(pv) : NaN;
      return Number.isFinite(v) ? v : null;
    } catch { return null; }   // offline or service down
  };
  const v = await ga(lat, lng);
  if (v == null) return null;
  const out = { value: v, source: 'Geoscience Australia national grid', detail: '250 m grid — near the shore it can be several metres off', coarse: true };
  // within ~1 km of the shore: also read the grid 250 / 500 / 750 m further out to sea and give a range, since the
  // true depth here is usually between this square's (land-blended) value and the next squares out
  const sh = nearestShore(lat, lng, 3);
  if (sh && !sh.onLand && sh.km < 1) {
    const b = sh.seaBearing * Math.PI / 180, k = Math.cos(lat * Math.PI / 180);
    const out3 = await Promise.all([0.25, 0.5, 0.75].map(km => ga(lat + Math.cos(b) * km / 111, lng + Math.sin(b) * km / (111 * k))));
    const deeper = out3.filter(x => x != null && x < -0.5);
    if (deeper.length) {
      const deepest = Math.min(...deeper), here = Math.min(v, -0.5);
      out.range = [Math.max(here, deepest), Math.min(here, deepest)];   // seabed heights (negative = under water): shallow end, deep end
      out.likelyDeeper = deepest < v - 3;          // squares just offshore are clearly deeper than this one
      out.detail = '250 m grid, which mixes land and sea this close to shore — the range runs from this square to the squares just offshore';
    }
  }
  return out;
}

const fmtLen = m => { const a = Math.abs(m); return a < 1 ? `${Math.max(5, Math.round(a * 100 / 5) * 5)} cm` : a < 10 ? `${a.toFixed(1)} m` : `${Math.round(a)} m`; };

const clk = t => new Date(t).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' }).replace(':00', '');
const pDay = t => Math.floor((t + 8 * 3600e3) / 86400e3);
/** the forecast sea level's low and high on the selected day (Perth time), from an evalFor() result */
export function tideDay(ev, t) {
  const rows = (ev?.hourly || []).filter(h => h.hour?.sea_level != null && pDay(h.t) === pDay(t));
  if (rows.length < 6) return null;
  let lo = rows[0], hi = rows[0];
  for (const h of rows) { if (h.hour.sea_level < lo.hour.sea_level) lo = h; if (h.hour.sea_level > hi.hour.sea_level) hi = h; }
  return { min: lo.hour.sea_level, max: hi.hour.sea_level, minT: lo.t, maxT: hi.t };
}
const fmtTide = m => { const a = Math.abs(m); return a < 1 ? `${Math.max(5, Math.round(a * 100 / 5) * 5)} cm` : a < 20 ? `${a.toFixed(1)} m` : `${Math.round(a)} m`; };   // keeps tide changes visible
const signCm = x => `${x >= 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)} cm`;
/** seaLevel: forecast water level now (m above mean sea level), if known — adds the tide to the depth */
const rangeTxt = d => {   // "3–18 m" from seabed heights (negative = under water)
  const a = Math.max(0, -d.range[0]), b = -d.range[1];
  if (b - a < 1) return fmtLen(b);
  return a < 1 ? `under 1 m to ${fmtLen(b)}` : `${fmtLen(a).replace(' m', '')}–${fmtLen(b)}`;
};
export function depthText(d, seaLevel = null) {
  if (!d) return 'Depth: not available here.';
  if (d.coarse && d.range) return `Depth: <strong>roughly ${rangeTxt(d)}</strong>${d.likelyDeeper ? ' — probably towards the deeper end' : ''}. No detailed survey here: the national 250 m depth grid mixes land and sea this close to shore, so this is a range, not a measurement. Check with your own eyes. <span class="muted">(Geoscience Australia national grid. Not for navigation.)</span>`;
  const v = d.value;
  // the 250 m national grid can't see shallow estuaries, inlets or the first few hundred metres off a beach
  if (d.coarse && v > -0.5) return 'Depth: <strong>no detailed survey here</strong> — likely shallow. The national 250 m depth grid is too coarse for this spot (it reads it as land). Check with your own eyes. <span class="muted">(Not for navigation.)</span>';                       // seabed height vs mean sea level (negative = under water)
  const now = Number.isFinite(seaLevel) ? seaLevel - v : null;   // water depth at the forecast tide
  let main;
  if (v < -0.05) main = `about <strong>${fmtLen(v)} deep</strong> at mean sea level`;
  else if (v > 0.05) main = `seabed/sand about <strong>${fmtLen(v)} above</strong> mean sea level (dry or just awash)`;
  else main = '<strong>right at the water line</strong> (about 0 cm at mean sea level)';
  const tide = now == null ? '' : now > 0.05 ? ` · with the forecast tide: <strong>about ${fmtLen(now)}</strong> of water now` : ' · with the forecast tide: <strong>dry or only a few cm</strong> now';
  return `Depth: ${main}${tide} <span class="muted">(${d.coarse ? '≈ ' : ''}${d.source}, ${d.detail}. Waves and moving sand change this — check with your own eyes. Not for navigation.)</span>`;
}

// The same, as separate labelled rows (detail sections): Depth · Water now · Measured tide, each with a short
// explanation underneath, and the safety line once at the end.
export const dlRow = (k, v, n = '') => `<div class="dl-row"><dt>${k}</dt><dd><span class="dl-v">${v}</span>${n ? `<span class="dl-n">${n}</span>` : ''}</dd></div>`;
export function depthRows(d, seaLevel = null, tc = null, label = 'Depth', spread = null, day = null) {
  const rows = [];
  const cv = depthCaveats(d, spread);
  if (!d) rows.push(dlRow(label, 'Not available here'));
  else if (d.coarse && d.range) rows.push(dlRow(label, `Roughly ${rangeTxt(d)}${d.likelyDeeper ? ', probably the deeper end' : ''}`, 'No detailed survey here. Estimated from the national 250 m depth grid, which mixes land and sea this close to shore.'));
  else if (d.coarse && d.value > -0.5) rows.push(dlRow(label, 'No detailed survey — likely shallow', 'The national 250 m depth grid is too coarse for this spot.'));
  else {
    const v = d.value;
    const main = v < -0.05 ? `About ${fmtLen(v)} deep` : v > 0.05 ? `Dry ground, about ${fmtLen(v)} above sea level` : 'Right at the water line';
    rows.push(dlRow(label, main, `${v < -0.05 ? 'At mean sea level. ' : ''}${d.coarse ? 'Approximate — ' : ''}${d.source}, ${d.detail}.`));
    const now = Number.isFinite(seaLevel) ? seaLevel - v : null;
    if (now != null) rows.push(dlRow('At the chosen time', now > 0.05 ? `About ${fmtTide(now)} (tide ${signCm(seaLevel)})` : 'Dry, or only a few cm', `Depth plus the forecast tide at the chosen time. ${TIDE_NOTE}`));
    if (day && v < 0) rows.push(dlRow('That day', `${fmtTide(Math.max(0, day.min - v))} at the low (~${clk(day.minT)}) → ${fmtTide(Math.max(0, day.max - v))} at the high (~${clk(day.maxT)})`, 'From the forecast sea level for that day. WA south-west tides are small, and wind and air pressure can shift the sea by a similar amount.'));
    if (cv.fast) rows.push(dlRow('Changes fast', `${lvl(spread.shallow)} → ${lvl(spread.deep)} within ${spread.r} m`, cv.fast));
    if (cv.sand) rows.push(dlRow('Sand moves', 'Survey may be out of date here', cv.sand));
  }
  if (tc && tc.ageH <= 6) {
    const dir = tc.trend > 0.015 ? 'Rising' : tc.trend < -0.015 ? 'Falling' : 'About steady';
    const off = !tc.usable ? '' : Math.abs(tc.offset) < 0.05 ? ' — matches the forecast' : ` — ${Math.round(Math.abs(tc.offset) * 100)} cm ${tc.offset > 0 ? 'higher' : 'lower'} than forecast`;
    rows.push(dlRow('Measured tide', dir + off, `${tc.station} tide gauge, ${Math.round(tc.km)} km away.${!tc.usable ? ' It doesn\'t line up well with the forecast today, so depths use the forecast.' : Math.abs(tc.offset) >= 0.05 ? ' Water now includes this.' : ''}`));
  }
  return `<dl class="dl">${rows.join('')}</dl>${d ? '<p class="dl-foot">Waves and moving sand change the depth — look before you go in. Not for navigation.</p>' : ''}`;
}

// colour bands for the map layer (depth below datum, metres)
export const DEPTH_BANDS = [[1, [198, 241, 245]], [2, [159, 227, 239]], [3, [115, 207, 230]], [5, [75, 179, 218]], [8, [46, 143, 200]], [12, [33, 105, 173]], [20, [27, 74, 138]], [Infinity, [20, 47, 98]]];
export function bandColour(depth) {
  for (const [max, c] of DEPTH_BANDS) if (depth <= max) return c;
  return DEPTH_BANDS[DEPTH_BANDS.length - 1][1];
}

// Leaflet layer that colours the detailed survey tiles (z11–18)
export function makeDepthLayer(L) {
  const Layer = L.GridLayer.extend({
    createTile(coords, done) {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const z = coords.z;
      if (z < 11) { setTimeout(() => done(null, c), 0); return c; }
      loadDepthIndex().then(() => {
        const ctx = c.getContext('2d'), img = ctx.createImageData(256, 256), jobs = [];
        if (z >= Z) {
          const s = 2 ** (z - Z), px = Math.floor(coords.x / s), py = Math.floor(coords.y / s), ox = (coords.x % s) * 256 / s, oy = (coords.y % s) * 256 / s;
          jobs.push(depthTile(px, py).then(a => {
            if (!a) return;
            // smooth (bilinear) when zoomed past the data so band edges follow the seabed instead of showing squares
            for (let j = 0; j < 256; j++) {
              const sy = Math.min(255, Math.max(0, oy + (j + 0.5) / s - 0.5)), y0 = Math.floor(sy), y1 = Math.min(255, y0 + 1), wy = sy - y0;
              for (let i = 0; i < 256; i++) {
                const sx = Math.min(255, Math.max(0, ox + (i + 0.5) / s - 0.5)), x0 = Math.floor(sx), x1 = Math.min(255, x0 + 1), wx = sx - x0;
                const p00 = a[y0 * 256 + x0], p10 = a[y0 * 256 + x1], p01 = a[y1 * 256 + x0], p11 = a[y1 * 256 + x1];
                const v = Number.isFinite(p00) && Number.isFinite(p10) && Number.isFinite(p01) && Number.isFinite(p11)
                  ? (p00 * (1 - wx) + p10 * wx) * (1 - wy) + (p01 * (1 - wx) + p11 * wx) * wy
                  : a[Math.round(sy) * 256 + Math.round(sx)];
                paint(img.data, (j * 256 + i) * 4, v);
              }
            }
          }));
        } else if (index?.ov?.[z]) {   // pre-built overview tile: one small file
          jobs.push(depthTile(coords.x, coords.y, z).then(a => { if (a) for (let i = 0; i < 65536; i++) paint(img.data, i * 4, a[i]); }));
        } else {                        // data without overviews: build from the z13 tiles
          const s = 2 ** (Z - z), w = 256 / s;
          for (let cy = 0; cy < s; cy++) for (let cx = 0; cx < s; cx++) jobs.push(depthTile(coords.x * s + cx, coords.y * s + cy).then(a => {
            if (a) for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) paint(img.data, ((cy * w + j) * 256 + cx * w + i) * 4, a[(j * s) * 256 + i * s]);
          }));
        }
        return Promise.all(jobs).then(() => { ctx.putImageData(img, 0, 0); done(null, c); });
      }).catch(() => done(null, c));
      return c;
    }
  });
  return new Layer({ pane: 'depthPane', opacity: 0.78, minZoom: 11, maxZoom: 21, updateWhenIdle: false, updateWhenZooming: false, keepBuffer: 3, attribution: 'Depth: <a href="https://www.transport.wa.gov.au/imarine/marine-geographic-data.asp">Transport WA</a> (CC BY 3.0 AU)' });
}
function paint(d, o, v) {
  if (!Number.isFinite(v) || v > -0.2) return;   // land / dry / no survey: leave clear
  const [r, g, b] = bandColour(-v);
  d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
}

/** short form for the summary line and the label on the tapped pin: { line, label } */
// Rock platforms and reef edges (Chloe, 15 Dec: Point Peron ledges showed 1.5 m — "it's a little rock platform, can't be
// that deep"). The survey averages ~8 m squares, so a ledge a few metres wide next to gutters reads too deep, and a few
// metres of GPS error can land you in a hole. When the squares within ~16 m reach the water line but also drop away,
// say it as a range: platform top -> holes.
export function edgeRange(d, near, seaLevel = null) {
  if (!d || d.coarse || !near) return null;
  if (!(near.shallow > -0.35 && near.deep < -1)) return null;
  const sl = Number.isFinite(seaLevel) ? seaLevel : 0;
  const top = Math.max(0, sl - near.shallow), hole = sl - near.deep;
  return { top, hole };
}
export function depthShort(d, seaLevel = null, spread = null, day = null, when = null, near = null) {
  const er = edgeRange(d, near, seaLevel);
  if (er) {
    const topTxt = er.top < 0.1 ? 'awash' : fmtTide(er.top);
    return {
      line: `<strong>Rock platform / reef edge: about ${topTxt} on top, down to ${fmtTide(er.hole)}</strong> in the holes and gutters ${when === 'now' ? 'now' : `at ${esc(when || 'this time')}`}
        <br><span class="small">Ledges, holes and sudden drops within a few steps. The survey averages ~8 m squares, so the platform itself can be shallower than any single number here — look before you step.</span>
        <br><span class="small muted">Transport WA survey · tide ${signCm(Number.isFinite(seaLevel) ? seaLevel : 0)} · not for navigation</span>`,
      label: `${er.top < 0.1 ? '0' : fmtTide(er.top)} – ${fmtTide(er.hole)}`
    };
  }
  const fastTxt = depthCaveats(d, spread).fast ? '<br><span class="small"><strong>Changes fast here</strong> (bar or channel) — and sand moves, so check by eye</span>' : '';
  if (!d) return { line: 'Not available here', label: null };
  if (d.coarse && d.range) return {
    line: `Roughly <strong>${rangeTxt(d)}</strong>${d.likelyDeeper ? ' — probably towards the deeper end' : ''}<br><span class="small muted">No detailed survey here — rough range from the national 250 m grid · not for navigation</span>`,
    label: `≈ ${rangeTxt(d)}`
  };
  const v = d.value;
  if (d.coarse && v > -0.5) return { line: 'No detailed survey here — likely shallow', label: 'shallow?' };
  if (v > 0.05) return { line: `Dry or just awash (sand about ${fmtLen(v)} above mean sea level)${fastTxt}`, label: 'dry' };
  const now = Number.isFinite(seaLevel) ? seaLevel - v : null;
  const deep = `${d.coarse ? '≈ ' : ''}${fmtLen(v)}`;
  const dayTxt = day && v < 0 ? `<br><span class="small">That day: <strong>${fmtTide(Math.max(0, day.min - v))}</strong> at the low (~${clk(day.minT)}) to <strong>${fmtTide(Math.max(0, day.max - v))}</strong> at the high (~${clk(day.maxT)})</span>` : '';
  return {
    line: now != null
      ? `<strong>${now > 0.05 ? fmtTide(now) : 'Dry or a few cm'}</strong> ${when === 'now' ? 'now' : `at ${esc(when || 'this time')}`} <span class="small muted">(${deep} at mean sea level, tide ${signCm(seaLevel)})</span>${dayTxt}${fastTxt}<br><span class="small muted">${d.coarse ? 'National 250 m depth grid — rough this close in' : 'Transport WA survey'} · not for navigation</span>`
      : `About <strong>${deep}</strong> deep at mean sea level${fastTxt}<br><span class="small muted">No tide forecast for this time · ${d.coarse ? 'National 250 m depth grid — rough this close in' : 'Transport WA survey'} · not for navigation</span>`,
    label: now != null ? `${now > 0.05 ? fmtTide(now) : 'dry'} deep` : `${deep} deep`
  };
}
