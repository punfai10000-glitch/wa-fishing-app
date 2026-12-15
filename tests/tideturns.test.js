import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tideExtrema } from '../js/tideturns.js';

// Point Peron model tide, Tue 15 Dec 6 pm → Thu 17 Dec 12 pm (Perth): a long stand around 0.23 m with 1 cm wobbles
const H = 3600e3, t0 = Date.UTC(2026, 11, 15, 10);
const lv = [0.23, 0.24, 0.23, 0.24, 0.24, 0.23, 0.21, 0.19, 0.15, 0.09, 0.03, -0.03, -0.08, -0.11, -0.12, -0.11, -0.07, -0.02, 0.02, 0.05, 0.1, 0.14, 0.16, 0.18, 0.2, 0.21, 0.2, 0.18, 0.18, 0.18, 0.18, 0.16, 0.13, 0.1, 0.06, 0.02, -0.02, -0.03, -0.03, -0.03, 0.0, 0.06, 0.12];
const s = lv.map((v, i) => [t0 + i * H, v]);

test('wobbles on a standing tide are not highs or lows', () => {
  const ex = tideExtrema(s);
  assert.deepEqual(ex.map(x => x.high ? 'H' : 'L'), ['L', 'H', 'L']);
  const perth = t => new Date(t + 8 * H).getUTCHours() + new Date(t + 8 * H).getUTCMinutes() / 60;
  assert.ok(Math.abs(perth(ex[0].t) - 8) <= 0.5, 'low around 8 am Wed');
  assert.ok(Math.abs(perth(ex[1].t) - 19) <= 0.6, 'high around 7 pm Wed');
  assert.ok(ex[0].v < -0.11 && ex[1].v > 0.2);
});

test('a high at 6 am is never reported while the curve is near its bottom', () => {
  for (const x of tideExtrema(s)) if (x.high) assert.ok(x.v > 0.15);
});
