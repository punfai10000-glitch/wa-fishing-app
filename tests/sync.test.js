import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../js/sync.js';

const M = o => new Map(Object.entries(o));
test('newer local is uploaded, newer cloud is applied', () => {
  const r = plan(M({ a: { value: 1, m: 200 }, b: { value: 2, m: 100 } }), M({ a: { value: 9, m: 100 }, b: { value: 8, m: 300 } }), false);
  assert.deepEqual(r.push.map(x => x.key), ['a']);
  assert.deepEqual(r.apply.map(x => [x.key, x.value]), [['b', 8]]);
});
test('local-only and cloud-only rows go the right way', () => {
  const r = plan(M({ a: { value: 1, m: 5 } }), M({ c: { value: 3, m: 5 } }), false);
  assert.deepEqual(r.push.map(x => x.key), ['a']);
  assert.deepEqual(r.apply.map(x => x.key), ['c']);
});
test('first sync on a phone: the cloud wins over fresh-install defaults', () => {
  const r = plan(M({ 's:layers': { value: { a: 1 }, m: 999 } }), M({ 's:layers': { value: { a: 0 }, m: 10 } }), true);
  assert.deepEqual(r.apply.map(x => x.key), ['s:layers']);
  assert.equal(r.push.length, 0);
});
test('same time on both sides: nothing to do', () => {
  const r = plan(M({ a: { value: 1, m: 5 } }), M({ a: { value: 1, m: 5 } }), true);
  assert.equal(r.apply.length + r.push.length, 0);
});
test('deleted diary entry (null) beats an older copy', () => {
  const r = plan(M({ 'trip:x': { value: null, m: 50 } }), M({ 'trip:x': { value: { id: 'x' }, m: 10 } }), false);
  assert.deepEqual(r.push, [{ key: 'trip:x', value: null, m: 50 }]);
});
