import { CAST } from "./brand";
import { bringToLife, canMove, crewNode, isNapping, setNap } from "./brand/motion";
import type { IconName } from "./icons";
import { all, append, el, icon } from "./workspace";

const SCREENS = ["upload", "accounts", "analytics", "library", "calendar"];
const titles = JSON.parse(document.getElementById("dash-config")!.textContent!) as Record<string, string>;
const sections = all("[data-screen]");
const nav = all("[data-nav]");
let active = "";
let changed: () => void = () => {};

export const currentScreen = () => active;

export function showScreen(rawKey: string) {
  const key = SCREENS.includes(rawKey) ? rawKey : "upload";
  if (active === key) return;
  for (const section of sections) {
    if (section.dataset.screen === active) {
      for (const video of section.querySelectorAll("video")) {
        if (!video.paused) video.pause();
      }
    }
    section.hidden = section.dataset.screen !== key;
  }
  active = key;
  for (const b of nav) {
    const selected = b.dataset.nav === key;
    b.classList.toggle("active", selected);
    if (selected) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  document.querySelector("[data-screen-title]")!.textContent = titles[key] || key;
  const hash = key === "upload" ? "" : "#" + key;
  if (location.hash !== hash) history.replaceState(null, "", location.pathname + location.search + hash);
  changed();
  window.scrollTo({top: 0, behavior: "instant"});
}
export function startNavigation(onChange: () => void) {
  changed = onChange;
  for (const b of [...nav, ...all("[data-go]")]) {
    b.onclick = () => showScreen(b.dataset.nav || b.dataset.go || "upload");
  }
  window.addEventListener("hashchange", () => showScreen(location.hash.slice(1)));
  showScreen(location.hash.slice(1));
}

type PaletteItem = { label: string; icon: IconName; hint?: string; group?: string; run: () => void };

const palette = document.querySelector<HTMLElement>("[data-palette]")!;
const paletteInput = document.querySelector<HTMLInputElement>("[data-palette-input]")!;
const paletteList = document.querySelector<HTMLElement>("[data-palette-list]")!;
let paletteIndex = 0;
let paletteItems: PaletteItem[] = [];
let returnTo: Element | null = null;
let extras: () => PaletteItem[] = () => [];
export function paletteSource(source: () => PaletteItem[]) { extras = source; }

const screens: PaletteItem[] = SCREENS.map((k, i) => ({
  label: k === "upload" ? "Upload" : titles[k] ?? k, icon: k as IconName, hint: String(i + 1), group: "Go to", run: () => showScreen(k),
}));
const chores: PaletteItem[] = [
  { label: "Toggle theme", icon: "sun", run: () => (all("[data-theme-toggle]").find(b => b.offsetWidth) ?? all("[data-theme-toggle]")[0])?.click() },
  { label: "Back to landing page", icon: "home", run: () => window.location.assign("/") },
];

function highlight(index: number) {
  const options = paletteList.querySelectorAll<HTMLElement>("[role=option]");
  options[paletteIndex]?.classList.remove("active");
  options[paletteIndex]?.setAttribute("aria-selected", "false");
  paletteIndex = index;
  const next = options[index];
  next?.classList.add("active");
  next?.setAttribute("aria-selected", "true");
  next?.scrollIntoView({ block: "nearest" });
  if (next) paletteInput.setAttribute("aria-activedescendant", next.id);
  else paletteInput.removeAttribute("aria-activedescendant");
}

function renderPalette(): void {
  const q = paletteInput.value.trim().toLowerCase();
  const more = extras();
  const crew: PaletteItem[] = canMove() ? [{ label: isNapping() ? "Wake the crew" : "Let the crew nap", icon: isNapping() ? "eye" : "nap", run: () => setNap(!isNapping()) }] : [];
  const pool = [...screens, ...more.filter(x => !x.group), ...chores, ...crew, ...more.filter(x => x.group)];
  // Clips only join in once you type, so the resting list stays short.
  paletteItems = (q ? pool.filter(it => it.label.toLowerCase().includes(q)) : pool.filter(it => it.group !== "Clips")).slice(0, 40);
  paletteList.replaceChildren();
  let group = "";
  paletteItems.forEach((it, i) => {
    const heading = it.group ?? "Actions";
    if (heading !== group) {
      group = heading;
      const label = el("p", "palette-group", heading);
      label.setAttribute("role", "presentation");
      append(paletteList, label);
    }
    const btn = el("button", "palette-item");
    btn.type = "button";
    btn.id = "palette-" + i;
    btn.tabIndex = -1;
    btn.setAttribute("role", "option");
    append(btn, icon(it.icon), el("span", "", it.label));
    if (it.hint) append(btn, el("kbd", "kbd", it.hint));
    btn.addEventListener("click", () => { closePalette(); it.run(); });
    btn.addEventListener("pointermove", () => { if (paletteIndex !== i) highlight(i); });
    append(paletteList, btn);
  });
  if (!paletteItems.length) {
    const none = el("div", "palette-none");
    const worrier = crewNode(CAST.nothing, "", { brow: -1, mouth: -1 });
    append(none, worrier, el("p", "", "Nothing matches. The algorithm giveth not."));
    append(paletteList, none);
    void bringToLife(worrier)?.play("oops");
  }
  highlight(0);
}

function openPalette(): void {
  returnTo = document.activeElement;
  palette.hidden = false;
  paletteInput.value = "";
  renderPalette();
  paletteInput.focus();
}

function closePalette(): void {
  palette.hidden = true;
  if (returnTo instanceof HTMLElement) returnTo.focus({ preventScroll: true });
}

document.querySelector("[data-palette-btn]")?.addEventListener("click", openPalette);
palette.addEventListener("click", (e) => { if (e.target === palette) closePalette(); });
paletteInput.addEventListener("input", renderPalette);
paletteInput.addEventListener("keydown", (e) => {
  const last = paletteItems.length - 1;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    highlight(paletteIndex >= last ? 0 : paletteIndex + 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    highlight(paletteIndex <= 0 ? Math.max(0, last) : paletteIndex - 1);
  } else if (e.key === "Tab") {
    e.preventDefault();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const item = paletteItems[paletteIndex];
    if (item) {
      closePalette();
      item.run();
    }
  }
});

document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (palette.hidden) openPalette();
    else closePalette();
    return;
  }
  if (e.key === "Escape") {
    if (!palette.hidden) closePalette();
    return;
  }
  // 1–5 jump between screens when not typing in a field.
  const target = e.target;
  const typing =
    target instanceof HTMLElement &&
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable);
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const idx = Number.parseInt(e.key, 10);
  if (idx >= 1 && idx <= SCREENS.length) {
    const key = SCREENS[idx - 1];
    if (key) showScreen(key);
  }
});
