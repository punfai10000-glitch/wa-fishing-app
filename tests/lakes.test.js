import test from 'node:test';
import assert from 'node:assert/strict';

const LAKE = { water: [{ name: 'Test Lake', kind: 'lake', salt: false, ha: 50, bbox: [115.0, -32.01, 115.01, -32.0],
  rings: [[[115.0, -32.01], [115.01, -32.01], [115.01, -32.0], [115.0, -32.0], [115.0, -32.01]]] }] };
globalThis.fetch = async () => ({ ok: true, json: async () => LAKE });
const { inlandWaterAt, lakeCondition } = await import('../js/lakes.js');

test('lake lookup: inside, on the bank, and dry land', async () => {
  assert.equal((await inlandWaterAt(-32.005, 115.005))?.name, 'Test Lake');
  assert.equal((await inlandWaterAt(-32.0102, 115.005))?.name, 'Test Lake', 'a pin ~20 m outside the edge counts (bank)');
  assert.equal(await inlandWaterAt(-32.05, 115.005), null);
});

test('lake conditions: storms and strong wind beat everything, calm under 12 km/h', () => {
  assert.equal(lakeCondition({ wind: 5, gust: 8, code: 95 }).label, 'Thunderstorms');
  assert.equal(lakeCondition({ wind: 36, gust: 40 }).label, 'Too windy');
  assert.equal(lakeCondition({ wind: 10, gust: 56 }).label, 'Too windy');
  assert.equal(lakeCondition({ wind: 24, gust: 30 }).label, 'Windy');
  assert.equal(lakeCondition({ wind: 14, gust: 20 }).label, 'Breezy');
  assert.equal(lakeCondition({ wind: 6, gust: 10 }).label, 'Calm');
  assert.equal(lakeCondition({ wind: null }).label, 'No forecast');
});
