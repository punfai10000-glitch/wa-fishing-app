// localStorage wrapper that never throws (private mode, quota, disabled storage).
const PREFIX = 'wafi.';

export function get(key, fallback = null) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}

// Cloud backup (js/sync.js) needs to know when each setting last changed on this phone.
const MTIME = PREFIX + '__mtime';
const listeners = new Set();
export const onChange = fn => listeners.add(fn);
export function mtimes() { try { return JSON.parse(localStorage.getItem(MTIME) || '{}'); } catch { return {}; } }
function stamp(key, t) { try { const m = mtimes(); m[key] = t; localStorage.setItem(MTIME, JSON.stringify(m)); } catch { /* ignore */ } }

export function set(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); stamp(key, Date.now()); listeners.forEach(f => f(key)); return true; }
  catch { return false; }
}

export function remove(key) {
  try { localStorage.removeItem(PREFIX + key); stamp(key, Date.now()); listeners.forEach(f => f(key)); } catch { /* ignore */ }
}

// write a value that came from the cloud: keeps the cloud's time and doesn't trigger another upload
export function applyRemote(key, value, t) {
  try { if (value === null || value === undefined) localStorage.removeItem(PREFIX + key); else localStorage.setItem(PREFIX + key, JSON.stringify(value)); stamp(key, t); } catch { /* ignore */ }
}

export function favourites() { return new Set(get('favourites', [])); }
export function toggleFavourite(id) {
  const f = favourites();
  f.has(id) ? f.delete(id) : f.add(id);
  set('favourites', [...f]);
  return f.has(id);
}
