// Landing page enhancements: scrolled nav, mobile menu, section spy and small
// demos. Everything here is progressive enhancement. The page reads fine
// without it.

export {}; // module scope keeps these top-level names out of the global scope

const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Nav turns solid once it leaves the sky.
const nav = document.querySelector<HTMLElement>(".site-nav");
const onScroll = () => nav?.classList.toggle("scrolled", window.scrollY > 24);
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

// Mobile menu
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

// Highlight the nav link for the section in view.
const spyLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-spy]"));
const spy = new IntersectionObserver((entries) => {
  for (const entry of entries) for (const l of spyLinks) {
    if (l.dataset.spy === entry.target.id) l.classList.toggle("active", entry.isIntersecting);
  }
}, { rootMargin: "-35% 0px -55% 0px" });
for (const l of spyLinks) {
  const section = document.getElementById(l.dataset.spy ?? "");
  if (section) spy.observe(section);
}

// The clip leans toward the pointer.
const altar = document.querySelector<HTMLElement>(".altar");
if (altar && !still && window.matchMedia("(hover: hover)").matches) {
  document.querySelector(".sky")?.addEventListener("pointermove", (e) => {
    const { clientX, clientY } = e as PointerEvent;
    altar.style.setProperty("--px", (clientX / window.innerWidth - 0.5).toFixed(3));
    altar.style.setProperty("--py", (clientY / window.innerHeight - 0.5).toFixed(3));
  });
}

// Sample account rows can be picked, so the halo explains itself.
for (const row of document.querySelectorAll<HTMLElement>("[data-demo]")) row.addEventListener("click", () => row.classList.toggle("on"));

// Plan finder: slide to your numbers and the halo moves to the first plan with
// room for both. Each little clip on a card is one account slot.
const fit = document.querySelector<HTMLFormElement>("[data-fit]");
if (fit) {
  const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-plan]"));
  const verdict = fit.querySelector<HTMLElement>("[data-verdict]")!;
  const sliders = Array.from(fit.querySelectorAll<HTMLInputElement>("input"));
  const update = () => {
    const want: Record<string, number> = {};
    for (const s of sliders) {
      want[s.name] = s.valueAsNumber;
      s.style.setProperty("--at", String((s.valueAsNumber - Number(s.min)) / (Number(s.max) - Number(s.min))));
      fit.querySelector(`[data-out="${s.name}"]`)!.textContent = s.value;
    }
    const { accounts = 0, clips = 0 } = want;
    const room = (card: HTMLElement) => Number(card.dataset.accounts) >= accounts && Number(card.dataset.clips) >= clips;
    const match = cards.find(room);
    for (const card of cards) {
      card.classList.toggle("fits", card === match);
      card.classList.toggle("small", !room(card));
      card.querySelectorAll(".flock i").forEach((slot, i) => slot.classList.toggle("lit", i < accounts));
    }
    const name = verdict.querySelector("b")!;
    // Only touch the live region when the answer changes.
    if (match && name.textContent !== match.dataset.plan) name.textContent = match.dataset.plan!;
  };
  fit.hidden = false;
  fit.addEventListener("input", update);
  fit.addEventListener("submit", (e) => e.preventDefault());
  update();
}
