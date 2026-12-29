// Swaps the mascot, lettering and tile everywhere on the page. Preview only.
import { BRAND, LETTERING, MASCOTS, lineSvg, mascotSvg, stackSvg, type LetteringName, type MascotName, type Mood } from ".";

const KEY = "pgoh-logo-lab";
const lab = document.querySelector<HTMLElement>("[data-lab]");
if (lab) {
  const form = lab.querySelector("form")!;
  const state = { ...BRAND, closed: innerWidth < 768 };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<typeof state>;
    if (saved.mascot && saved.mascot in MASCOTS) state.mascot = saved.mascot;
    if (saved.lettering && saved.lettering in LETTERING) state.lettering = saved.lettering;
    if (typeof saved.tile === "boolean") state.tile = saved.tile;
    if (typeof saved.closed === "boolean") state.closed = saved.closed;
  } catch { /* storage is optional */ }

  const apply = (pop: boolean) => {
    document.documentElement.dataset.mascot = state.mascot;
    for (const node of document.querySelectorAll<HTMLElement>("[data-masc]")) {
      const tile = node.dataset.masc === "tile" || (node.dataset.masc === "auto" && state.tile);
      node.innerHTML = mascotSvg(state.mascot, { tile, mood: node.dataset.mood as Mood, simple: "simple" in node.dataset });
      node.toggleAttribute("data-tiled", tile);
      if (pop) node.animate([{ transform: "scale(.7)", opacity: 0.2 }, { transform: "scale(1)", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,1.4,.4,1)" });
    }
    for (const node of document.querySelectorAll<HTMLElement>("[data-letters]")) node.innerHTML = (node.dataset.letters === "line" ? lineSvg : stackSvg)(state.lettering);
    document.documentElement.dataset.lettering = state.lettering;
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) icon.href = "data:image/svg+xml," + encodeURIComponent(mascotSvg(state.mascot, { tile: true, simple: true }).replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'));
    lab.querySelector("[data-lab-idea]")!.textContent = MASCOTS[state.mascot].idea;
    lab.classList.toggle("closed", state.closed);
    lab.querySelector("[data-lab-toggle]")!.setAttribute("aria-expanded", String(!state.closed));
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* optional */ }
  };
  for (const input of form.querySelectorAll("input")) input.checked = input.value === (input.name === "tile" ? (state.tile ? "1" : "0") : state[input.name as "mascot" | "lettering"]);
  form.addEventListener("change", () => {
    const data = new FormData(form);
    state.mascot = data.get("mascot") as MascotName;
    state.lettering = data.get("lettering") as LetteringName;
    state.tile = data.get("tile") === "1";
    apply(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  });
  lab.querySelector("[data-lab-toggle]")!.addEventListener("click", () => { state.closed = !state.closed; apply(false); });
  apply(false);
}
