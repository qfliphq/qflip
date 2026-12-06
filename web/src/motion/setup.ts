// Global motion + site-wide runtime bits (CA / Buy / repo come from /api/config at runtime, never baked in).
import { gsap } from 'gsap';
import { setTransition, onPage, onScroll, ease } from '../engine';
import { getConfig } from '../lib/api';

let cfg: Awaited<ReturnType<typeof getConfig>> | null = null;
let cfgP: Promise<typeof cfg> | null = null;
const loadCfg = () => (cfgP ??= getConfig().then((c) => (cfg = c)).catch(() => null));

export function setupMotion() {
  setTransition({
    leave: (c) => gsap.timeline()
      .set(c, { autoAlpha: 1 })
      .fromTo(c.querySelector('.curtain__panel'), { yPercent: 100 }, { yPercent: 0, duration: 0.75, ease: ease.inOut })
      .fromTo(c.querySelector('.curtain__mark'), { rotateX: 0, autoAlpha: 0 }, { rotateX: 720, autoAlpha: 1, duration: 0.75, ease: ease.inOut }, 0),
    enter: (c) => gsap.timeline()
      .to(c.querySelector('.curtain__mark'), { autoAlpha: 0, duration: 0.2 })
      .to(c.querySelector('.curtain__panel'), { yPercent: -100, duration: 0.85, ease: ease.inOut }, 0.05)
      .set(c, { autoAlpha: 0 }),
  });

  // header steps aside while scrolling down, returns on scroll up (one clock: engine scroll feed)
  let lastY = 0;
  onScroll(({ y }) => {
    const h = document.querySelector('[data-hdr]');
    if (!h) return;
    if (Math.abs(y - lastY) < 6) return;
    h.classList.toggle('is-away', y > lastY && y > 120);
    h.classList.toggle('is-solid', y > 40);
    lastY = y;
  });

  onPage(() => {
    let alive = true;
    document.querySelector('[data-hdr]')?.classList.remove('is-away', 'is-solid');
    // the header survives page swaps: keep the active pill in step with the URL
    const here = location.pathname.replace(/\/$/, '') || '/';
    document.querySelectorAll<HTMLAnchorElement>('.hdr__nav a').forEach((a) => {
      const on = (a.getAttribute('href') || '').replace(/\/$/, '') === here || (a.getAttribute('href') === '/' && here === '/');
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.blur();
    });
    loadCfg().then((c) => {
      if (!alive || !c) return;
      const ca = c.ca && /^0x[0-9a-fA-F]{40}$/.test(c.ca) ? c.ca : null;
      document.querySelectorAll<HTMLAnchorElement>('[data-buy]').forEach((a) => {
        if (ca && c.pons) { a.href = c.pons; a.hidden = false; }
      });
      document.querySelectorAll<HTMLElement>('[data-ca-wrap], [data-post-ca]').forEach((w) => { w.hidden = !ca; });
      document.querySelectorAll<HTMLElement>('[data-pre-ca]').forEach((w) => { w.hidden = !!ca; });
      document.querySelectorAll<HTMLElement>('[data-ca-text]').forEach((t) => { if (ca) t.textContent = ca.slice(0, 6) + '…' + ca.slice(-4); });
      document.querySelectorAll<HTMLElement>('[data-ca]').forEach((b) => { if (ca) b.dataset.copy = ca; });
      document.querySelectorAll<HTMLAnchorElement>('[data-repo]').forEach((a) => { if (c.repo) { a.href = c.repo; a.hidden = false; } });
    });
    const onCopy = async (e: Event) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
      if (!b || !b.dataset.copy) return;
      await navigator.clipboard.writeText(b.dataset.copy).catch(() => {});
      const tag = b.querySelector('.ca__tag, [data-copy-tag]');
      if (tag) { const t = tag.textContent; tag.textContent = 'Copied'; setTimeout(() => { tag.textContent = t; }, 1400); }
    };
    document.addEventListener('click', onCopy);
    return () => { alive = false; document.removeEventListener('click', onCopy); };
  });
}
