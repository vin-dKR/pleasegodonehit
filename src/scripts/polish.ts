import type { Account, Draft, Options } from "../lib/contracts";
import { append, byId, calm, el, icon, network, action } from "./workspace";

// ── Drop anywhere ──────────────────────────────────────────────────────────
export function dropAnywhere(allowed: () => boolean, take: (files: FileList) => void) {
  const veil = byId("drop-veil");
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  let depth = 0;
  const hide = () => { depth = 0; veil.hidden = true; };
  window.addEventListener("dragenter", e => {
    if (!hasFiles(e) || !allowed()) return;
    depth++;
    veil.hidden = false;
  });
  window.addEventListener("dragleave", () => { if (depth && !--depth) hide(); });
  window.addEventListener("dragover", e => {
    // Never let a stray drop replace the app with the video file.
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = allowed() ? "copy" : "none";
  });
  window.addEventListener("drop", e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hide();
    if (allowed() && e.dataTransfer!.files.length) take(e.dataTransfer!.files);
  });
}

// ── App overlay on the stage ───────────────────────────────────────────────
// A rough sketch of where each app puts its text and buttons, so burned-in
// captions stay readable. It never changes the clip.
const overlay = byId("mock");
const switcher = byId<HTMLInputElement>("mock-on");
let last: Parameters<typeof mock> | undefined;
export function mock(draft?: Draft, account?: Account, options?: Options) {
  last = [draft, account, options];
  const fits = !!draft && !!account && account.provider !== "x" && draft.media.height > draft.media.width;
  byId("mock-toggle").hidden = !fits;
  overlay.hidden = !fits || !switcher.checked;
  if (overlay.hidden) return;
  overlay.dataset.app = account!.provider;
  const text = el("div", "mock-text");
  const who = el("span", "mock-who");
  append(who, network(account!.provider, 16), el("b", "", account!.handle));
  const words = account!.provider === "youtube" ? options?.title : options?.caption;
  append(text, who, el("span", words ? "mock-words" : "mock-words none",
    words || (options?.mode === "draft" ? "Caption is written in TikTok" : "Your caption goes here")));
  const side = el("div", "mock-side");
  append(side, icon("heart", 19), icon("comment", 19), icon("share", 19));
  overlay.replaceChildren(text, side);
}
switcher.addEventListener("change", () => { if (last) mock(...last); });

// ── Readiness ──────────────────────────────────────────────────────────────
interface Target { id: string; account?: Account; card?: HTMLElement }
function gaps(card: HTMLElement) {
  const waiting = card.dataset.ready === "false" || !!card.querySelector('[data-ready="false"]');
  return card.querySelectorAll("input:invalid, select:invalid, textarea:invalid, .counter.over").length + (waiting ? 1 : 0);
}

export function readiness(targets: Target[], conflicts: string[], focused: string | undefined, focus: (id: string) => void) {
  const lineup = byId("lineup");
  lineup.hidden = targets.length < 2;
  let open = 0;
  const keep = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.jump : undefined;
  const tabs = targets.map(({ id, account, card }) => {
    const left = card ? gaps(card) : 1;
    if (left) open++;
    const state = card?.querySelector<HTMLElement>(".post-state");
    const text = left ? `${left} to fill in` : "Ready";
    if (state && state.textContent !== text) {
      state.textContent = text;
      state.classList.toggle("done", !left);
    }
    const tab = action("", () => {
      focus(id);
      card?.scrollIntoView({ block: "start", behavior: calm() ? "instant" : "smooth" });
      card?.querySelector<HTMLElement>("input:invalid, select:invalid, textarea:invalid")?.focus({ preventScroll: true });
    }, "jump");
    tab.dataset.jump = id;
    tab.classList.toggle("active", id === focused);
    tab.classList.toggle("done", !left);
    tab.setAttribute("aria-label", `${account?.handle ?? "Missing account"}: ${text}`);
    append(tab, network(account?.provider ?? "", 20), el("span", "", account?.handle ?? "Missing"), el("i"));
    return tab;
  });
  lineup.replaceChildren(...tabs);
  if (keep) lineup.querySelector<HTMLElement>(`[data-jump="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });

  const checks = ["rights", "music", "disclosures"].filter(id => !byId<HTMLInputElement>(id).checked).length;
  const note = conflicts.length ? "Pick one original for " + conflicts.map(c => c.split(" · ")[0]).join(" and ") + "."
    : open ? `${open} ${open === 1 ? "destination needs" : "destinations need"} a few details.`
    : checks ? `${checks} ${checks === 1 ? "check" : "checks"} to go.` : "All set. You’ll see every post before anything goes out.";
  if (byId("ready-note").textContent !== note) byId("ready-note").textContent = note;
  byId("review").classList.toggle("lit", !conflicts.length && !open && !checks);
}

// ── A small blessing once the server accepts a drop ────────────────────────
export function bless() {
  if (calm()) return;
  const scene = el("div", "blessing");
  scene.setAttribute("aria-hidden", "true");
  append(scene, el("span", "blessing-rays"), el("span", "blessing-halo"), el("span", "blessing-clip"));
  append(document.body, scene);
  window.setTimeout(() => scene.remove(), 1500);
}
