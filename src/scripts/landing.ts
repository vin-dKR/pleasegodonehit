import { bringToLife, enter, isNapping, onArrival, setNap } from "./brand/motion";
import { calm } from "./calm";
import { iconMarkup, type IconName } from "./icons";
import "./playpen";

// Landing page demos. Nothing here talks to a server: the practice drop is a
// local simulation with sample accounts. Without JavaScript the same content
// stays readable and its controls stay off.
const one = <T extends HTMLElement>(sel: string, root: Element | Document = document) => root.querySelector(sel) as T;
const many = <T extends HTMLElement>(sel: string, root: Element | Document = document) => Array.from(root.querySelectorAll(sel)) as T[];
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
/** Something heavy landed. Positive pushes the element down first, negative tosses it up. */
const thump = (node: Element, by: number, delay = 0) => node.animate(
  [0, by, by * -0.32, by * 0.1, 0].map((y, i) => ({ translate: `0 ${y}px`, offset: [0, 0.2, 0.52, 0.78, 1][i]!, easing: "cubic-bezier(.3,0,.4,1)" })),
  { duration: 640, delay },
);

// ── Hero: One drops onto the picked clip, and the drop feels it ────────────
const star = bringToLife(document.querySelector<HTMLElement>(".pick > .crew"));
if (star) {
  const pick = one(".pick"), row = many(".clip-row > .still");
  const land = () => {
    thump(pick, 13);
    for (const still of row) thump(still, -9, 50 + Math.abs(still.getBoundingClientRect().left - pick.getBoundingClientRect().left) * 0.22);
    many(".slip").forEach((slip, i) => thump(slip, -16, 90 + i * 70));
  };
  one("[data-wake]").addEventListener("click", () => setNap(false));
  if (!isNapping()) {
    star.put(0, -1200);
    window.setTimeout(async () => {
      await star.drop(Math.max(520, star.host.getBoundingClientRect().bottom + 60));
      if (isNapping()) return;
      land();
      await pause(780);
      void star.play("trick");
    }, 420);
  }
  // Woken up: the first jump shakes the drop, like the landing does.
  document.addEventListener("crew-nap", () => { if (!isNapping() && star.visible) window.setTimeout(land, 860); });
  one(".hero .btn-hit").addEventListener("pointerenter", () => { if (!star.busy) void star.play("cheer"); });
}

// ── Close: Lucky looks for the one hit, clip by clip ───────────────────────
const seeker = bringToLife(document.querySelector<HTMLElement>(".take-spot > .crew"));
if (seeker) {
  const gold = one(".take-spot"), section = one(".last");
  const spot = (tile: HTMLElement) => ({ x: tile.offsetLeft + tile.offsetWidth / 2 - gold.offsetLeft - gold.offsetWidth / 2, y: 0 });
  let searching = false;
  const search = async () => {
    if (searching) return;
    searching = true;
    // Work along the golden clip's row from the end with more clips on it.
    const row = many(".wall-art > .still").filter(tile => tile.offsetTop === gold.offsetTop && tile.offsetWidth);
    const [left, right] = [row.filter(t => spot(t).x < 0), row.filter(t => spot(t).x > 0).reverse()] as const;
    const route = left.length > right.length ? left : right;
    seeker.faceTo(route === left ? -1 : 1, true);
    for (const [i, tile] of route.entries()) {
      if (i) await seeker.leap(spot(tile));
      else {
        seeker.put(spot(tile).x, 0);
        await seeker.drop(Math.min(900, section.offsetHeight));
      }
      if (isNapping()) break;
      tile.classList.add("seen");
      thump(tile, 9);
      await pause(330);
      void seeker.play("nope");
      await pause(560);
      tile.classList.remove("seen");
    }
    await seeker.leap({ x: 0, y: 0 });
    if (!isNapping()) {
      thump(gold, 14);
      seeker.burst("spark", 12, 0, -40);
      await pause(420);
      void seeker.play("cheer");
    }
    searching = false;
  };
  enter(seeker, one(".wall-art"), { x: 0, y: -4000 }, () => void search(), 0.3);
  seeker.host.addEventListener("click", () => { if (!isNapping()) void search(); });
  one(".last .btn-hit").addEventListener("pointerenter", () => { if (!searching && !seeker.busy) void seeker.play("cheer"); });
}

// ── Practice drop ──────────────────────────────────────────────────────────
type Tone = "idle" | "go" | "ok" | "warn" | "bad";
const STATES: Record<string, [Tone, IconName | "", string]> = {
  ready: ["idle", "", "Waiting for you"], queued: ["go", "layers", "Queued"], processing: ["go", "refresh", "Processing"],
  published: ["ok", "check", "Published"], inbox: ["warn", "inbox", "Finish in TikTok"], failed: ["bad", "alert", "Failed"],
};
const demo = document.querySelector<HTMLFormElement>("[data-demo]");
if (demo) {
  const picks = many<HTMLButtonElement>("[data-pick]", demo);
  const run = one<HTMLButtonElement>("[data-run]", demo);
  const say = (key: string, text: string) => {
    const node = one(`[data-say="${key}"]`, demo);
    if (node.textContent !== text) node.textContent = text;
  };
  const chosen = () => picks.filter(p => p.classList.contains("on"));
  const row = (id: string) => one(`[data-row="${id}"]`, demo);
  const initial = picks.map(p => p.classList.contains("on"));
  const timers = new Set<number>();
  const later = (run: () => void, ms: number) => {
    const timer = window.setTimeout(() => { timers.delete(timer); run(); }, ms);
    timers.add(timer);
  };

  function state(id: string, name: string) {
    const [tone, icon, label] = STATES[name]!;
    const cell = one("[data-state]", row(id));
    cell.innerHTML = `<span class="status t-${tone}${name === "processing" ? " spin" : ""}">${icon ? iconMarkup(icon, 15) : ""}${label}</span>`;
    if (name !== "failed") return;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "chip";
    retry.textContent = "Retry";
    retry.setAttribute("aria-label", "Retry this sample post");
    retry.onclick = () => {
      state(id, "processing");
      run.focus({ preventScroll: true });
      later(() => { state(id, "published"); say("run", "Retried. Only that post went again."); }, 900);
    };
    cell.appendChild(retry);
  }
  function stop() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const p of picks) state(p.dataset.pick!, "ready");
    run.textContent = "Run practice drop";
    say("run", "");
  }
  function feed() {
    const radio = demo!.querySelector<HTMLInputElement>('[name="feed"]:checked');
    const over = one("[data-over]", demo!);
    over.hidden = !radio;
    if (!radio) return;
    const cap = one(`[data-cap="${radio.value}"]`, demo!);
    one("b", over).textContent = one("strong", one(`[data-pick="${radio.value}"]`, demo!)).textContent;
    one("span", over).textContent = one("b", cap).textContent;
  }
  function draw() {
    const on = chosen();
    const ids = new Set(on.map(p => p.dataset.pick!));
    for (const p of picks) {
      const id = p.dataset.pick!;
      p.setAttribute("aria-pressed", String(ids.has(id)));
      one(`[data-cap="${id}"]`, demo!).hidden = row(id).hidden = !ids.has(id);
      const radio = one<HTMLInputElement>(`[data-cap="${id}"] input`, demo!);
      if (!ids.has(id)) radio.checked = false;
    }
    if (on[0] && !demo!.querySelector('[name="feed"]:checked')) one<HTMLInputElement>(`[data-cap="${on[0].dataset.pick}"] input`, demo!).checked = true;
    one("[data-empty]", demo!).hidden = !!on.length;
    const day = one<HTMLInputElement>('[name="day"]:checked', demo!).value;
    for (const slot of many("[data-day]", demo!)) slot.replaceChildren(...(slot.dataset.day === day ? on.map(p => one(".net", p).cloneNode(true)) : []));
    say("accounts", on.length ? `${on.length} ${on.length === 1 ? "account" : "accounts"} picked` : "Pick at least one account");
    say("day", ({ Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" })[day] + ", 8:00 PM");
    run.disabled = !on.length;
    feed();
  }

  for (const p of picks) p.addEventListener("click", () => {
    p.classList.toggle("on");
    stop();
    if (p.classList.contains("on")) one<HTMLInputElement>(`[data-cap="${p.dataset.pick}"] input`, demo).checked = true;
    draw();
  });
  demo.addEventListener("change", e => {
    if ((e.target as HTMLInputElement).name === "day") { stop(); draw(); } else feed();
  });
  demo.addEventListener("submit", e => e.preventDefault());
  run.addEventListener("click", () => {
    stop();
    const on = chosen();
    run.disabled = true;
    say("run", "Practice drop running…");
    on.forEach((p, i) => {
      const id = p.dataset.pick!;
      state(id, "queued");
      later(() => state(id, "processing"), 500 + i * 260);
      later(() => state(id, p.dataset.end!), 1400 + i * 420);
    });
    later(() => {
      const count = (end: string) => on.filter(p => p.dataset.end === end).length;
      const parts = [[count("published"), "published"], [count("inbox"), "to finish in TikTok"], [count("failed"), "failed"]] as const;
      say("run", "Practice only: " + parts.filter(([n]) => n).map(([n, word]) => n + " " + word).join(", ") + ".");
      run.disabled = false;
      run.textContent = "Run it again";
    }, 1500 + on.length * 420);
  });
  one("[data-demo-reset]").addEventListener("click", () => {
    picks.forEach((p, i) => p.classList.toggle("on", initial[i]));
    one<HTMLInputElement>('[name="day"][value="Fri"]', demo).checked = true;
    for (const radio of many<HTMLInputElement>('[name="feed"]', demo)) radio.checked = false;
    stop();
    draw();
  });
  for (const control of many<HTMLButtonElement | HTMLInputElement>("button, input", demo)) control.disabled = false;
  one("[data-demo-tag]").hidden = false;
  demo.classList.add("live");
  draw();
}

// ── Plan finder ────────────────────────────────────────────────────────────
// Set your numbers and the first plan with room for both is marked. Phones tap
// a plan limit instead of dragging. The sliders hold the numbers either way.
const fit = document.querySelector<HTMLFormElement>("[data-fit]");
if (fit) {
  const cards = many("[data-plan]");
  const verdict = one("[data-verdict]", fit);
  const sliders = many<HTMLInputElement>('[type="range"]', fit);
  const taps = many<HTMLInputElement>("[data-tap]", fit);
  // Lucky sits on the match and leaps to the next one.
  let last: HTMLElement | undefined;
  const seat = one(".plans .crew"), lucky = bringToLife(seat);
  const move = async (to: HTMLElement, from: DOMRect, slid: number) => {
    to.insertBefore(seat, to.firstChild);
    if (!lucky) return;
    const home = seat.getBoundingClientRect(), x = lucky.at.x + from.left - home.left, y = lucky.at.y + from.top - home.top - slid;
    lucky.put(x, y);
    lucky.faceTo(x > 0 ? 1 : -1);
    await lucky.leap({ x: 0, y: 0 }, { windup: 0.07 });
    if (lucky.at.x === 0 && lucky.at.y === 0 && !isNapping()) thump(to, 7);
  };
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const update = () => {
    const want: Record<string, number> = {};
    for (const s of sliders) {
      want[s.name] = s.valueAsNumber;
      s.parentElement!.style.setProperty("--at", String((s.valueAsNumber - Number(s.min)) / (Number(s.max) - Number(s.min))));
      one(`[data-out="${s.name}"]`, fit).textContent = s.value;
      const tap = taps.find(t => t.dataset.tap === s.name && Number(t.value) >= s.valueAsNumber);
      if (tap) tap.checked = true;
    }
    const { accounts = 0, clips = 0 } = want;
    const spare = (card: HTMLElement) => [Number(card.dataset.accounts) - accounts, Number(card.dataset.clips) - clips] as const;
    const match = cards.find(card => spare(card).every(n => n >= 0));
    // Where everything stands before the match moves.
    const from = seat.getBoundingClientRect(), tops = cards.map(card => card.getBoundingClientRect().top);
    for (const card of cards) {
      const [a, c] = spare(card);
      const short = [a < 0 && plural(-a, "account"), c < 0 && plural(-c, "clip")].filter(Boolean).join(" and ");
      card.classList.toggle("fits", card === match);
      card.classList.toggle("small", a < 0);
      card.querySelectorAll(".flock i").forEach((slot, i) => slot.classList.toggle("lit", i < accounts));
      one("[data-room]", card).textContent = short ? `${short} short` : a || c ? `Room for ${plural(a, "more account")} and ${plural(c, "more clip")}` : "An exact fit";
    }
    if (match) {
      const [a, c] = [0, 1].map(i => cards.find(card => spare(card)[i]! >= 0) === match);
      one("[data-why]", match).textContent = a && c ? "Fits your accounts and clips."
        : a ? "Your accounts need this size." : "Your clips need this size.";
    }
    if (last && match && match !== last) {
      // On phones the list closes one plan and opens another, so rows slide.
      const slid = cards.map((card, i) => calm() ? 0 : tops[i]! - card.getBoundingClientRect().top);
      void move(match, from, slid[cards.indexOf(match)]!);
      cards.forEach((card, i) => { if (slid[i]) card.animate([{ transform: `translateY(${slid[i]}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" }); });
    }
    last = match;
    const name = one("b", verdict);
    // Only touch the live region when the answer changes.
    if (match && name.textContent !== match.dataset.plan) name.textContent = match.dataset.plan!;
  };
  fit.hidden = one("[data-key]").hidden = false;
  fit.addEventListener("input", (e) => {
    const { tap } = (e.target as HTMLElement).dataset;
    if (tap) one<HTMLInputElement>(`[name="${tap}"]`, fit).value = (e.target as HTMLInputElement).value;
    update();
  });
  fit.addEventListener("submit", (e) => e.preventDefault());
  update();
  if (lucky) onArrival(seat, () => void lucky.play("trick"), 0.9);
}
