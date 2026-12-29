import { iconMarkup, type IconName } from "./icons";

// Landing page demos. Nothing here talks to a server: the practice drop is a
// local simulation with sample accounts. Without JavaScript the same content
// stays readable and its controls stay off.
const one = <T extends HTMLElement>(sel: string, root: Element | Document = document) => root.querySelector(sel) as T;
const many = <T extends HTMLElement>(sel: string, root: Element | Document = document) => Array.from(root.querySelectorAll(sel)) as T[];
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
// Each mascot has one small move: praying harder, snipping, hopping.
const act = (mascot: HTMLElement) => {
  mascot.classList.add("act");
  window.setTimeout(() => mascot.classList.remove("act"), 700);
};
if (!still) window.setTimeout(() => { const mascot = document.querySelector<HTMLElement>(".pick .masc"); if (mascot) act(mascot); }, 1200);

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
// Slide to your numbers and the first plan with room for both is marked.
const fit = document.querySelector<HTMLFormElement>("[data-fit]");
if (fit) {
  const cards = many("[data-plan]");
  const verdict = one("[data-verdict]", fit);
  const sliders = many<HTMLInputElement>("input", fit);
  // The mascot hops from the last match to the new one.
  let last: HTMLElement | undefined;
  const hop = (from: HTMLElement, to: HTMLElement) => {
    const a = one(".perch", from).getBoundingClientRect(), perch = one(".perch", to), b = perch.getBoundingClientRect();
    const x = a.left - b.left, y = a.top - b.top;
    perch.animate([
      { transform: `translate(${x}px, ${y}px)` },
      { transform: `translate(${x * 0.45}px, ${Math.min(y, 0) - 64}px) rotate(${x > 0 ? -9 : 9}deg)`, offset: 0.48 },
      { transform: "translateY(0) scaleY(.92)", offset: 0.88 }, { transform: "none" },
    ], { duration: 520, easing: "cubic-bezier(.3,.6,.3,1)" }).finished.then(() => act(perch)).catch(() => {});
  };
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const update = () => {
    const want: Record<string, number> = {};
    for (const s of sliders) {
      want[s.name] = s.valueAsNumber;
      s.parentElement!.style.setProperty("--at", String((s.valueAsNumber - Number(s.min)) / (Number(s.max) - Number(s.min))));
      one(`[data-out="${s.name}"]`, fit).textContent = s.value;
    }
    const { accounts = 0, clips = 0 } = want;
    const spare = (card: HTMLElement) => [Number(card.dataset.accounts) - accounts, Number(card.dataset.clips) - clips] as const;
    const match = cards.find(card => spare(card).every(n => n >= 0));
    for (const card of cards) {
      const [a, c] = spare(card);
      const short = [a < 0 && plural(-a, "account"), c < 0 && plural(-c, "clip")].filter(Boolean).join(" and ");
      card.classList.toggle("fits", card === match);
      card.classList.toggle("small", a < 0);
      card.querySelectorAll(".flock i").forEach((slot, i) => slot.classList.toggle("lit", i < accounts));
      one("[data-room]", card).textContent = short ? `${short} short` : a || c ? `Room for ${plural(a, "more account")} and ${plural(c, "more clip")}` : "An exact fit";
    }
    if (last && match && match !== last && !still) hop(last, match);
    last = match;
    const name = one("b", verdict);
    // Only touch the live region when the answer changes.
    if (match && name.textContent !== match.dataset.plan) name.textContent = match.dataset.plan!;
  };
  fit.hidden = one("[data-key]").hidden = false;
  fit.addEventListener("input", update);
  fit.addEventListener("submit", (e) => e.preventDefault());
  update();
}
