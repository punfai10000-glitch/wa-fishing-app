// 2 Dec 2026: pipi dig / swash windows from tide + swell, and Tier 4 from the diary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lowTides, hourStatus, windows, summarise, fieldCheck, tideAt, swellFit } from '../js/pipis.js';

const H = 3600e3, T0 = Date.parse('2026-12-02T00:00:00+08:00');
// a semidiurnal-ish tide: lows at 06:00 and 18:30 (period 12.5 h), range 0.6 m; swell 1.0 m unless changed
const tide = h => 0.3 * Math.cos(2 * Math.PI * (h - 6 - 6.25) / 12.5);
const series = (swell = () => 1.0, n = 60) => Array.from({ length: n }, (_, i) => ({ t: T0 + i * H, sea_level: tide(i), wave_height: swell(i) }));
const at = (s, hr) => s.find(x => x.t === T0 + hr * H);

test('finds the low tides at the right times', () => {
  const lows = lowTides(series());
  assert.ok(Math.abs(lows[0].t - (T0 + 6 * H)) <= 0.3 * H, `first low near 06:00, got ${new Date(lows[0].t).toISOString()}`);
  assert.ok(Math.abs(lows[1].t - (T0 + 18.5 * H)) <= 0.3 * H, 'second low near 18:30');
});

test('window is 2 h before to 1 h after low; outside it is "high tide"', () => {
  const s = series(), lows = lowTides(s);
  assert.equal(hourStatus(at(s, 4), lows), 'prime', '04:00-05:00 is inside (low at 06:00)');
  assert.equal(hourStatus(at(s, 6), lows), 'prime', '06:00-07:00 is inside');
  assert.equal(hourStatus(at(s, 3), lows), 'high', '03:00-04:00 is outside (middle of the hour 03:30 < 04:00)');
  assert.equal(hourStatus(at(s, 7), lows), 'high', '07:00-08:00 is outside (middle 07:30 > 07:00)');
  assert.equal(hourStatus(at(s, 12), lows), 'high', 'around high tide');
});

test('swell decides prime / workable / too rough, and a ban beats everything', () => {
  const lows = lowTides(series());
  const h = sw => ({ ...at(series(), 6), wave_height: sw });
  assert.equal(hourStatus(h(1.5), lows), 'prime');
  assert.equal(hourStatus(h(1.8), lows), 'workable');
  assert.equal(hourStatus(h(2.3), lows), 'rough');
  assert.equal(hourStatus({ ...at(series(), 12), wave_height: 2.3 }, lows), 'rough', 'too rough even at high tide');
  assert.equal(hourStatus(h(0.5), lows, { banned: true }), 'banned');
  assert.equal(hourStatus({ ...h(0.5), wave_height: null }, lows), 'unknown');
});

test('windows join hours and report the low and the biggest swell; none when banned', () => {
  const s = series(i => (i === 5 ? 1.7 : 0.8));
  const ws = windows(s, { from: T0, to: T0 + 24 * H });
  assert.equal(ws.length, 2);
  assert.equal(ws[0].start, T0 + 4 * H);
  assert.equal(ws[0].end, T0 + 7 * H);
  assert.equal(ws[0].status, 'prime', 'one prime hour makes the window prime');
  assert.equal(ws[0].peakSwell, 1.7);
  assert.ok(ws[0].low && Math.abs(ws[0].low.t - (T0 + 6 * H)) < H);
  assert.deepEqual(windows(s, { from: T0, to: T0 + 24 * H, banned: true }), []);
});

test('summary: status now, next window, today\'s tide range', () => {
  const s = series();
  const sm = summarise(s, T0 + 2 * H + 600e3);
  assert.equal(sm.status, 'high');
  assert.equal(sm.next.start, T0 + 4 * H);
  assert.ok(sm.range > 0.5 && sm.range < 0.65, `range ${sm.range}`);
  assert.equal(summarise(s, T0 + 5 * H + 60e3).status, 'prime');
  assert.equal(summarise(s, T0 + 5 * H, { banned: true }).next, null);
});

test('rough sea all day: no window at all', () => {
  const sm = summarise(series(() => 2.6), T0 + 60e3);
  assert.equal(sm.status, 'rough');
  assert.equal(sm.next, null);
});

test('diary check: newest pipi trip at that beach wins (beds move)', () => {
  const trips = [
    { loc: 'pipi-x', species: 'pipi', count: 30, t: T0 - 40 * 24 * H },
    { loc: 'pipi-x', species: 'pipi', count: 0, t: T0 - 2 * 24 * H },
    { loc: 'pipi-x', species: 'herring', count: 4, t: T0 },
    { loc: 'pipi-y', species: 'pipi', count: 5, t: T0 }
  ];
  assert.deepEqual(fieldCheck(trips, 'pipi-x'), { t: T0 - 2 * 24 * H, found: false, count: 0 });
  assert.equal(fieldCheck(trips, 'pipi-y').found, true);
  assert.equal(fieldCheck(trips, 'pipi-z'), null);
});

test('tide position at a scrubbed time: falling towards the 06:00 low, rising after it', () => {
  const s = series();
  const a = tideAt(s, T0 + 4.5 * H);
  assert.equal(a.trend, 'falling');
  assert.ok(Math.abs(a.nextLow.t - (T0 + 6 * H)) < 0.3 * H);
  assert.ok(a.pos > 0 && a.pos < 0.5, `low on the falling tide: ${a.pos}`);
  const b = tideAt(s, T0 + 9 * H);
  assert.equal(b.trend, 'rising');
  assert.ok(b.pos > 0.4, `${b.pos}`);
  assert.ok(Math.abs(b.nextHigh.t - (T0 + 12.25 * H)) < 0.4 * H, 'next high about 12:15');
});

test('summary follows the scrubbed time, not the clock', () => {
  const s = series();
  assert.equal(summarise(s, T0 + 17 * H + 60e3).status, 'prime', 'scrubbed to 17:00, inside the 18:30 low window');
  assert.equal(summarise(s, T0 + 12 * H).next.start, T0 + 16 * H, 'from noon the next window starts 16:00 (2 h before the 18:30 low, rounded to the hour)');
  assert.deepEqual([swellFit(1.2).key, swellFit(1.8).key, swellFit(2.4).key], ['ok', 'care', 'bad']);
});

test('coast regions, west to east', async () => {
  const { regionOf, REGIONS } = await import('../js/pipis.js');
  const r = (name, lat, lng, area) => regionOf({ name, lat, lng, area });
  assert.equal(r('Back Beach', -33.32, 115.63, 'Bunbury'), 'geographe');
  assert.equal(r('Eagle Bay', -33.56, 115.07, 'Dunsborough'), 'geographe');
  assert.equal(r('Yallingup Beach', -33.64, 115.03, 'Yallingup'), 'capes');
  assert.equal(r('Redgate Beach', -34.04, 115.0, 'Prevelly / Gnarabup'), 'capes');
  assert.equal(r('Flinders Bay', -34.33, 115.17, 'Augusta'), 'augusta');
  assert.equal(r('Middleton Beach', -35.03, 117.92, 'Albany'), 'albany');
  assert.equal(r('Hopetoun beach', -33.95, 120.13, 'Hopetoun'), 'bremer');
  assert.equal(r('Lucky Bay Beach', -33.99, 122.23, 'Esperance'), 'esperance');
  assert.equal(REGIONS[0].id, 'all');
});

test('pipi data: every beach has its verification fields, and no tier above 1 without a public report', async () => {
  const { readFileSync } = await import('node:fs');
  const d = JSON.parse(readFileSync(new URL('../data/pipis.json', import.meta.url)));
  const reports = Object.fromEntries(d.reports.map(r => [r.id, r]));
  for (const b of d.beaches) {
    for (const k of ['tier', 'sources', 'species_confirmed', 'last_verified_date', 'notes']) assert.ok(k in b, `${b.name}: missing ${k}`);
    assert.match(b.last_verified_date, /^\d{4}-\d{2}-\d{2}$/);
    for (const s of b.sources) assert.match(s.url, /^https?:\/\//, `${b.name}: source without a link`);
    const reps = b.reports.map(id => reports[id]);
    assert.ok(reps.every(r => r && r.surf !== false), `${b.name}: a sheltered-water report counted`);
    if (b.tier >= 2) assert.ok(reps.length >= 1, `${b.name}: tier ${b.tier} without a public report`);
    if (!reps.length) assert.equal(b.tier, 1, `${b.name}: museum records alone must stay Tier 1`);
    assert.equal(b.species_confirmed, false, 'no report confirms live surf pipis yet');
  }
});
