// Cloud backup: log in with a username + password (Supabase Auth) and your diary, saved spots, map tabs and settings are kept in
// your own rows of a Supabase table, so they survive a new phone, a reinstall or iOS clearing website data.
// Off until CONFIG.SUPABASE_URL and CONFIG.SUPABASE_ANON_KEY are filled in (js/config.js).
// Table + security rules: docs/cloud-backup.sql. Each row: (user_id, key, value jsonb, updated_at).
//   key 's:<setting>' = one setting from storage.js, 'trip:<id>' = one diary entry (value null = deleted).
// Merge: the newer copy of each row wins. The first sync on a phone lets the cloud win, so a fresh install
// (whose defaults are "newer") doesn't overwrite what you saved on your other phone.
import { CONFIG } from './config.js';
import * as store from './storage.js';

// settings worth keeping (caches, hints and API keys stay on the phone)
export const SYNC_KEYS = ['favourites', 'savedPlaces', 'favSpecies', 'targetSpecies', 'recentSpecies', 'layers', 'units', 'vehicle', 'lite',
  'sounds', 'pinnedTabs', 'journeys', 'mapView', 'activity', 'dismissed', 'pipiRegion', 'pipiWorkable', 'pipiVerified',
  'pipiRulesSeen', 'playMotion', 'showOsm'];
const LAST = 'wafi.__lastSync';
// Supabase accounts need an email address, so a username becomes '<username>@<USERNAME_DOMAIN>'. No email is ever
// sent: "Confirm email" must be OFF in Supabase (Authentication → Sign In / Providers → Email).
export const USERNAME_DOMAIN = () => CONFIG.USERNAME_DOMAIN || 'users.wa-fishing.app';
export const cleanName = u => String(u || '').trim().toLowerCase();
export const validName = u => /^[a-z0-9][a-z0-9._-]{2,19}$/.test(u);
const toEmail = u => `${cleanName(u)}@${USERNAME_DOMAIN()}`;
const friendly = m => /invalid login/i.test(m) ? 'Wrong username or password.' : /already registered|already exists/i.test(m) ? 'That username is taken — pick another, or log in.' : /password/i.test(m) && /6|short|weak/i.test(m) ? 'Password must be at least 6 characters.' : m;
const TABLE = 'user_data';

export const enabled = () => !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);

/** Pure merge. local/remote: Map key -> { value, m } (m = ms since epoch). Returns rows to apply here and to upload. */
export function plan(local, remote, firstSync) {
  const apply = [], push = [];
  for (const key of new Set([...local.keys(), ...remote.keys()])) {
    const L = local.get(key), R = remote.get(key);
    if (R && (!L || R.m > L.m || (firstSync && R.m !== L.m))) apply.push({ key, ...R });
    else if (L && (!R || L.m > R.m)) push.push({ key, ...L });
  }
  return { apply, push };
}

let sb = null, user = null, busy = false, lastError = '', pushTimer = 0;
const listeners = new Set();
export const onStatus = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = () => listeners.forEach(f => { try { f(status()); } catch { /* ignore */ } });
export function status() {
  let last = 0; try { last = Number(localStorage.getItem(LAST)) || 0; } catch { /* ignore */ }
  return { enabled: enabled(), user: user ? { name: user.user_metadata?.username || String(user.email || '').split('@')[0] } : null, busy, lastSync: last, error: lastError };
}

function loadLib() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/supabase.js', import.meta.url).href;
    s.onload = () => res(window.supabase); s.onerror = () => rej(new Error('Could not load the sign-in code'));
    document.head.appendChild(s);
  });
}
async function client() {
  if (sb) return sb;
  const lib = await loadLib();
  sb = lib.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { detectSessionInUrl: false, persistSession: true, autoRefreshToken: true, storageKey: 'wafi-auth' }
  });
  wire(sb);
  return sb;
}

// Listeners are wired the first time the sign-in library loads (at start-up only if you're already signed in,
// otherwise when you open log in / sign up), so the 218 KB library isn't downloaded for everyone (bug sweep 22 Dec: map load speed).
let wired = false;
function wire(c) {
  if (wired) return; wired = true;
  c.auth.onAuthStateChange((_e, session) => {
    const was = user?.id; user = session?.user || null; notify();
    if (user && user.id !== was) syncNow();
  });
  store.onChange(k => { if (user && SYNC_KEYS.includes(k)) schedulePush(); });
  import('./diary.js').then(d => d.onDiaryChange(() => user && schedulePush()));
  let lastVis = 0;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && user && Date.now() - lastVis > 60000) { lastVis = Date.now(); syncNow(); } });
  addEventListener('online', () => user && syncNow());
}

export async function initSync() {
  if (!enabled()) return;
  let saved = false; try { saved = !!localStorage.getItem('wafi-auth'); } catch { /* ignore */ }
  if (!saved) { notify(); return; }   // never signed in on this device: load the library later, only if needed
  try {
    const c = await client();
    const { data } = await c.auth.getSession();
    user = data.session?.user || null;
    notify();
    if (user) syncNow();
  } catch (e) { lastError = e.message; notify(); }
}

export async function logIn(username, password) {
  lastError = '';
  const u = cleanName(username);
  if (!validName(u)) return fail('Username: 3–20 letters or numbers (. _ - allowed).');
  const c = await client();
  const { error } = await c.auth.signInWithPassword({ email: toEmail(u), password });
  return error ? fail(friendly(error.message)) : true;
}

export async function signUp(username, password) {
  lastError = '';
  const u = cleanName(username);
  if (!validName(u)) return fail('Username: 3–20 letters or numbers (. _ - allowed).');
  if (String(password).length < 6) return fail('Password must be at least 6 characters.');
  const c = await client();
  const { data, error } = await c.auth.signUp({ email: toEmail(u), password, options: { data: { username: u } } });
  if (error) return fail(friendly(error.message));
  if (!data.session) return fail('Account made, but Supabase is asking for email confirmation — turn off "Confirm email" in Supabase, then log in.');
  return true;
}
function fail(msg) { lastError = msg; notify(); return false; }

export async function signOut() {
  const c = await client();
  await c.auth.signOut();
  user = null; try { localStorage.removeItem(LAST); } catch { /* ignore */ }
  notify();   // your data stays on this phone; it just stops backing up
}

function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow(), 3000); }

async function gatherLocal() {
  const out = new Map(), mt = store.mtimes();
  for (const k of SYNC_KEYS) {
    const v = store.get(k, null), m = mt[k] || 0;
    if (v !== null || m) out.set('s:' + k, { value: v, m });
  }
  const d = await import('./diary.js');
  for (const t of await d.listTrips()) out.set('trip:' + t.id, { value: t, m: t._m || t.t || 1 });
  for (const [id, m] of Object.entries(d.tombstones())) if (!out.has('trip:' + id)) out.set('trip:' + id, { value: null, m });
  return out;
}

async function fetchRemote(c) {
  const out = new Map();
  for (let from = 0; ; from += 500) {
    const { data, error } = await c.from(TABLE).select('key,value,updated_at').range(from, from + 499);
    if (error) throw error;
    for (const r of data) out.set(r.key, { value: r.value, m: Date.parse(r.updated_at) });
    if (data.length < 500) return out;
  }
}

export async function syncNow() {
  if (!enabled() || !user || busy) return;
  busy = true; lastError = ''; notify();
  try {
    const c = await client();
    let first = true; try { first = !Number(localStorage.getItem(LAST)); } catch { /* ignore */ }
    const [local, remote] = await Promise.all([gatherLocal(), fetchRemote(c)]);
    const { apply, push } = plan(local, remote, first);
    const d = await import('./diary.js');
    let settingsChanged = false;
    for (const r of apply) {
      if (r.key.startsWith('s:')) { store.applyRemote(r.key.slice(2), r.value, r.m); settingsChanged = true; }
      else if (r.key.startsWith('trip:')) { if (r.value) await d.putRemoteTrip(r.value); else await d.deleteRemoteTrip(r.key.slice(5), r.m); }
    }
    for (let i = 0; i < push.length; i += 20) {   // small batches: diary photos make rows ~100 KB
      const rows = push.slice(i, i + 20).map(r => ({ user_id: user.id, key: r.key, value: r.value, updated_at: new Date(r.m).toISOString() }));
      const { error } = await c.from(TABLE).upsert(rows, { onConflict: 'user_id,key' });
      if (error) throw error;
    }
    try { localStorage.setItem(LAST, String(Date.now())); } catch { /* ignore */ }
    if (apply.length) dispatchEvent(new CustomEvent('wafi-synced', { detail: { settingsChanged, applied: apply.length } }));
    // settings restored from the cloud: reload once so the map, tabs and filters pick them up
    if (settingsChanged) { let done = false; try { done = sessionStorage.getItem('wafi.syncReload') === '1'; sessionStorage.setItem('wafi.syncReload', '1'); } catch { /* ignore */ } if (!done) location.reload(); }
  } catch (e) { lastError = e.message || String(e); }
  busy = false; notify();
}
