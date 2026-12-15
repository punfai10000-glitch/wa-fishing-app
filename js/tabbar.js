import { tap } from './sfx.js';
// Livelier bottom tabs (Chloe, 15 Dec): a pill slides to the chosen tab, the icon springs up, a ripple shows the tap,
// phones give a tiny buzz, and tapping the tab you're already on takes you back to the top (or closes the map card).
export function initTabbar({ onRetap } = {}) {
  const bar = document.getElementById('tabbar'); if (!bar) return;
  const ind = bar.querySelector('.tb-ind'), tabs = [...bar.querySelectorAll('a[data-tab]')];
  const place = () => {
    const i = tabs.findIndex(a => a.getAttribute('aria-current') === 'page');
    if (!ind) return;
    if (i < 0) { ind.style.opacity = 0; return; }
    const a = tabs[i], r = a.getBoundingClientRect(), br = bar.getBoundingClientRect();
    ind.style.opacity = 1; ind.style.width = r.width + 'px'; ind.style.transform = `translateX(${r.left - br.left}px)`;
  };
  new MutationObserver(place).observe(bar, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
  addEventListener('resize', place); requestAnimationFrame(place);
  bar.addEventListener('pointerdown', e => {
    const a = e.target.closest('a[data-tab]'); if (!a) return;
    const r = a.getBoundingClientRect(), rp = document.createElement('span');
    rp.className = 'tb-ripple'; rp.style.left = (e.clientX - r.left) + 'px'; rp.style.top = (e.clientY - r.top) + 'px';
    a.append(rp); setTimeout(() => rp.remove(), 520);
    try { navigator.vibrate?.(8); } catch { /* not supported */ }
    tap();
  });
  bar.addEventListener('click', e => {
    const a = e.target.closest('a[data-tab]'); if (!a) return;
    a.classList.remove('tb-bounce'); void a.offsetWidth; a.classList.add('tb-bounce');
    if (a.getAttribute('aria-current') === 'page') { e.preventDefault(); onRetap?.(a.dataset.tab); }
  });
}
