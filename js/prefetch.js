// Start-up downloads begun by the inline script in index.html (window.__pre), so the data comes down while the
// scripts are still loading. take(url) hands over that download once; later loads fetch normally.
export async function take(url) {
  const p = window.__pre?.[url];
  if (!p) return null;
  delete window.__pre[url];
  try { return await p; } catch { return null; }
}
