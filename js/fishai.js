// Automatic fish ID from a photo (Chloe, 16 Dec: "the camera should find the fish, not ask people about its shape").
// No sign-in for any of them (Chloe, 17 Dec):
//  • Google Lens: the photo opens in Google Lens in a new tab.
//  • Seek by iNaturalist: iNaturalist's free app, no account; you pick the photo from your camera roll there.

// shrink the photo before it goes anywhere: 1024 px on the long side, JPEG
export async function shrink(file, max = 1024) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return await new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.88));
}

// ---------- Seek by iNaturalist ----------
// iNaturalist's photo-recognition API isn't open to other apps (iNaturalist staff: "There is no public API for
// iNaturalist's vision model"), and the earlier key-pasting route was too much trouble (Chloe, 17 Dec). Their free Seek app
// identifies photos with no account, so the app links to it instead.
export const SEEK = { ios: 'https://apps.apple.com/app/id1353224144', page: 'https://www.inaturalist.org/pages/seek_app' };
export const seekLink = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ? SEEK.ios : SEEK.page;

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
