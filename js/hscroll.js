// Horizontal strips (fish groups, Best spots days/pills, card buttons) scroll by swiping on a phone. With a mouse
// there's no way to move them (Chloe, 16 Dec: "on laptop I can't scroll to the left"). On mouse/trackpad devices:
// the mouse wheel scrolls them sideways, and ‹ › buttons appear at the ends while there's more to see.
const SEL = '.fx-jump, .sp-days, .sp-pills, .cd-acts';
const fine = matchMedia('(hover: hover) and (pointer: fine)');
function assist(el) {
  if (el.dataset.hs) return; el.dataset.hs = '1';
  el.addEventListener('wheel', e => {
    if (el.scrollWidth <= el.clientWidth + 2 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    el.scrollBy({ left: e.deltaY, behavior: 'auto' }); e.preventDefault();
  }, { passive: false });
  const mk = (dir) => { const b = document.createElement('button'); b.type = 'button'; b.className = `hs-btn hs-${dir}`; b.setAttribute('aria-label', dir === 'l' ? 'Scroll left' : 'Scroll right'); b.textContent = dir === 'l' ? '‹' : '›';
    b.addEventListener('click', e => { e.stopPropagation(); el.scrollBy({ left: (dir === 'l' ? -1 : 1) * el.clientWidth * 0.8, behavior: 'smooth' }); }); return b; };
  const wrap = document.createElement('div'); wrap.className = 'hs-wrap' + (el.classList.contains('fx-jump') ? ' hs-sticky' : '');
  el.parentNode.insertBefore(wrap, el); wrap.append(el, mk('l'), mk('r'));
  const upd = () => { wrap.classList.toggle('can-l', el.scrollLeft > 4); wrap.classList.toggle('can-r', el.scrollLeft + el.clientWidth < el.scrollWidth - 4); };
  el.addEventListener('scroll', upd, { passive: true }); new ResizeObserver(upd).observe(el); upd();
}
export function initHScroll() {
  if (!fine.matches) return;
  const scan = () => document.querySelectorAll(SEL).forEach(assist);
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
}
