import test from 'node:test';
import assert from 'node:assert/strict';
import { decode6, roadKind, cutFor2wd, fmtDist } from '../js/routeutil.js';

test('decode6 decodes a Valhalla precision-6 polyline', () => {
  // two points: (38.5, -120.2), (40.7, -120.95) encoded at 1e6
  const enc = (pts) => { let out = '', pl = 0, pg = 0; const e = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
    for (const [la, lg] of pts) { const a = Math.round(la * 1e6), b = Math.round(lg * 1e6); out += e(a - pl) + e(b - pg); pl = a; pg = b; } return out; };
  const d = decode6(enc([[-31.95, 115.86], [-31.5445, 115.629]]));
  assert.deepEqual(d.map(p => p.map(x => +x.toFixed(4))), [[-31.95, 115.86], [-31.5445, 115.629]]);
});

test('roadKind: sealed, gravel (2WD ok when dry), 4WD track', () => {
  assert.equal(roadKind({ unpaved: false, surface: 'paved_smooth' }), 'sealed');
  assert.equal(roadKind({ unpaved: true, surface: 'compacted', use: 'track' }), 'gravel');
  assert.equal(roadKind({ unpaved: true, surface: 'dirt', use: 'track' }), '4wd');
  assert.equal(roadKind({ unpaved: true, surface: 'path' }), '4wd');
});

test('cutFor2wd parks where the first 4WD track starts', () => {
  const shape = Array.from({ length: 11 }, (_, i) => [-31 - i * 0.001, 115]);
  const leg = { mode: 'drive', shape, km: 10, s: 600, steps: [{ type: 1, text: 'Drive', at: 0, end: 4 }, { type: 15, text: 'Turn left onto Track', at: 6, end: 10 }] };
  const edges = [{ kind: 'sealed', from: 0, to: 6, km: 6, names: ['Road'] }, { kind: '4wd', from: 6, to: 10, km: 4, names: ['Beach Track'] }];
  const { leg: out, cut } = cutFor2wd(leg, edges);
  assert.equal(out.shape.length, 7);
  assert.equal(out.km, 6);
  assert.equal(cut.trackKm, 4);
  assert.equal(out.steps.at(-1).kind, 'park');
  assert.match(out.steps.at(-1).text, /Beach Track/);
  assert.equal(cutFor2wd(leg, edges.slice(0, 1)).cut, null);
});

test('fmtDist', () => { assert.equal(fmtDist(0.234), '230 m'); assert.equal(fmtDist(2.46), '2.5 km'); assert.equal(fmtDist(24.4), '24 km'); });
