// Dashboard client interactivity: screen routing (with hash deep-links), the
// upload flow, the blast ritual overlay (driven by the real /api/distribute
// report), account/library filters, a ⌘K command palette, and toasts. All
// server data arrives via the #dash-config JSON island so this stays
// type-narrow at the boundary.

export {}; // module scope — keeps these top-level names out of the global scope

type DestConfig = {
  key: string;
  accounts: number;
  selected: boolean;
  name: string;
  initial: string;
  color: string;
  peak: string;
};
type DashConfig = {
  targetVideoId: string;
  destinations: DestConfig[];
  screenTitles: Record<string, string>;
};
type Timing = "now" | "peak";
type PlatformResult = { platform: string; accountCount: number; scheduledFor: number | null; status: string };
type DistributeReport = {
  succeeded?: number;
  failed?: number;
  totalAccounts?: number;
  results?: PlatformResult[];
  errors?: string[];
};

const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const config = readConfig();
const destByKey = new Map(config.destinations.map((d) => [d.key, d]));

function $(sel: string): HTMLElement | null {
  return document.querySelector(sel);
}
function $$(sel: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(sel));
}

// --- Toasts (replaces every alert()) ---
const toastWrap = $("[data-toasts]");

function toast(message: string, kind: "ok" | "err" = "ok"): void {
  if (!toastWrap) return;
  const el = document.createElement("div");
  el.className = kind === "err" ? "toast err" : "toast";
  const icon = document.createElement("span");
  icon.textContent = kind === "err" ? "⚠️" : "🙏";
  const text = document.createElement("span");
  text.textContent = message;
  el.appendChild(icon);
  el.appendChild(text);
  toastWrap.appendChild(el);
  window.setTimeout(() => {
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    window.setTimeout(() => el.remove(), 400); // fallback if animations are off
  }, 4200);
}

// --- 1. Screen switching, deep-linkable via #hash ---
const SCREENS = ["upload", "accounts", "analytics", "library", "calendar"];
const NAV_ICONS: Record<string, string> = { upload: "⇪", accounts: "👥", analytics: "📊", library: "🎬", calendar: "📅" };
const navButtons = $$("[data-nav]");
const screens = $$("[data-screen]");
const titleEl = $("[data-screen-title]");
const statsAnimated = { done: false };

function showScreen(rawKey: string, updateHash = true): void {
  const key = SCREENS.includes(rawKey) ? rawKey : "upload";
  for (const s of screens) s.hidden = s.dataset.screen !== key;
  for (const b of navButtons) {
    const active = b.dataset.nav === key;
    b.classList.toggle("active", active);
    if (b.classList.contains("dnav")) {
      if (active) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
  }
  if (titleEl) titleEl.textContent = config.screenTitles[key] ?? key;
  if (updateHash) history.replaceState(null, "", key === "upload" ? location.pathname : `#${key}`);
  if (key === "analytics" && !statsAnimated.done) {
    statsAnimated.done = true;
    animateStats();
  }
}

for (const b of navButtons) b.addEventListener("click", () => showScreen(b.dataset.nav ?? "upload"));
window.addEventListener("hashchange", () => showScreen(location.hash.slice(1) || "upload", false));
showScreen(location.hash.slice(1) || "upload", false);

// Count-up for the analytics headline stats ("2.8M", "412", …).
function animateStats(): void {
  if (REDUCED) return;
  for (const el of $$("[data-stat]")) {
    const raw = el.textContent?.trim() ?? "";
    const m = /^([\d.,]+)([KM]?)$/.exec(raw);
    const num = m?.[1];
    if (!num) continue; // non-numeric values (e.g. "TikTok") stay as-is
    const target = Number(num.replace(/,/g, ""));
    if (!Number.isFinite(target)) continue;
    const suffix = m?.[2] ?? "";
    const decimals = num.includes(".");
    const commas = num.includes(",");
    const t0 = performance.now();
    const step = (t: number): void => {
      const p = Math.min(1, (t - t0) / 900);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = target * eased;
      el.textContent = `${decimals ? v.toFixed(1) : commas ? Math.round(v).toLocaleString("en-US") : String(Math.round(v))}${suffix}`;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// Sidebar plan meter fills in on load.
const planBar = $("[data-plan-bar]");
if (planBar) {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      planBar.style.width = `${planBar.dataset.pct ?? 0}%`;
    });
  });
}

// --- 2. Upload flow state ---
const selected = new Map<string, boolean>(config.destinations.map((d) => [d.key, d.selected]));
let timing: Timing = "peak";

const countEl = $("[data-selected-count]");
const blastBtn = document.querySelector<HTMLButtonElement>("[data-blast]");
const blastLabel = $("[data-blast-label]");

function selectedPlatforms(): string[] {
  return [...selected.entries()].filter(([, on]) => on).map(([key]) => key);
}

function selectedAccountTotal(): number {
  let n = 0;
  for (const key of selectedPlatforms()) n += destByKey.get(key)?.accounts ?? 0;
  return n;
}

function refreshTotals(): void {
  const n = selectedAccountTotal();
  if (countEl) countEl.textContent = `${n} ACCOUNTS`;
  if (blastLabel) blastLabel.textContent = timing === "now" ? `🚀 Blast to ${n} accounts now` : `⏰ Schedule ${n} posts`;
}

// Destination toggles.
for (const btn of $$("[data-dest]")) {
  btn.addEventListener("click", () => {
    const key = btn.dataset.dest ?? "";
    const on = !(selected.get(key) ?? false);
    selected.set(key, on);
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    refreshTotals();
  });
}

// Timing segmented control.
const timingHint = $("[data-timing-hint]");
const HINTS: Record<Timing, string> = {
  peak: "Each platform posts at its own peak: YT 5pm, IG 7pm, TikTok 9pm, X 12pm, FB 6pm (your audience timezones).",
  now: "All posts go out immediately across every selected account.",
};
for (const btn of $$("[data-timing]")) {
  btn.addEventListener("click", () => {
    timing = btn.dataset.timing === "now" ? "now" : "peak";
    for (const b of $$("[data-timing]")) {
      const active = b.dataset.timing === timing;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    }
    if (timingHint) timingHint.textContent = HINTS[timing];
    refreshTotals();
  });
}

// AI remix toggle (visual demo toggle, but honest about being on/off).
const aiToggle = $("[data-ai-toggle]");
aiToggle?.addEventListener("click", () => {
  const on = aiToggle.getAttribute("aria-checked") !== "true";
  aiToggle.setAttribute("aria-checked", String(on));
  toast(on ? "AI remix back on. Captions get the native-tone treatment." : "AI remix off — your words ship verbatim.");
});

// --- 3. Dropzone: click / keyboard / drag-and-drop ---
const dropzone = $("[data-dropzone]");
const fileInput = dropzone?.querySelector<HTMLInputElement>("[data-file-input]") ?? null;

function showPickedFile(f: File): void {
  $("[data-drop-idle]")?.setAttribute("hidden", "");
  $("[data-drop-ready]")?.removeAttribute("hidden");
  const name = $("[data-drop-name]");
  if (name) name.textContent = f.name;
  const meta = $("[data-drop-meta]");
  if (meta) meta.textContent = `${(f.size / 1024 / 1024).toFixed(1)} MB · ready to remix`;
  toast(`"${f.name}" locked and loaded.`);
}

if (dropzone && fileInput) {
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    const f = fileInput.files?.[0];
    if (f) showPickedFile(f);
  });
  for (const ev of ["dragenter", "dragover"]) {
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.add("drag");
    });
  }
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag");
    const f = (e as DragEvent).dataTransfer?.files?.[0];
    if (f) showPickedFile(f);
  });
}

// Title character counter.
const titleInput = document.querySelector<HTMLInputElement>("[data-title-input]");
const titleCount = $("[data-title-count]");
titleInput?.addEventListener("input", () => {
  if (titleCount) titleCount.textContent = `${titleInput.value.length}/100`;
});

// --- 4. The blast ritual: fire the real endpoint behind a staged overlay ---
const overlay = $("[data-blast-overlay]");
const stageProgress = $('[data-blast-stage="progress"]');
const stageReport = $('[data-blast-stage="report"]');
const blastRows = $("[data-blast-rows]");
const blastBar = $("[data-blast-bar]");
const blastSub = $("[data-blast-sub]");
let lastFocus: Element | null = null;

function makeRow(d: DestConfig, detail: string): { row: HTMLElement; status: HTMLElement } {
  const row = document.createElement("div");
  row.className = "blast-row";
  const badge = document.createElement("div");
  badge.className = "grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-xs font-extrabold text-white";
  badge.style.background = d.color;
  badge.textContent = d.initial;
  const mid = document.createElement("div");
  mid.className = "min-w-0 flex-1";
  const name = document.createElement("div");
  name.className = "text-[13.5px] font-semibold";
  name.textContent = d.name;
  const sub = document.createElement("div");
  sub.className = "mt-0.5 font-mono text-[10.5px] text-muted";
  sub.textContent = detail;
  mid.appendChild(name);
  mid.appendChild(sub);
  const status = document.createElement("div");
  status.className = "flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted";
  status.textContent = "queued";
  row.appendChild(badge);
  row.appendChild(mid);
  row.appendChild(status);
  return { row, status };
}

function openOverlay(): void {
  if (!overlay) return;
  lastFocus = document.activeElement;
  overlay.hidden = false;
  document.body.style.overflow = "hidden";
  const panel = overlay.querySelector<HTMLElement>(".overlay-panel");
  if (panel) {
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
  }
}

function closeOverlay(): void {
  if (!overlay) return;
  overlay.hidden = true;
  document.body.style.overflow = "";
  if (lastFocus instanceof HTMLElement) lastFocus.focus({ preventScroll: true });
}

function updateBlastProgress(done: number, total: number): void {
  if (blastBar) blastBar.style.width = `${total > 0 ? Math.round((done / total) * 100) : 0}%`;
  if (blastSub) blastSub.textContent = `${done} / ${total} platforms blessed`;
}

function animateBlastRows(dests: DestConfig[], mode: Timing, statuses: HTMLElement[]): Promise<void> {
  return new Promise((resolve) => {
    if (dests.length === 0) {
      resolve();
      return;
    }
    const stepMs = REDUCED ? 0 : 420;
    const settleMs = REDUCED ? 0 : 680;
    let done = 0;
    dests.forEach((d, i) => {
      const status = statuses[i];
      if (!status) return;
      window.setTimeout(() => {
        status.textContent = "";
        const spin = document.createElement("span");
        spin.className = "spinner";
        const label = document.createElement("span");
        label.textContent = "posting";
        status.appendChild(spin);
        status.appendChild(label);
      }, i * stepMs);
      window.setTimeout(() => {
        status.textContent = mode === "peak" ? `⏰ ${d.peak}` : "✓ live";
        status.style.color = "var(--ok)";
        status.closest(".blast-row")?.classList.add("done");
        done += 1;
        updateBlastProgress(done, dests.length);
        if (done === dests.length) resolve();
      }, i * stepMs + settleMs);
    });
  });
}

function confettiBurst(): void {
  if (REDUCED || !overlay) return;
  const panel = overlay.querySelector<HTMLElement>(".overlay-panel");
  if (!panel) return;
  const colors = ["#d6f44a", "#a78bfa", "#FF0033", "#C13584", "#1877F2", "#5be38a"];
  for (let i = 0; i < 28; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti";
    piece.style.background = colors[i % colors.length] ?? "#d6f44a";
    piece.style.setProperty("--dx", `${Math.round(Math.random() * 340 - 170)}px`);
    piece.style.setProperty("--dy", `${Math.round(-60 - Math.random() * 200)}px`);
    piece.style.setProperty("--rot", `${Math.round(Math.random() * 640 - 320)}deg`);
    piece.style.animationDelay = `${Math.round(Math.random() * 120)}ms`;
    panel.appendChild(piece);
    window.setTimeout(() => piece.remove(), 1400);
  }
}

function showBlastReport(report: DistributeReport, dests: DestConfig[], mode: Timing): void {
  const rowsEl = $("[data-report-rows]");
  const headline = $("[data-report-headline]");
  const sub = $("[data-report-sub]");
  const errorsEl = $("[data-report-errors]");
  if (rowsEl) {
    rowsEl.textContent = "";
    for (const r of report.results ?? []) {
      const d = destByKey.get(r.platform);
      if (!d) continue;
      const accounts = `${r.accountCount} account${r.accountCount === 1 ? "" : "s"}`;
      const { row, status } = makeRow(d, accounts);
      row.classList.add("done");
      status.style.color = "var(--ok)";
      status.textContent = r.status === "queued" ? `⏰ ${d.peak} slot` : "✓ live now";
      rowsEl.appendChild(row);
    }
  }
  const failed = report.failed ?? 0;
  const total = report.totalAccounts ?? 0;
  const platforms = report.succeeded ?? dests.length;
  if (headline) headline.textContent = failed > 0 ? "Partly blessed." : mode === "now" ? "Gone. Godspeed." : "Locked in. 🙏";
  if (sub) {
    sub.textContent =
      mode === "now"
        ? `${total} posts are live across ${platforms} platform${platforms === 1 ? "" : "s"}. Now we wait for the algorithm gods.`
        : `${total} posts queued across ${platforms} platform${platforms === 1 ? "" : "s"} — each drops at its peak hour.`;
  }
  if (errorsEl) {
    const errors = report.errors ?? [];
    errorsEl.hidden = errors.length === 0;
    errorsEl.textContent = errors.join("\n");
  }
  if (stageProgress) stageProgress.hidden = true;
  if (stageReport) stageReport.hidden = false;
  confettiBurst();
}

async function runBlast(): Promise<void> {
  if (!blastBtn) return;
  const videoId = blastBtn.dataset.video ?? "";
  const keys = selectedPlatforms();
  if (!videoId) {
    toast("No video to send — upload one (or load the demo data) first.", "err");
    return;
  }
  if (keys.length === 0) {
    toast("Pick at least one destination.", "err");
    return;
  }
  const dests = keys.map((k) => destByKey.get(k)).filter((d): d is DestConfig => Boolean(d));

  // Reset overlay to the progress stage and build a row per platform.
  if (stageProgress) stageProgress.hidden = false;
  if (stageReport) stageReport.hidden = true;
  updateBlastProgress(0, dests.length);
  const statuses: HTMLElement[] = [];
  if (blastRows) {
    blastRows.textContent = "";
    for (const d of dests) {
      const { row, status } = makeRow(d, `${d.accounts} account${d.accounts === 1 ? "" : "s"}`);
      blastRows.appendChild(row);
      statuses.push(status);
    }
  }
  openOverlay();
  blastBtn.disabled = true;

  // Fire the real request while the ritual animates; join both before reporting.
  const request = fetch("/api/distribute", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ videoId, platforms: keys, timing }),
  }).then(async (res) => {
    const body = (await res.json().catch(() => ({}))) as DistributeReport & { error?: string };
    if (!res.ok) throw new Error(body.error ?? "distribution failed");
    return body;
  });

  try {
    const [report] = await Promise.all([request, animateBlastRows(dests, timing, statuses)]);
    showBlastReport(report, dests, timing);
  } catch (e) {
    closeOverlay();
    toast(`Couldn't distribute: ${e instanceof Error ? e.message : String(e)}`, "err");
  } finally {
    blastBtn.disabled = false;
  }
}

blastBtn?.addEventListener("click", () => void runBlast());
$("[data-blast-close]")?.addEventListener("click", closeOverlay);
$("[data-blast-calendar]")?.addEventListener("click", () => {
  closeOverlay();
  showScreen("calendar");
});
overlay?.addEventListener("click", (e) => {
  if (e.target === overlay) closeOverlay();
});

// --- 5. Accounts: group chips + search actually filter the grid ---
const accSearch = document.querySelector<HTMLInputElement>("[data-acc-search]");
let accGroup = "all";

function applyAccountFilters(): void {
  const q = (accSearch?.value ?? "").trim().toLowerCase();
  const cards = $$("[data-acc]");
  let visible = 0;
  for (const card of cards) {
    const okGroup = accGroup === "all" || (card.dataset.group ?? "") === accGroup;
    const okQuery = q === "" || (card.dataset.handle ?? "").includes(q);
    const show = okGroup && okQuery;
    card.style.display = show ? "" : "none";
    if (show) visible += 1;
  }
  const none = $("[data-acc-none]");
  if (none) none.hidden = visible > 0 || cards.length === 0;
}

for (const chip of $$("[data-acc-filter]")) {
  chip.addEventListener("click", () => {
    accGroup = chip.dataset.accFilter ?? "all";
    for (const c of $$("[data-acc-filter]")) {
      const active = c === chip;
      c.classList.toggle("active", active);
      c.setAttribute("aria-pressed", String(active));
    }
    applyAccountFilters();
  });
}
accSearch?.addEventListener("input", applyAccountFilters);

// --- 6. Library: status chips + search ---
const libSearch = document.querySelector<HTMLInputElement>("[data-lib-search]");
let libStatus = "all";

function applyLibraryFilters(): void {
  const q = (libSearch?.value ?? "").trim().toLowerCase();
  const cards = $$("[data-video]");
  let visible = 0;
  for (const card of cards) {
    const okStatus = libStatus === "all" || (card.dataset.status ?? "") === libStatus;
    const okQuery = q === "" || (card.dataset.title ?? "").includes(q);
    const show = okStatus && okQuery;
    card.style.display = show ? "" : "none";
    if (show) visible += 1;
  }
  const none = $("[data-lib-none]");
  if (none) none.hidden = visible > 0 || cards.length === 0;
}

for (const chip of $$("[data-lib-filter]")) {
  chip.addEventListener("click", () => {
    libStatus = chip.dataset.libFilter ?? "all";
    for (const c of $$("[data-lib-filter]")) {
      const active = c === chip;
      c.classList.toggle("active", active);
      c.setAttribute("aria-pressed", String(active));
    }
    applyLibraryFilters();
  });
}
libSearch?.addEventListener("input", applyLibraryFilters);

// --- 7. Demo-only actions stay honest ---
for (const btn of $$("[data-connect]")) {
  btn.addEventListener("click", () => toast("Account linking is demo-only in this build — the seed data stands in for it. 🙏"));
}
$("[data-upgrade]")?.addEventListener("click", () => toast("Pro checkout is demo-only here. Imagine unlimited blasts. Feels good, right?"));

// --- 8. Command palette (⌘K / Ctrl+K) + 1–5 screen shortcuts ---
type PaletteItem = { label: string; icon: string; hint?: string; run: () => void };

const palette = $("[data-palette]");
const paletteInput = document.querySelector<HTMLInputElement>("[data-palette-input]");
const paletteList = $("[data-palette-list]");
let paletteIndex = 0;

const paletteItems: PaletteItem[] = [
  ...SCREENS.map((k, i) => ({
    label: config.screenTitles[k] ?? k,
    icon: NAV_ICONS[k] ?? "→",
    hint: String(i + 1),
    run: () => showScreen(k),
  })),
  { label: "Toggle theme", icon: "☀", run: () => document.querySelector<HTMLButtonElement>("[data-theme-toggle]")?.click() },
  {
    label: "Run a blast",
    icon: "🚀",
    run: () => {
      showScreen("upload");
      blastBtn?.focus();
    },
  },
  { label: "Back to landing page", icon: "🏠", run: () => window.location.assign("/") },
];

function filteredPaletteItems(): PaletteItem[] {
  const q = (paletteInput?.value ?? "").trim().toLowerCase();
  return q === "" ? paletteItems : paletteItems.filter((it) => it.label.toLowerCase().includes(q));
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
    btn.addEventListener("mousemove", () => {
      if (paletteIndex !== i) {
        paletteIndex = i;
        renderPalette();
      }
    });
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

$("[data-palette-btn]")?.addEventListener("click", openPalette);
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
    paletteIndex = Math.min(items.length - 1, paletteIndex + 1);
    renderPalette();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    paletteIndex = Math.max(0, paletteIndex - 1);
    renderPalette();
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
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (palette?.hidden === false) closePalette();
    else openPalette();
    return;
  }
  if (e.key === "Escape") {
    if (palette && !palette.hidden) closePalette();
    else if (overlay && !overlay.hidden) closeOverlay();
    return;
  }
  // 1–5 jump between screens when not typing in a field.
  const target = e.target;
  const typing =
    target instanceof HTMLElement &&
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable);
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const idx = Number.parseInt(e.key, 10);
  if (idx >= 1 && idx <= SCREENS.length) {
    const key = SCREENS[idx - 1];
    if (key) showScreen(key);
  }
});

// Initial paint.
refreshTotals();

// --- helpers ---
function readConfig(): DashConfig {
  const el = document.getElementById("dash-config");
  const fallback: DashConfig = { targetVideoId: "", destinations: [], screenTitles: {} };
  if (!el?.textContent) return fallback;
  try {
    return JSON.parse(el.textContent) as DashConfig;
  } catch {
    return fallback;
  }
}
