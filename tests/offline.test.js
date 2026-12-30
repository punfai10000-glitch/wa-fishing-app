import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The road-trip download (js/offline.js) lists the app and data files by name. If a new script or data file is added
// and not listed, it would be missing offline — this catches that.
const src = fs.readFileSync('js/offline.js', 'utf8');
const list = name => [...src.slice(src.indexOf(`export const ${name} = [`), src.indexOf('];', src.indexOf(`export const ${name} = [`))).matchAll(/'([^']+)'/g)].map(m => m[1]);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

test('offline download lists every app script and stylesheet', () => {
  const have = new Set(list('APP_FILES'));
  const missing = [...walk('js'), ...walk('css')].filter(f => /\.(js|css)$/.test(f)).filter(f => !have.has(f));
  assert.deepEqual(missing, []);
});

test('offline download lists every data file (tiles and road files come from their index.json)', () => {
  const have = new Set(list('DATA_FILES'));
  const missing = walk('data').filter(f => !/^data\/(depth|habitat|habitat-est)\/\d+\//.test(f) && !/^data\/roads\//.test(f) && !have.has(f));
  assert.deepEqual(missing, []);
});
