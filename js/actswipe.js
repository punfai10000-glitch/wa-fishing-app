// Fishing / Spearfishing as ONE swipeable switch on the map (Chloe, 15 Dec: "combine to one, swipe left or right,
// and make it clear you can swipe"). Shows one mode at a time; swipe it, tap it, or tap the arrows to change.
// The two buttons stay in the page (screen readers and app.js's click handler still use them).
import * as store from './storage.js';
import { shoot, reel } from './sfx.js';

export function initActSwipe(setActivity) {
  const sw = document.querySelector('.mx-bottom .act-switch');
  if (!sw || sw.dataset.swipe) return;
  sw.dataset.swipe = '1'; sw.classList.add('swipe');
  const [shore, spear] = sw.querySelectorAll('button[data-activity]');
  const track = document.createElement('div'); track.className = 'as-track';
  track.append(shore, spear); sw.append(track);
  sw.insertAdjacentHTML('beforeend', `<span class="as-arrow as-prev" aria-hidden="true">‹</span><span class="as-arrow as-next" aria-hidden="true">›</span>
    <span class="as-dots" aria-hidden="true"><i></i><i></i></span>`);
  sw.setAttribute('aria-label', 'Fishing or spearfishing: swipe or tap to switch');
  const cur = () => sw.dataset.active === 'spear' ? 'spear' : 'shore';
  // React at once (Chloe: "not reactive enough"): flip the switch's look this frame, do the heavy map work after it paints
  const go = a => {
    seen();
    if (a === cur() && sw.dataset.active !== 'weather') return;
    sw.dataset.active = a;
    sw.querySelectorAll('button[data-activity]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.activity === a)));
    try { navigator.vibrate?.(a === 'spear' ? [12, 30, 8] : 10); } catch { /* not supported */ }
    (a === 'spear' ? shoot : reel)();
    requestAnimationFrame(() => setTimeout(() => setActivity(a), 0));
  };
  let x0 = null, dx = 0, moved = false, eatClick = false;
  sw.addEventListener('pointerdown', e => { x0 = e.clientX; dx = 0; moved = false; sw.classList.add('dragging', 'pressed'); });
  sw.addEventListener('pointermove', e => {
    if (x0 == null) return;
    dx = e.clientX - x0; if (Math.abs(dx) > 6) { moved = true; sw.classList.remove('pressed'); }
    if (moved && Math.abs(dx) > 40) { const a = dx < 0 ? 'spear' : 'shore'; if (a !== cur()) { x0 = null; sw.classList.remove('dragging'); track.style.removeProperty('--drag'); eatClick = true; setTimeout(() => { eatClick = false; }, 350); go(a); return; } }   // switch as soon as the swipe is clear, no need to lift the finger
    const lim = cur() === 'shore' ? Math.max(-90, Math.min(14, dx)) : Math.min(90, Math.max(-14, dx));   // rubber band at the ends
    track.style.setProperty('--drag', lim + 'px');
  });
  const end = () => {
    if (x0 == null) return;
    sw.classList.remove('dragging', 'pressed'); track.style.removeProperty('--drag');
    if (moved) { eatClick = true; setTimeout(() => { eatClick = false; }, 350); if (dx < -28) go('spear'); else if (dx > 28) go('shore'); }
    x0 = null;
  };
  sw.addEventListener('pointerup', end); sw.addEventListener('pointercancel', end); sw.addEventListener('pointerleave', end);
  // a tap anywhere on it (or on an arrow) switches to the other mode; capture so app.js doesn't re-pick the shown one
  sw.addEventListener('click', e => {
    e.stopPropagation(); e.preventDefault();
    if (eatClick) return;
    if (e.target.closest('.as-prev')) return go('shore');
    if (e.target.closest('.as-next')) return go('spear');
    go(cur() === 'shore' ? 'spear' : 'shore');
  }, true);
  sw.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') go('shore'); if (e.key === 'ArrowRight') go('spear'); });
  // first few visits: nudge it so people see it moves, with a short label
  const seen = () => { store.set('swipeHintSeen', 9); sw.classList.remove('as-hint'); };
  const n = +(store.get('swipeHintSeen') || 0);
  if (n < 3) {
    store.set('swipeHintSeen', n + 1);
    // wait until no card or guide is covering the bottom row
    let tries = 0;
    const show = () => { if (++tries > 60) return; const sh = document.getElementById('sheet'), tip = document.getElementById('ly-hint'); if ((sh && !sh.hidden) || (tip && !tip.hidden && tip.offsetParent)) return setTimeout(show, 1500);
      sw.classList.add('as-hint'); setTimeout(() => sw.classList.remove('as-hint'), 4200); };
    setTimeout(show, 3500);
  }
}
