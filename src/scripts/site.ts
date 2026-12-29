// Public page chrome: solid nav after scrolling, mobile menu, section spy, and
// the crew that lives on every page. Everything here is progressive enhancement.
import { hop, line, smooth } from "./brand/clips";
import { bringToLife, enter, isNapping } from "./brand/motion";
import { ripple, spinLogo } from "./brand/reel";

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

// ── The crew on every public page ──────────────────────────────────────────
// Dove swoops across the footer and lands on the name.
const mark = document.querySelector<HTMLElement>(".foot-mark");
const dove = bringToLife(mark?.querySelector<HTMLElement>(".crew") ?? null, { poke: false });
if (mark && dove) {
  const letters = mark.querySelector(".letters");
  const land = () => {
    dove.faceTo(1);
    ripple(letters, 0.84, 9);
  };
  enter(dove, mark, { x: -9999, y: 0 }, async () => {
    const away = dove.host.getBoundingClientRect().left + dove.size * 1.4, s = dove.size;
    dove.put(-away, -s * 1.5);
    dove.faceTo(-1, true);
    await dove.fly([{ x: -away * 0.62, y: -s * 0.75 }, { x: -away * 0.3, y: -s * 1.45 }, { x: -s * 0.5, y: -s * 0.72 }, { x: 0, y: 0 }], Math.min(2.2, 1.1 + away / 1400));
    land();
  }, 0.5);
  // Poke it and it takes a lap.
  dove.host.addEventListener("click", async () => {
    if (dove.busy || isNapping()) return;
    const s = dove.size;
    await dove.fly([{ x: -s * 0.9, y: -s * 0.9 }, { x: -s * 0.2, y: -s * 1.7 }, { x: s * 0.5, y: -s * 0.9 }, { x: 0, y: 0 }], 1.5, smooth);
    land();
  });
}
// Dove misses the landing on the not-found page. Hope waits on setup.
const solo = document.querySelector<HTMLElement>(".solo-card > .crew"), waiting = bringToLife(solo);
if (waiting && solo?.hasAttribute("data-enters") && !isNapping()) {
  const s = waiting.size, away = solo.getBoundingClientRect().left + s * 1.5;
  waiting.fidgets = ["dizzy", "look", "oops"];
  waiting.put(-away, -s * 1.2);
  waiting.faceTo(-1, true);
  window.setTimeout(async () => {
    await waiting.fly([{ x: -away * 0.5, y: -s * 0.8 }, { x: -s * 0.4, y: -s * 0.9 }, { x: 0, y: 0 }], 1.3, t => t);
    waiting.faceTo(1);
    await waiting.play({ ...hop(26, { spin: [[0.17, 0], [0.55, 360, line], [0.6, 360]] }) });
    void waiting.play("dizzy");
  }, 450);
}
// The logo gives one more turn when the bar changes into its solid form.
let turned = 0;
if (nav) new MutationObserver(() => {
  if (performance.now() - turned < 9000 || performance.now() < 3000) return;
  turned = performance.now();
  spinLogo();
}).observe(nav, { attributes: true, attributeFilter: ["class"] });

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
