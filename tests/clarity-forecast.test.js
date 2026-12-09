// 9 Dec 2026: the clarity layer follows the time bar — the satellite photo shifted by forecast swell, onshore wind and rain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClarityForecast } from '../js/clarity-forecast.js';
import { clarityBand } from '../js/ocean.js';

const H = 3600e3, PASS = Date.UTC(2026, 11, 8, 6);
// one coast point facing west; calm until PASS + 18 h, then a 2.5 m westerly swell
const hours = [];
for (let i = -48; i <= 72; i++) {
  const t = PASS + i * H, big = i >= 18;
  hours.push({ t, wave_height: big ? 2.5 : 0.5, wave_direction: 270, wind_speed: 10, wind_direction: 90, wind_wave_height: 0.2, precipitation: 0 });
}
const coast = { fetchedAt: 1, points: [{ id: 'p1', geometry: { coordinates: [115.74, -32.0] }, exposure: { onshore_dirs: [[225, 315]], sheltered_dirs: [[45, 135]] } }], byId: { p1: hours } };
// fine grid: one clear square right next to the point
const clarity = { fine: { newest: new Date(PASS).toISOString(), lat0: -32.005, lon0: 115.73, d: 0.01, nx: 10, ny: 10, idx: [0 * 10 + 0], kd: [0.06], q: [0], age_h: [0] } };

test('calm forecast keeps the photo; a big onshore swell next day makes it murkier', () => {
  const fc = buildClarityForecast(coast, clarity);
  assert.ok(fc);
  assert.equal(clarityBand(fc.kdAt(0, PASS + 6 * H)).key, 'clear', 'same as the photo while it stays calm');
  const later = clarityBand(fc.kdAt(0, PASS + 30 * H)).key;
  assert.ok(['murky', 'vmurky', 'ok'].includes(later) && later !== 'clear', `murkier after the swell (got ${later})`);
});

test('no forecast for the point: the photo value is used unchanged', () => {
  const fc = buildClarityForecast({ ...coast, byId: { p1: [] } }, clarity);
  assert.equal(fc, null);
});
