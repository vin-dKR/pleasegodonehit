// Landing page enhancements: scrolled nav, mobile menu, section spy, scroll
// reveals, count-up stats, and mouse-tracking card spotlights. Everything here
// is progressive enhancement — the page reads fine without it.

export {}; // module scope — keeps these top-level names out of the global scope

const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// --- 1. Nav: gains a shadow once the page scrolls ---
const nav = document.querySelector<HTMLElement>(".site-nav");
function onScroll(): void {
  nav?.classList.toggle("scrolled", window.scrollY > 8);
}
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

// --- 2. Mobile menu ---
const menuBtn = document.querySelector<HTMLButtonElement>("[data-menu-btn]");
const menu = document.querySelector<HTMLElement>("[data-menu]");
const menuIcon = document.querySelector<HTMLElement>("[data-menu-icon]");

function setMenu(open: boolean): void {
  menu?.classList.toggle("open", open);
  menuBtn?.setAttribute("aria-expanded", String(open));
  menuBtn?.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  if (menuIcon) menuIcon.textContent = open ? "✕" : "☰";
}
menuBtn?.addEventListener("click", () => setMenu(!(menu?.classList.contains("open") ?? false)));
menu?.addEventListener("click", (e) => {
  if (e.target instanceof HTMLElement && e.target.closest("a")) setMenu(false);
});

// --- 3. Section spy: highlight the nav link for the section in view ---
const spyLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-spy]"));
if (spyLinks.length > 0) {
  const spy = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const l of spyLinks) l.classList.toggle("active", l.dataset.spy === entry.target.id);
      }
    },
    { rootMargin: "-35% 0px -55% 0px" },
  );
  for (const l of spyLinks) {
    const section = document.getElementById(l.dataset.spy ?? "");
    if (section) spy.observe(section);
  }
}

// --- 4. Scroll reveals (elements opt in with .reveal, staggered via --i) ---
const revealEls = Array.from(document.querySelectorAll<HTMLElement>(".reveal"));
if (REDUCED) {
  for (const el of revealEls) el.classList.add("in");
} else {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      }
    },
    { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
  );
  for (const el of revealEls) io.observe(el);
}

// --- 5. Count-up stats (server renders the final value as the fallback) ---
function formatCount(v: number, fmt: string): string {
  if (fmt === "compact") {
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
    return String(Math.round(v));
  }
  return Math.round(v).toLocaleString("en-US");
}

function animateCount(el: HTMLElement): void {
  const target = Number(el.dataset.count ?? "0");
  if (!Number.isFinite(target)) return;
  const fmt = el.dataset.countFormat ?? "comma";
  const suffix = el.dataset.countSuffix ?? "";
  const duration = 1300;
  const t0 = performance.now();
  const frame = (t: number): void => {
    const p = Math.min(1, (t - t0) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = `${formatCount(target * eased, fmt)}${suffix}`;
    if (p < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

const countEls = Array.from(document.querySelectorAll<HTMLElement>("[data-count]"));
if (!REDUCED && countEls.length > 0) {
  const seen = new WeakSet<Element>();
  const counter = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting && !seen.has(e.target)) {
          seen.add(e.target);
          animateCount(e.target as HTMLElement);
          counter.unobserve(e.target);
        }
      }
    },
    { threshold: 0.5 },
  );
  for (const el of countEls) counter.observe(el);
}

// --- 6. Mouse-tracking spotlight on .spot cards ---
for (const el of document.querySelectorAll<HTMLElement>(".spot")) {
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  });
}
