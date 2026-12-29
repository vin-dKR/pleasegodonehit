// Public page chrome: solid nav after scrolling, mobile menu, section spy.
// Everything here is progressive enhancement.
export {};

const nav = document.querySelector<HTMLElement>(".site-nav");
const onScroll = () => nav?.classList.toggle("scrolled", window.scrollY > 24);
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

const menuBtn = document.querySelector<HTMLButtonElement>("[data-menu-btn]");
const menu = document.querySelector<HTMLElement>("[data-menu]");
function setMenu(open: boolean): void {
  menu?.classList.toggle("open", open);
  nav?.classList.toggle("menu-open", open);
  menuBtn?.setAttribute("aria-expanded", String(open));
  menuBtn?.setAttribute("aria-label", open ? "Close menu" : "Open menu");
}
menuBtn?.addEventListener("click", () => setMenu(!menu?.classList.contains("open")));
menu?.addEventListener("click", (e) => { if (e.target instanceof HTMLElement && e.target.closest("a")) setMenu(false); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !menu?.classList.contains("open")) return;
  setMenu(false);
  menuBtn?.focus();
});
document.addEventListener("click", (e) => {
  if (menu?.classList.contains("open") && e.target instanceof Node && !nav?.contains(e.target)) setMenu(false);
});

// Free-standing mascots glance toward the pointer, then go back to looking up.
if (matchMedia("(hover: hover)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let queued = false;
  addEventListener("pointermove", (e) => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const mascot of document.querySelectorAll<HTMLElement>('.masc[data-masc="free"]')) {
        const box = mascot.getBoundingClientRect();
        if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
        const x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height * 0.4, far = Math.hypot(x, y) || 1;
        const pull = Math.min(1, far / 160);
        mascot.style.setProperty("--lx", (x / far * 2.4 * pull).toFixed(2));
        mascot.style.setProperty("--ly", (y / far * 2.4 * pull + (y > 0 ? 1.4 * pull : 0)).toFixed(2));
      }
    });
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    for (const mascot of document.querySelectorAll<HTMLElement>('.masc[data-masc="free"]')) { mascot.style.removeProperty("--lx"); mascot.style.removeProperty("--ly"); }
  });
}

const spyLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-spy]"));
const spy = new IntersectionObserver((entries) => {
  for (const entry of entries) for (const l of spyLinks) {
    if (l.dataset.spy !== entry.target.id) continue;
    l.classList.toggle("active", entry.isIntersecting);
    if (entry.isIntersecting) l.setAttribute("aria-current", "true");
    else l.removeAttribute("aria-current");
  }
}, { rootMargin: "-35% 0px -55% 0px" });
for (const l of spyLinks) {
  const section = document.getElementById(l.dataset.spy ?? "");
  if (section) spy.observe(section);
}
