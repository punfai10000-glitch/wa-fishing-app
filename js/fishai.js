// Automatic fish ID from a photo (Chloe, 16 Dec: "the camera should find the fish, not ask people about its shape").
// Three ways, all optional and clearly labelled:
//  • iNaturalist's computer vision (best for Australian marine species): the photo is uploaded to iNaturalist and
//    needs the person's own iNaturalist API token (they copy it from inaturalist.org/users/api_token; it lasts 24 h).
//  • Google Lens: the photo opens in Google Lens in a new tab.
//  • On-phone AI (js/fishai-local.js): the photo never leaves the phone.
import * as store from './storage.js';

// shrink the photo before it goes anywhere: 1024 px on the long side, JPEG
export async function shrink(file, max = 1024) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return await new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.88));
}

// ---------- iNaturalist ----------
const TOKEN_KEY = 'inatToken';
export const TOKEN_PAGE = 'https://www.inaturalist.org/users/api_token';
export function inatToken() {
  const t = store.get(TOKEN_KEY);
  return t && Date.now() - t.at < 23.5 * 3600e3 ? t.v : null;   // iNaturalist tokens last 24 h
}
export function setInatToken(raw) {
  // accept the whole page text ({"api_token":"…"}) or just the token
  const m = String(raw || '').match(/"api_token"\s*:\s*"([^"]+)"/) || String(raw || '').trim().match(/^(eyJ[\w-]+\.[\w-]+\.[\w-]+)$/);
  if (!m) return false;
  store.set(TOKEN_KEY, { v: m[1], at: Date.now() });
  return true;
}
export function forgetInatToken() { store.remove(TOKEN_KEY); }

/** Ask iNaturalist's computer vision. Returns [{ name, common, score, photo, url, rank }] best first. */
export async function inatIdentify(blob, { lat, lng, date } = {}) {
  const tok = inatToken(); if (!tok) throw Object.assign(new Error('no token'), { code: 'token' });
  const fd = new FormData();
  fd.append('image', blob, 'fish.jpg');
  if (Number.isFinite(lat) && Number.isFinite(lng)) { fd.append('lat', lat.toFixed(3)); fd.append('lng', lng.toFixed(3)); }
  fd.append('observed_on', new Date(date || Date.now()).toISOString().slice(0, 10));
  const r = await fetch('https://api.inaturalist.org/v1/computervision/score_image', { method: 'POST', headers: { Authorization: tok }, body: fd });
  if (r.status === 401 || r.status === 403) { forgetInatToken(); throw Object.assign(new Error('token expired'), { code: 'token' }); }
  if (!r.ok) throw new Error(`iNaturalist said ${r.status}`);
  const j = await r.json();
  const out = (j.results || []).slice(0, 6).map(x => ({
    name: x.taxon?.name, common: x.taxon?.preferred_common_name || '', rank: x.taxon?.rank,
    score: x.combined_score ?? x.vision_score ?? null, photo: x.taxon?.default_photo?.square_url || null,
    url: x.taxon?.id ? `https://www.inaturalist.org/taxa/${x.taxon.id}` : null
  }));
  if (j.common_ancestor?.taxon) out.ancestor = { name: j.common_ancestor.taxon.name, common: j.common_ancestor.taxon.preferred_common_name || '', rank: j.common_ancestor.taxon.rank };
  return out;
}

// ---------- Google Lens ----------
// Posts the photo to Google Lens in a new tab (the same thing lens.google.com's own upload does).
export function openInLens(blob) {
  const f = new File([blob], 'fish.jpg', { type: 'image/jpeg' });
  const form = document.createElement('form');
  form.action = 'https://lens.google.com/v3/upload'; form.method = 'POST'; form.enctype = 'multipart/form-data'; form.target = '_blank'; form.hidden = true;
  const inp = document.createElement('input'); inp.type = 'file'; inp.name = 'encoded_image';
  try { const dt = new DataTransfer(); dt.items.add(f); inp.files = dt.files; } catch { window.open('https://lens.google.com/', '_blank', 'noopener'); return false; }
  form.append(inp); document.body.append(form); form.submit(); setTimeout(() => form.remove(), 1000);
  return true;
}

// match a scientific name to the app's species list (exact, then same genus)
export function matchLibrary(sci, species) {
  if (!sci) return null;
  const low = sci.toLowerCase();
  return species.find(s => s.scientific?.toLowerCase() === low) || species.find(s => s.scientific?.toLowerCase().startsWith(low + ' ')) || null;
}
