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
  sw.insertAdjacentHTML('beforeend', `<span class="as-arrow as-prev" aria-hidden="true">‹</span><span class="as-arrow as-next" aria-hidden="true">›</span>`);
  // Slide switch (Chloe, 15 Dec: "make it a circle, more interesting, clearer that people can swipe"): the mode
  // you're in is a round knob at one end; the other mode waits as a dashed circle at the far end, with chevrons
  // rippling towards it. Drag the knob across (or tap) to switch.
  const icon = a => (a === 'spear' ? spear : shore).querySelector('svg')?.outerHTML || '';
  const ui = document.createElement('div'); ui.className = 'as2'; ui.setAttribute('aria-hidden', 'true');
  ui.innerHTML = `<span class="as2-ghost"></span><span class="as2-mid"><span class="as2-label"></span><span class="as2-chev"><i>›</i><i>›</i><i>›</i></span></span><span class="as2-knob"><span class="as2-ring"></span></span>`;
  sw.append(ui);
  const knob = ui.querySelector('.as2-knob');
  const paint = () => {
    const a = sw.dataset.active === 'spear' ? 'spear' : 'shore', other = a === 'spear' ? 'shore' : 'spear';
    knob.innerHTML = `<span class="as2-ring"></span>${icon(a)}`;
    ui.querySelector('.as2-ghost').innerHTML = icon(other);
    ui.querySelector('.as2-label').textContent = a === 'spear' ? 'Spear' : 'Fishing';
    ui.querySelectorAll('.as2-chev i').forEach(i => { i.textContent = a === 'spear' ? '‹' : '›'; });
  };
  paint();
  new MutationObserver(paint).observe(sw, { attributes: true, attributeFilter: ['data-active'] });   // app.js can change the mode too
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
    if (moved && Math.abs(dx) > 40) { const a = dx > 0 ? 'spear' : 'shore'; if (a !== cur()) { x0 = null; sw.classList.remove('dragging'); knob.style.removeProperty('--drag'); eatClick = true; setTimeout(() => { eatClick = false; }, 350); go(a); return; } }   // switch as soon as the swipe is clear, no need to lift the finger
    const travel = sw.clientWidth - knob.offsetWidth - 8;
    const lim = cur() === 'shore' ? Math.max(-8, Math.min(travel, dx)) : Math.max(-8, Math.min(travel, -dx));   // knob follows the finger towards the other end
    knob.style.setProperty('--drag', (cur() === 'shore' ? lim : -lim) + 'px');
  });
  const end = () => {
    if (x0 == null) return;
    sw.classList.remove('dragging', 'pressed'); knob.style.removeProperty('--drag');
    if (moved) { eatClick = true; setTimeout(() => { eatClick = false; }, 350); if (dx > 28) go('spear'); else if (dx < -28) go('shore'); }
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
