import type { Account, Draft, Options } from "../lib/contracts";
import { CAST } from "./brand";
import { bringToLife, crewNode, isNapping, whenSeen, type Actor } from "./brand/motion";
import { spinLogo } from "./brand/reel";
import { append, byId, calm, el, icon, network, action } from "./workspace";

// ── Drop anywhere ──────────────────────────────────────────────────────────
export function dropAnywhere(allowed: () => boolean, take: (files: FileList) => void) {
  const veil = byId("drop-veil");
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  let depth = 0;
  const jaws = veil.querySelector<HTMLElement>(".crew");
  const hide = () => { depth = 0; veil.hidden = true; };
  window.addEventListener("dragenter", e => {
    if (!hasFiles(e) || !allowed()) return;
    if (!depth++) {
      veil.hidden = false;
      // Snip opens wide and keeps both eyes on the file.
      const snip = bringToLife(jaws);
      if (snip) {
        snip.hold = { open: 12 };
        snip.fidgets = ["trick"];
        snip.patience = 0.5;
        void snip.play("trick");
      }
    }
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

// ── Snip looks after uploads ───────────────────────────────────────────────
const greeter = document.querySelector<HTMLElement>(".slot-fan > .crew"), zone = byId("dropzone");
let host: Actor | undefined;
whenSeen(greeter, snip => {
  host = snip;
  void snip.drop(Math.max(220, snip.size * 2.4));
  zone.addEventListener("pointerenter", () => { if (!snip.busy) void snip.play("trick"); });
  zone.addEventListener("focus", () => { if (zone.matches(":focus-visible") && !snip.busy) void snip.play("trick"); });
});
/** An upload failed or was refused. */
export const oops = () => { window.setTimeout(() => void host?.play("oops"), 120); };

// Snip walks along the bar and stops when the upload does.
const track = document.querySelector<HTMLElement>(".ride")!;
let walked = 0, walker: Actor | undefined, place = () => {};
export function walk(done: number) {
  walked = done;
  if (walker || track.clientWidth === 0) return place();
  walker = bringToLife(track.querySelector<HTMLElement>(".crew"), { poke: false });
  if (!walker) {
    // No canvas: the still simply sits at the right point on the bar.
    track.style.setProperty("--step", String(done));
    return;
  }
  const snip = walker;
  const goal = () => walked * Math.max(0, track.clientWidth - snip.size);
  let phase = 0;
  snip.fidgets = [];
  snip.gaze = () => { const box = track.getBoundingClientRect(); return { x: box.right + 200, y: box.bottom - snip.size / 2 }; };
  const step = (dt: number) => {
    const gap = goal() - snip.at.x;
    if (gap < -4) snip.put(goal(), 0); // A new upload starts over.
    const speed = Math.max(0, Math.min(snip.size * 3.4, gap * 2.6)), pace = Math.min(1, speed / (snip.size * 0.5));
    snip.at.x += speed * dt;
    snip.at.vx = speed;
    phase += speed * dt / (snip.size * 0.17);
    snip.hold = { legL: Math.sin(phase) * 15 * pace, legR: Math.sin(phase) * -15 * pace, y: -Math.abs(Math.cos(phase)) * 6 * pace, squash: Math.cos(phase * 2) * 0.05 * pace, open: 3 * pace };
  };
  // Asleep, Snip is simply moved along with the bar.
  place = () => {
    snip.drive = isNapping() ? undefined : step;
    if (!isNapping()) return;
    snip.hold = {};
    snip.put(goal(), 0);
  };
  place();
  document.addEventListener("crew-nap", place);
}

// ── Dove carries the clip away once the server accepts a drop ──────────────
export async function celebrate(clip?: Promise<string | null>) {
  if (isNapping()) return;
  spinLogo();
  const url = await Promise.race([clip, new Promise<null>(done => setTimeout(() => done(null), 500))]).catch(() => null);
  const picture = new Image();
  if (url) picture.src = url;
  const sky = el("div", "delivery"), node = crewNode(CAST.delivery);
  sky.setAttribute("aria-hidden", "true");
  append(sky, node);
  append(document.body, sky);
  const dove = bringToLife(node, { below: 120, poke: false });
  if (!dove) return sky.remove();
  dove.cargo = (ctx, swing, face) => {
    ctx.translate(12 * face, -2);
    ctx.rotate(swing * Math.PI / 180);
    ctx.strokeStyle = "#ff9d1c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.lineTo(0, 10);
    ctx.stroke();
    const card = (grow: number) => { ctx.beginPath(); ctx.roundRect(-18 - grow, 9 - grow, 36 + grow * 2, 64 + grow * 2, 6 + grow); };
    card(2.4);
    ctx.fillStyle = "#fff";
    ctx.fill();
    card(0);
    ctx.fillStyle = "#ffd93b";
    ctx.fill();
    ctx.save();
    ctx.clip();
    if (picture.naturalWidth) {
      const fit = Math.max(36 / picture.naturalWidth, 64 / picture.naturalHeight), w = picture.naturalWidth * fit, h = picture.naturalHeight * fit;
      ctx.drawImage(picture, -w / 2, 41 - h / 2, w, h);
    }
    ctx.restore();
    if (picture.naturalWidth) return;
    ctx.fillStyle = "#1c1600";
    ctx.beginPath();
    ctx.moveTo(-6, 32);
    ctx.lineTo(9, 41);
    ctx.lineTo(-6, 50);
    ctx.fill();
  };
  const at = (x: number, y: number) => ({ x: innerWidth * x - dove.size / 2, y: innerHeight * y - dove.size });
  const from = at(-0.12, 0.86);
  dove.visible = true;
  dove.faceTo(-1, true);
  dove.put(from.x - dove.size, from.y);
  // Quick in, a proud moment in the middle, quick out.
  await dove.fly([at(0.24, 0.6), at(0.5, 0.5), at(0.76, 0.4), at(1.2, 0.02)], 2.5, t => 0.42 * t + 0.58 * (0.5 + 4 * (t - 0.5) ** 3));
  dove.retire();
  sky.remove();
}

// Everyone else on these screens wakes up when their screen is opened.
for (const node of document.querySelectorAll<HTMLElement>(".empty > .crew")) whenSeen(node);
