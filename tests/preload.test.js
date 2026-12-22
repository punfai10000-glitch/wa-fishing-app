import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// index.html starts the start-up downloads early (window.__pre + modulepreload). If the code's static imports or the
// files the loaders take() change, these lists must follow, or the speed-up quietly stops working.
const html = fs.readFileSync('index.html', 'utf8');

test('modulepreload lists exactly the statically imported app modules', () => {
  const seen = new Set(), stack = ['js/app.js'];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !fs.existsSync(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'|^\s*import\s+'([^']+)'/gm)) stack.push(path.normalize(path.join(path.dirname(f), m[1] || m[2])));
  }
  seen.delete('js/app.js');
  const listed = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(listed.sort(), [...seen].sort());
});

test('every early download is taken by a loader and exists', () => {
  const pre = JSON.parse(html.match(/window\.__pre=\{\};(\[[^\]]+\])/)[1]);
  const code = fs.readdirSync('js', { recursive: true }).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join('js', f), 'utf8')).join('\n');
  for (const u of pre) {
    assert.ok(fs.existsSync(u), `${u} missing`);
    const dataJs = fs.readFileSync('js/data.js', 'utf8');   // data.js json() takes every URL it loads
    const taken = code.includes(`take('${u}')`) || dataJs.includes(`'${u}'`);
    assert.ok(taken, `${u} is downloaded early but no loader takes it`);
  }
});

test('the service worker installs every start-up file (so the app starts offline)', () => {
  const sw = fs.readFileSync('sw.js', 'utf8');
  const shell = new Set([...sw.slice(sw.indexOf('const SHELL'), sw.indexOf('];', sw.indexOf('const SHELL'))).matchAll(/'([^']+)'/g)].map(m => m[1]));
  const need = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]).concat(JSON.parse(html.match(/window\.__pre=\{\};(\[[^\]]+\])/)[1]));
  assert.deepEqual(need.filter(f => !shell.has(f)), []);
});
