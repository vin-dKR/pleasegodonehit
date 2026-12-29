import { all } from "./workspace";

const SCREENS = ["upload", "accounts", "analytics", "library", "calendar"];
const NAV_ICONS: Record<string, string> = { upload: "⇪", accounts: "👥", analytics: "📊", library: "🎬", calendar: "📅" };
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

type PaletteItem = { label: string; icon: string; hint?: string; run: () => void };

const palette = document.querySelector<HTMLElement>("[data-palette]");
const paletteInput = document.querySelector<HTMLInputElement>("[data-palette-input]");
const paletteList = document.querySelector<HTMLElement>("[data-palette-list]");
let paletteIndex = 0;

const paletteItems: PaletteItem[] = [
  ...SCREENS.map((k, i) => ({
    label: titles[k] ?? k,
    icon: NAV_ICONS[k] ?? "→",
    hint: String(i + 1),
    run: () => showScreen(k),
  })),
  { label: "Toggle theme", icon: "☀", run: () => document.querySelector<HTMLButtonElement>("[data-theme-toggle]")?.click() },
  { label: "Back to landing page", icon: "🏠", run: () => window.location.assign("/") },
];

function filteredPaletteItems(): PaletteItem[] {
  const q = (paletteInput?.value ?? "").trim().toLowerCase();
  return q === "" ? paletteItems : paletteItems.filter((it) => it.label.toLowerCase().includes(q));
}

function highlight(index: number) {
  if (!paletteList || index < 0 || index === paletteIndex) return;
  const old = paletteList.children[paletteIndex];
  const next = paletteList.children[index];
  old?.classList.remove("active");
  old?.setAttribute("aria-selected", "false");
  next?.classList.add("active");
  next?.setAttribute("aria-selected", "true");
  paletteIndex = index;
}

function renderPalette(): void {
  if (!paletteList) return;
  const items = filteredPaletteItems();
  if (paletteIndex >= items.length) paletteIndex = Math.max(0, items.length - 1);
  paletteList.textContent = "";
  items.forEach((it, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = i === paletteIndex ? "pal-item active" : "pal-item";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(i === paletteIndex));
    const ic = document.createElement("span");
    ic.textContent = it.icon;
    const label = document.createElement("span");
    label.textContent = it.label;
    btn.appendChild(ic);
    btn.appendChild(label);
    if (it.hint) {
      const kbd = document.createElement("span");
      kbd.className = "kbd";
      kbd.style.marginLeft = "auto";
      kbd.textContent = it.hint;
      btn.appendChild(kbd);
    }
    btn.addEventListener("click", () => {
      closePalette();
      it.run();
    });
    btn.addEventListener("mouseenter", () => highlight(i));
    paletteList.appendChild(btn);
  });
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "px-4 py-6 text-center text-[13px] text-muted";
    empty.textContent = "Nothing matches. The algorithm giveth not.";
    paletteList.appendChild(empty);
  }
}

function openPalette(): void {
  if (!palette) return;
  palette.hidden = false;
  paletteIndex = 0;
  if (paletteInput) paletteInput.value = "";
  renderPalette();
  paletteInput?.focus();
}

function closePalette(): void {
  if (palette) palette.hidden = true;
}

document.querySelector("[data-palette-btn]")?.addEventListener("click", openPalette);
palette?.addEventListener("click", (e) => {
  if (e.target === palette) closePalette();
});
paletteInput?.addEventListener("input", () => {
  paletteIndex = 0;
  renderPalette();
});
paletteInput?.addEventListener("keydown", (e) => {
  const items = filteredPaletteItems();
  if (e.key === "ArrowDown") {
    e.preventDefault();
    highlight(Math.min(items.length - 1, paletteIndex + 1));
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    highlight(Math.max(0, paletteIndex - 1));
  } else if (e.key === "Enter") {
    e.preventDefault();
    const item = items[paletteIndex];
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
    if (palette?.hidden === false) closePalette();
    else openPalette();
    return;
  }
  if (e.key === "Escape") {
    if (palette && !palette.hidden) closePalette();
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
