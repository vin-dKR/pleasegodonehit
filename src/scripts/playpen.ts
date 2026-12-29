// The playpen: grab one of the crew, throw it, or keep it up with taps. A toy,
// with its own small physics. Everything also works from the keyboard, and
// touching anyone wakes a sleeping crew.
import { bringToLife, isNapping, onArrival, setNap, type Actor } from "./brand/motion";
import { crewSvg } from "./brand/cast";
import type { MascotName } from "./brand";
import { hop, quadOut } from "./brand/clips";

const pen = document.querySelector<HTMLElement>("[data-playpen]");
type State = "waiting" | "home" | "held" | "air" | "rest" | "back";
interface Body { actor: Actor; button: HTMLElement; shade: HTMLElement; home: number; state: State; vx: number; vy: number; spin: number; turn: number; top: number; token: number }

/** How each one falls: bounce kept after a landing, and what the air does. */
const NATURE: Record<MascotName, { bounce: number; float: number }> = {
  hope: { bounce: 0.42, float: 1 }, one: { bounce: 0.5, float: 1 }, snip: { bounce: 0.36, float: 1.15 }, lucky: { bounce: 0.76, float: 0.92 }, dove: { bounce: 0.3, float: 0.3 },
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));

if (pen) {
  const buttons = Array.from(pen.querySelectorAll<HTMLButtonElement>("[data-mate]"));
  const bodies: Body[] = [];
  const hand = { x: 0, y: 0 };
  let held: { body: Body; dx: number; dy: number; at: number; far: number; id: number } | undefined;
  let W = pen.clientWidth, floor = 0;
  let tap: (body: Body) => void = () => {};

  for (const button of buttons) {
    button.disabled = false;
    const host = button.querySelector<HTMLElement>(".crew")!;
    const actor = bringToLife(host, { poke: false });
    if (!actor) {
      // This browser cannot draw them. A tap still gets a reaction.
      const name = host.dataset.crew as MascotName;
      button.addEventListener("click", () => {
        host.innerHTML = crewSvg(name, { star: 1, mouth: 1, lidL: 0, pray: 0, open: name === "snip" ? 22 : 8, wing: 40, armL: 110, armR: -110 });
        window.setTimeout(() => { host.innerHTML = crewSvg(name); }, 1400);
      });
      continue;
    }
    const body: Body = { actor, button, shade: button.querySelector<HTMLElement>(".shade")!, home: 0, state: "waiting", vx: 0, vy: 0, spin: 0, turn: 0, top: 0, token: 0 };
    bodies.push(body);
    actor.fidgets = ["look", "wave", "hop", "trick", "nod"];
    // Everyone watches whoever is in the air.
    actor.gaze = () => {
      const flyer = bodies.find(b => b !== body && (b.state === "held" || b.state === "air"));
      if (!flyer) return;
      const box = pen.getBoundingClientRect();
      return { x: box.left + flyer.home + flyer.actor.at.x, y: box.top + floor + flyer.actor.at.y - flyer.actor.size / 2 };
    };
    actor.onFrame = () => {
      const high = clamp(-actor.at.y / (actor.size * 2.4), 0, 1);
      body.shade.style.transform = `translateX(${actor.at.x.toFixed(1)}px) scale(${(1 - high * 0.55).toFixed(3)})`;
      body.shade.style.opacity = (1 - high * 0.75).toFixed(2);
    };
    // Mouse and touch are handled on the pen, so this is Enter and Space.
    button.addEventListener("click", e => { if (e.detail === 0) tap(body); });
  }

  if (bodies.length) {
    const measure = () => {
      W = pen.clientWidth;
      const box = pen.getBoundingClientRect();
      for (const b of bodies) {
        const at = b.button.getBoundingClientRect();
        b.home = at.left - box.left + at.width / 2;
        floor = at.bottom - box.top;
      }
    };
    new ResizeObserver(measure).observe(pen);
    measure();
    pen.classList.add("live");
    for (const node of [document.querySelector<HTMLElement>("[data-how]"), pen.querySelector<HTMLElement>("[data-wave]")]) if (node) node.hidden = false;

    // ── Score: taps in the air without touching the floor ──
    const board = pen.querySelector<HTMLElement>("[data-hits]")!, count = board.querySelector<HTMLElement>("[data-count]")!, record = board.querySelector<HTMLElement>("[data-best]")!;
    let hits = 0, best = 0;
    try { best = Number(localStorage.getItem("pgoh-crew-best")) || 0; } catch { /* optional */ }
    const score = (value: number) => {
      if (!value && !hits) return;
      if (value) {
        board.hidden = false;
        board.classList.remove("over");
        count.textContent = String(value);
        count.animate([{ transform: "scale(1.5) rotate(-6deg)" }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,1.6,.4,1)" });
        if (value % 5 === 0) for (const b of bodies) if (b.state === "home") void b.actor.play("cheer");
      } else board.classList.add("over");
      if (value > best) {
        best = value;
        try { localStorage.setItem("pgoh-crew-best", String(best)); } catch { /* optional */ }
      }
      record.textContent = best ? "Best " + best : "";
      hits = value;
    };

    // ── Physics, in pixels per second. One body length is actor.size ──
    const launch = (b: Body, vx: number, vy: number, turn: number) => {
      const s = b.actor.size;
      b.actor.halt();
      b.token++;
      b.state = "air";
      b.vx = clamp(vx, -s * 9, s * 9);
      b.vy = clamp(vy, -s * 9.6, s * 9);
      b.turn = clamp(turn, -900, 900);
      b.top = Math.max(b.top, Math.hypot(b.vx, b.vy) / s);
      b.button.style.zIndex = "3";
      b.actor.drive = dt => fall(b, dt);
    };
    const flail = (b: Body, extra = {}) => { b.actor.hold = { armL: 104, armR: -104, legL: 24, legR: -20, open: 9, mouth: 0.9, spin: b.spin, ...(b.actor.name === "hope" ? { lidL: -1, pray: -1 } : {}), ...extra }; };
    const knock = (b: Body, power: number) => {
      const k = clamp(power, 0.08, 0.34) * Math.cos(b.spin * Math.PI / 90);
      void b.actor.play({ time: 0.34, tracks: { squash: [[0.04, -k, quadOut], [0.15, k * 0.45], [0.32, 0]] } });
    };
    const fall = (b: Body, dt: number) => {
      const { actor } = b, { at, size: s } = actor, nature = NATURE[actor.name], steps = Math.ceil(dt * 240), h = dt / steps, r = s * 0.32;
      for (let i = 0; i < steps; i++) {
        const gliding = actor.name === "dove" && b.vy > 0;
        b.vy += s * 15 * (gliding ? nature.float : Math.max(0.9, nature.float)) * h;
        if (gliding) { b.vx += (-at.x * 5 - b.vx * 3) * h; b.vy *= 1 - 1.6 * h; b.turn = -b.spin * 6; }
        at.x += b.vx * h;
        at.y += b.vy * h;
        b.spin += b.turn * h;
        const x = b.home + at.x;
        if ((x < r && b.vx < 0) || (x > W - r && b.vx > 0)) { b.vx *= -0.7; b.turn *= -0.7; knock(b, 0.16); }
        if (at.y > 0 && b.vy > 0) {
          at.y = 0;
          if (b.vy < s * 2.4) return settle(b);
          knock(b, b.vy / (s * 22));
          actor.burst("puff", 6);
          score(0);
          b.vy *= -nature.bounce;
          b.vx *= 0.72;
          b.turn = b.turn * 0.5 + b.vx / s * 40;
        }
      }
      at.vx = b.vx;
      at.vy = b.vy;
      const flap = actor.name === "dove" && b.vy > -s ? Math.sin(performance.now() * 0.028) * 46 + 40 : 40;
      flail(b, { wing: flap });
      collide(b);
    };
    const settle = (b: Body) => {
      const { actor } = b, token = ++b.token, left = ((b.spin + 540) % 360 + 360) % 360 - 180, wild = b.top > 7.5;
      actor.drive = undefined;
      actor.hold = {};
      actor.at.vx = actor.at.vy = 0;
      Object.assign(b, { vx: 0, vy: 0, spin: 0, turn: 0, top: 0, state: "rest" });
      score(0);
      // Landed on its side: roll back up with a little jump.
      void (async () => {
        if (Math.abs(left) > 20) await actor.play(hop(12, { spin: [[0, left], [0.17, left], [0.42, 0]] }));
        else { actor.burst("puff", 6); await actor.play("thud"); }
        if (token !== b.token) return;
        if (wild) await actor.play("dizzy");
        await pause(700);
        if (token === b.token) await goHome(b, token);
      })();
    };
    const goHome = async (b: Body, token: number) => {
      const { actor } = b, s = actor.size;
      b.state = "back";
      if (actor.name === "dove" && Math.abs(actor.at.x) > s) {
        actor.faceTo(actor.at.x > 0 ? 1 : -1);
        await actor.fly([{ x: actor.at.x * 0.6, y: -s * 0.9 }, { x: actor.at.x * 0.2, y: -s * 0.7 }, { x: 0, y: 0 }], 0.9);
      } else while (Math.abs(actor.at.x) > 1 && token === b.token) {
        const step = clamp(-actor.at.x, -s * 0.95, s * 0.95);
        actor.faceTo(step > 0 ? -1 : 1);
        await actor.leap({ x: actor.at.x + step, y: 0 }, { windup: 0.05, arc: s * 0.36, time: 0.27 });
        await pause(40);
      }
      if (token !== b.token) return;
      actor.faceTo(1);
      b.state = "home";
      b.button.style.zIndex = "";
    };
    const collide = (b: Body) => {
      const s = b.actor.size, min = s * 0.62;
      for (const o of bodies) {
        if (o === b || o.state === "held" || o.state === "waiting") continue;
        const dx = o.home + o.actor.at.x - b.home - b.actor.at.x, dy = o.actor.at.y - b.actor.at.y, far = Math.hypot(dx, dy) || 1;
        if (far >= min) continue;
        const nx = dx / far, ny = dy / far, closing = (b.vx - o.vx) * nx + (b.vy - o.vy) * ny;
        if (closing < s * 1.4) continue;
        const push = closing * 0.82;
        launch(o, o.vx + nx * push, Math.min(o.vy + ny * push, -s * 2.6), nx * 260);
        knock(o, 0.2);
        if (b.state === "air") { b.vx -= nx * push; b.vy -= ny * push * 0.6; b.turn -= nx * 200; }
        b.actor.burst("spark", 4, nx * 30, -48);
      }
    };
    const carry = (b: Body, dt: number) => {
      const { actor } = b, { at, size: s } = actor, k = 1 - Math.exp(-dt * 30);
      const x = at.x + (clamp(hand.x - held!.dx - b.home, s * 0.3 - b.home, W - s * 0.3 - b.home) - at.x) * k, y = at.y + (Math.min(0, hand.y - held!.dy) - at.y) * k;
      const mix = 1 - Math.exp(-dt * 18);
      b.vx += ((x - at.x) / dt - b.vx) * mix;
      b.vy += ((y - at.y) / dt - b.vy) * mix;
      at.x = x;
      at.y = y;
      at.vx = b.vx;
      at.vy = b.vy;
      // It swings from the hand like a keyring.
      b.turn += (-(b.spin - clamp(-b.vx / s * 7, -46, 46)) * 190 - b.turn * 13) * dt;
      b.spin += b.turn * dt;
      flail(b, { wing: actor.name === "dove" ? Math.sin(performance.now() * 0.03) * 44 + 40 : 0 });
      collide(b);
    };

    tap = b => {
      if (isNapping()) return setNap(false);
      if (b.state === "waiting") return; // Still making its entrance.
      const s = b.actor.size;
      if (b.actor.at.y < -s * 0.25) {
        launch(b, b.vx * 0.3 + (Math.random() - 0.5) * s * 2.4 - b.actor.at.x * 0.5, -s * 7.4, (Math.random() - 0.5) * 700);
        b.top = 0;
        b.actor.burst("spark", 6, 0, -48);
        score(hits + 1);
      } else if (b.state !== "air") {
        launch(b, (Math.random() - 0.5) * s, -s * 7, 0);
        b.top = 0;
      }
    };

    // ── Hands ──
    const find = (e: PointerEvent) => {
      const box = pen.getBoundingClientRect();
      hand.x = e.clientX - box.left;
      hand.y = e.clientY - box.top - floor;
      return bodies.map(b => ({ b, far: Math.hypot(b.home + b.actor.at.x - hand.x, b.actor.at.y - b.actor.size * 0.46 - hand.y) / b.actor.size }))
        .filter(({ far, b }) => b.state !== "waiting" && far < (b.state === "air" ? 0.66 : 0.52)).sort((a, c) => a.far - c.far)[0]?.b;
    };
    pen.addEventListener("pointerdown", e => {
      if (e.button || (e.target instanceof Element && e.target.closest(".pen-bar button"))) return;
      const b = find(e);
      if (!b) return;
      e.preventDefault();
      if (isNapping()) return setNap(false);
      held = { body: b, dx: hand.x - b.home - b.actor.at.x, dy: hand.y - b.actor.at.y, at: performance.now(), far: 0, id: e.pointerId };
      pen.setPointerCapture(e.pointerId);
    });
    pen.addEventListener("pointermove", e => {
      if (!held) {
        if (e.pointerType === "mouse") pen.style.cursor = find(e) ? "grab" : "";
        return;
      }
      if (e.pointerId !== held.id) return;
      const box = pen.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top - floor;
      held.far += Math.hypot(x - hand.x, y - hand.y);
      hand.x = x;
      hand.y = y;
      const { body: b } = held;
      if (b.state === "held" || held.far < 6) return;
      b.actor.halt();
      b.token++;
      Object.assign(b, { state: "held", vx: 0, vy: 0, top: 0 });
      b.button.style.zIndex = "4";
      pen.style.cursor = "grabbing";
      b.actor.drive = dt => carry(b, dt);
    });
    const release = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.id) return;
      const { body: b } = held;
      held = undefined;
      pen.style.cursor = "";
      if (b.state !== "held") return e.type === "pointerup" ? tap(b) : undefined;
      launch(b, b.vx, b.vy, b.turn + b.vx / b.actor.size * 30);
    };
    pen.addEventListener("pointerup", release);
    pen.addEventListener("pointercancel", release);

    pen.querySelector("[data-wave]")!.addEventListener("click", () => {
      if (isNapping()) setNap(false);
      bodies.forEach((b, i) => { if (b.state === "home") window.setTimeout(() => void b.actor.play("cheer"), i * 115); });
    });

    // They drop in one by one the first time the stage is on screen.
    const wait = () => { for (const b of bodies) if (b.state === "waiting") b.actor.put(0, isNapping() ? 0 : -2400); };
    wait();
    document.addEventListener("crew-nap", wait);
    onArrival(pen, () => bodies.forEach((b, i) => isNapping() ? b.state = "home" : window.setTimeout(async () => {
      if (b.actor.name === "dove") await b.actor.fly([{ x: W * 0.35, y: -floor * 0.8 }, { x: W * 0.12, y: -floor * 0.5 }, { x: 0, y: 0 }], 1.1);
      else await b.actor.drop(floor + b.actor.size * 1.4, 0.5);
      b.state = "home";
    }, [260, 80, 0, 420, 340][i] ?? i * 120)), 0.4);
  }
}
