// Dashboard client interactivity: screen switching + the upload flow (destination
// selection, timing, and firing a real /api/distribute blast). All server data is
// read from the #dash-config JSON island so this stays type-narrow at the boundary.

type DestConfig = { key: string; accounts: number; selected: boolean };
type DashConfig = {
  targetVideoId: string;
  destinations: DestConfig[];
  screenTitles: Record<string, string>;
};

const config = readConfig();

// --- 1. Sidebar screen switching ---
const navButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-nav]"));
const screens = Array.from(document.querySelectorAll<HTMLElement>("[data-screen]"));
const titleEl = document.querySelector<HTMLElement>("[data-screen-title]");

function showScreen(key: string): void {
  for (const s of screens) s.hidden = s.dataset.screen !== key;
  for (const b of navButtons) {
    const active = b.dataset.nav === key;
    b.style.background = active ? "var(--acc)" : "transparent";
    b.style.color = active ? "var(--acc-ink)" : "var(--muted)";
  }
  if (titleEl) titleEl.textContent = config.screenTitles[key] ?? key;
}

for (const b of navButtons) {
  b.addEventListener("click", () => showScreen(b.dataset.nav ?? "upload"));
}

// --- 2. Upload flow state ---
const selected = new Map<string, boolean>(config.destinations.map((d) => [d.key, d.selected]));
const accountsByKey = new Map<string, number>(config.destinations.map((d) => [d.key, d.accounts]));
let timing: "now" | "peak" = "peak";

const countEl = document.querySelector<HTMLElement>("[data-selected-count]");
const blastBtn = document.querySelector<HTMLButtonElement>("[data-blast]");

function selectedCount(): number {
  let n = 0;
  for (const [key, on] of selected) if (on) n += accountsByKey.get(key) ?? 0;
  return n;
}

function refreshTotals(): void {
  const n = selectedCount();
  if (countEl) countEl.textContent = `${n} ACCOUNTS`;
  if (blastBtn) blastBtn.textContent = timing === "now" ? `🚀 Blast to ${n} accounts` : `⏰ Schedule ${n} posts`;
}

// Destination toggles.
for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-dest]")) {
  btn.addEventListener("click", () => {
    const key = btn.dataset.dest ?? "";
    const on = !(selected.get(key) ?? false);
    selected.set(key, on);
    btn.style.borderColor = on ? "color-mix(in oklch, var(--acc) 55%, var(--line))" : "var(--line)";
    const check = btn.querySelector<HTMLElement>("[data-check]");
    if (check) {
      check.style.background = on ? "var(--acc)" : "transparent";
      check.style.color = on ? "var(--acc-ink)" : "transparent";
      check.style.borderColor = on ? "color-mix(in oklch, var(--acc) 55%, var(--line))" : "var(--line)";
    }
    refreshTotals();
  });
}

// Timing toggle.
const timingHint = document.querySelector<HTMLElement>("[data-timing-hint]");
const HINTS: Record<"now" | "peak", string> = {
  peak: "Each platform posts at its own peak: YT 5pm, IG 7pm, TikTok 9pm, X 12pm, FB 6pm (your audience timezones).",
  now: "All posts go out immediately across every selected account.",
};
for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-timing]")) {
  btn.addEventListener("click", () => {
    timing = btn.dataset.timing === "now" ? "now" : "peak";
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-timing]")) {
      const active = b.dataset.timing === timing;
      b.style.background = active ? "var(--acc)" : "var(--surface)";
      b.style.color = active ? "var(--acc-ink)" : "var(--muted)";
      b.style.borderColor = active ? "var(--acc)" : "var(--line)";
    }
    if (timingHint) timingHint.textContent = HINTS[timing];
    refreshTotals();
  });
}

// --- 3. Fire the blast against the real endpoint ---
blastBtn?.addEventListener("click", async () => {
  const videoId = blastBtn.dataset.video ?? "";
  const platforms = [...selected.entries()].filter(([, on]) => on).map(([key]) => key);
  if (!videoId) {
    alert("Upload a video first 🙏");
    return;
  }
  if (platforms.length === 0) {
    alert("Pick at least one destination.");
    return;
  }

  const original = blastBtn.textContent;
  blastBtn.disabled = true;
  blastBtn.textContent = "Distributing…";
  try {
    const res = await fetch("/api/distribute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ videoId, platforms, timing }),
    });
    const report = (await res.json()) as { totalAccounts?: number; succeeded?: number; failed?: number };
    if (!res.ok) throw new Error("distribution failed");
    const where = report.succeeded ?? platforms.length;
    alert(
      timing === "now"
        ? `Blasting to ${report.totalAccounts ?? 0} accounts across ${where} platforms. Godspeed. 🙏`
        : `${report.totalAccounts ?? 0} posts queued for each platform's peak hour. 🙏`,
    );
  } catch (e) {
    alert(`Couldn't distribute: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    blastBtn.disabled = false;
    blastBtn.textContent = original;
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
