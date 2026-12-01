// 1 Dec 2026: BOM Coastal Waters Forecast wind raises the model wind to BOM's lower end, hour by hour (never lowers it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../js/engine.js';
import { bomForecastWind } from '../js/bomwarn.js';
import { readFileSync } from 'node:fs';

const thresholds = JSON.parse(readFileSync(new URL('../data/thresholds.json', import.meta.url))).thresholds;
const loc = { id: 'c', type: 'beach', region: 'perth', activities: ['shore', 'spear'], status: 'active', last_verified: new Date().toISOString().slice(0, 10),
  exposure: { onshore_dirs: ['W', 'SW'], sheltered_dirs: ['E'] }, terrain: ['sand'], species_evidence: [], geometry: { coordinates: [115.75, -32.0] } };
const D0 = Date.parse('2026-12-02T00:00:00+08:00'), NOW = Date.parse('2026-12-02T06:10:00+08:00');
const hours = Array.from({ length: 24 }, (_, i) => ({ t: D0 + i * 3600e3, wind_speed: 12, wind_direction: 200, wind_gust: 18, wave_height: 0.5, wave_direction: 250, wave_period: 8, tide_rate: 0.02, sst: 20, weather_code: 1, types: {} }));
// "Southerly 10 to 15 knots increasing to 20 to 25 knots in the afternoon" -> floor 19 km/h until 1 pm, 37 km/h from 1 pm
const floor = t => ({ zone: 'Perth Coast', lo: (t - D0) / 3600e3 >= 13 ? 37 : 19, hi: (t - D0) / 3600e3 >= 13 ? 46 : 28, text: 'Southerly 10 to 15 knots increasing to 20 to 25 knots in the afternoon.' });
const ctx = (extra = {}) => ({ now: NOW, thresholds, zones: { loaded: true }, legalFn: () => ({ state: 'ok' }), bomFloorFn: (l, t) => floor(t), ...extra });
const at = (e, hr) => e.hourly.find(h => h.t === D0 + hr * 3600e3).hour;

test('morning hours use the morning range, afternoon hours the afternoon range', () => {
  const e = evaluate(loc, hours, 'shore', ctx());
  assert.equal(at(e, 9).wind_speed, 19, 'morning raised only to the morning range');
  assert.equal(at(e, 12).wind_speed, 19, 'the afternoon increase does not reach 12 pm');
  assert.equal(at(e, 13).wind_speed, 24, 'from 1 pm the afternoon range applies, capped at double the model (12 -> 24)');
  assert.equal(at(e, 13).bomFloor.lo, 37);
  assert.equal(at(e, 13).bomFloor.model, 12);
  assert.equal(hours[13].wind_speed, 12, 'the shared forecast array is not changed');
});

test('never lowers a stronger model wind, and leaves near-enough winds alone', () => {
  const strong = hours.map(h => ({ ...h, wind_speed: 45, wind_gust: 60 }));
  const e = evaluate(loc, strong, 'shore', ctx());
  assert.equal(at(e, 14).wind_speed, 45);
  assert.ok(!at(e, 14).bomFloor);
  const close = hours.map(h => ({ ...h, wind_speed: 36 }));
  assert.ok(!at(evaluate(loc, close, 'shore', ctx()), 14).bomFloor, 'within 2 km/h of BOM: keep the model');
});

test('gusts rise with the wind but by no more than 1.4x BOM\'s lower end', () => {
  const e = evaluate(loc, hours.map(h => ({ ...h, wind_speed: 20, wind_gust: 60 })), 'shore', ctx());
  assert.equal(at(e, 14).wind_speed, 37);
  assert.equal(at(e, 14).wind_gust, 60, 'a gust already above 1.4x stays as it is');
  const e2 = evaluate(loc, hours.map(h => ({ ...h, wind_speed: 20, wind_gust: 30 })), 'shore', ctx());
  assert.equal(at(e2, 14).wind_gust, Math.min(30 * 37 / 20, 37 * 1.4), 'scaled with the wind, capped at 1.4x');
});

test('no BOM range ("about 10 knots", "variable") or a river spot: nothing changes', () => {
  assert.ok(!at(evaluate(loc, hours, 'shore', ctx({ bomFloorFn: () => ({ zone: 'Perth Coast', lo: null, hi: 19, text: '' }) })), 14).bomFloor);
  assert.ok(!at(evaluate({ ...loc, estuary: true }, hours, 'shore', ctx()), 14).bomFloor);
});

test('lookup picks the hour and the most specific zone', () => {
  const t = Date.parse('2026-12-02T14:30:00+08:00'), s = t0 => Math.floor(Date.parse(t0) / 1000);
  const data = { zones: {
    'Perth Coast': { days: [], hours: [[s('2026-12-02T14:00:00+08:00'), 37, 56]] },
    'Perth Local Waters': { days: [{ start: '2026-12-02T00:00:00+08:00', end: '2026-12-03T00:00:00+08:00', text: 'Southerly 15 to 20 knots.' }], hours: [[s('2026-12-02T14:00:00+08:00'), 28, 37]] } } };
  assert.deepEqual(bomForecastWind(data, -32.05, 115.74, t), { zone: 'Perth Local Waters', lo: 28, hi: 37, text: 'Southerly 15 to 20 knots.' });
  assert.equal(bomForecastWind(data, -31.6, 115.6, t).zone, 'Perth Coast');
  assert.equal(bomForecastWind(data, -32.05, 115.74, t + 3 * 3600e3), null, 'no row for that hour');
});

test('wind blowing off the land (sheltered at this spot) is not raised — BOM\'s range is for open water', () => {
  const offshore = hours.map(h => ({ ...h, wind_direction: 90 }));   // easterly at a west-coast beach (sheltered_dirs: E)
  assert.ok(!at(evaluate(loc, offshore, 'shore', ctx()), 7).bomFloor);
  assert.equal(at(evaluate(loc, offshore, 'shore', ctx()), 7).wind_speed, 12);
});

test('a calm model hour is at most doubled, never jumped to BOM\'s range', () => {
  const calm = hours.map(h => ({ ...h, wind_speed: 6, wind_gust: 9 }));
  assert.equal(at(evaluate(loc, calm, 'shore', ctx()), 14).wind_speed, 12);
  assert.ok(!at(evaluate(loc, hours.map(h => ({ ...h, wind_speed: 1.5 })), 'shore', ctx()), 14).bomFloor, 'doubling 1.5 km/h adds under 2 km/h: unchanged');
});
