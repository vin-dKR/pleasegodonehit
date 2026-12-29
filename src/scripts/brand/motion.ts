// The animation engine. One Actor is one character on its own small canvas.
//
// How it moves: a clip gives the main action, springs add what drags behind it
// (ears, tail, lean, eyes), and speed stretches the body along its path. Fast
// frames are drawn several times between the last position and this one and then
// averaged, which is what a camera shutter does. That is the motion blur.
import { crewSvg, drawCrew, POSE_KEYS, REST, type Pose } from "./cast";
import { line, MOVES, quadIn, quadOut, sample, smooth, type Clip, type Ease, type Move } from "./clips";
import type { MascotName } from "./mascots";
import { CanvasPen } from "./pen";

// ── Who may move ───────────────────────────────────────────────────────────
// A saved choice wins. Without one, a device that asks for less motion gets a
// sleeping crew and a button to wake it. BaseLayout makes the same decision
// before the first paint.
const NAP = "pgoh-crew-nap", root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const choice = () => { try { return localStorage.getItem(NAP); } catch { return null; } };
let napping = choice() ? choice() === "1" : reduced.matches;
export const isNapping = () => napping;
function settle(on: boolean) {
  napping = on;
  root.toggleAttribute("data-moves", !on);
  document.dispatchEvent(new CustomEvent("crew-nap", { detail: on }));
  wake();
}
export function setNap(on: boolean) {
  try { localStorage.setItem(NAP, on ? "1" : "0"); } catch { /* optional */ }
  root.removeAttribute("data-dozy");
  settle(on);
  // Everyone on screen is glad to be up.
  let i = 0;
  if (!on) for (const actor of crew.values()) if (actor.visible && !actor.sleepy) window.setTimeout(() => { if (!actor.busy) void actor.play("cheer"); }, 160 + 110 * i++);
}
reduced.addEventListener("change", () => {
  if (choice()) return;
  root.toggleAttribute("data-dozy", reduced.matches);
  settle(reduced.matches);
});

// ── Pointer and attention ──────────────────────────────────────────────────
const pointer = { x: 0, y: 0, seen: false };
let lastInput = performance.now();
const AWAY = 25000; // Everyone dozes off when nobody is around.
const tired = () => napping || performance.now() - lastInput > AWAY;
// dragover keeps the eyes on a file while the browser holds back pointer events.
for (const type of ["pointermove", "pointerdown", "dragover", "scroll", "keydown", "touchstart"] as const) addEventListener(type, e => {
  lastInput = performance.now();
  if (e instanceof MouseEvent) {
    pointer.seen = !(e instanceof PointerEvent) || e.pointerType === "mouse" || e.type === "pointerdown";
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }
  wake();
}, { passive: true });
document.documentElement.addEventListener("pointerleave", () => { pointer.seen = false; });

class Spring {
  v = 0;
  /** Close enough to its target to stop drawing. */
  quiet = false;
  constructor(public x: number, private k: number, private c: number, private fine = 0.3) {}
  step(target: number, dt: number, push = 0) {
    for (let left = dt; left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.v += (this.k * (target - this.x) - this.c * this.v + push) * h;
      this.x += this.v * h;
    }
    this.quiet = Math.abs(this.v) < this.fine * 2 && Math.abs(target - this.x) < this.fine;
    return this.x;
  }
}

// ── Canvas ─────────────────────────────────────────────────────────────────
// Room around the character, in stage units, for hops, wings and blur.
const WIDE = 260, FEET_X = 130, FEET_Y = 226, BELOW = 44;
const SHUTTER = 1.3;
// Blur is averaged from this many drawings at most. A slow device gets fewer.
let quality = 20;
const spare = [document.createElement("canvas"), document.createElement("canvas")] as const;
const spareCtx = spare.map(c => c.getContext("2d")) as [CanvasRenderingContext2D, CanvasRenderingContext2D];
const PIXELS = Math.min(2, devicePixelRatio || 1);

export type Point = { x: number; y: number };
interface Trip { time: number; at: number; place: (u: number) => Point; ease: Ease; done: () => void }
type Extra = Partial<Pose>;
const AIRBORNE: Extra = { armL: 96, armR: -96, legL: 20, legR: -16, wing: 48, open: 8, mouth: 0.8 };

// ── Small bits: dust on landing, sparks on joy, paper when something is cut ──
interface Bit { kind: "puff" | "spark" | "paper"; x: number; y: number; vx: number; vy: number; size: number; age: number; life: number; turn: number; color: string }
const PAPER = ["#ffd93b", "#ffffff", "#7ab0ff", "#ff5f52"];
const SPARK = "M0 -1Q.14 -.14 1 0Q.14 .14 0 1Q-.14 .14 -1 0Q-.14 -.14 0 -1Z";

export class Actor {
  readonly canvas = document.createElement("canvas");
  private readonly ctx = this.canvas.getContext("2d")!;
  private readonly pen = new CanvasPen(this.ctx);
  private readonly blurPen = new CanvasPen(spareCtx[0]);
  private readonly rest: Pose;
  readonly pose: Pose;
  private before: Pose;
  private carry: Extra = {};
  /** Pixels from where the host element stands. */
  readonly at = { x: 0, y: 0, vx: 0, vy: 0 };
  private was = { x: 0, y: 0 };
  size = 100;
  visible = false;
  /** Pose held by the scene: flying, walking, being carried. */
  hold: Extra = {};
  drive?: (dt: number, now: number) => void;
  /** Draws something the character carries, in stage units from its feet. */
  cargo?: (ctx: CanvasRenderingContext2D, swing: number, face: number) => void;
  onCue: (name: string) => void = () => {};
  fidgets: Move[] = ["look", "wave", "hop"];
  /** Shortest wait between two of those, in seconds. */
  patience = 5;
  follow = true;
  /** Something more interesting than the pointer, in viewport pixels. */
  gaze?: () => Point | undefined;
  /** Sleeps until someone comes close. */
  sleepy = false;
  onFrame?: () => void;
  private flying = false;
  private run = 0;
  private clip?: { clip: Clip; at: number; cue: number; done: () => void };
  private trip?: Trip;
  private readonly flop = new Spring(0, 150, 7.5);
  private readonly ears = new Spring(0, 190, 9);
  private readonly lean = new Spring(0, 130, 13);
  private readonly lookX: Spring;
  private readonly lookY: Spring;
  private readonly lid = new Spring(0, 420, 36);
  private readonly swing = new Spring(0, 90, 6);
  private blinkAt = 0;
  private fidgetAt = 0;
  private lookUntil = 0;
  private shy = 0;
  private seed = Math.random() * 10;
  private facing = 1;
  private readonly turn: Spring;
  private asleep = false;
  private dirty = true;
  private bits: Bit[] = [];

  private readonly sizes: ResizeObserver;

  constructor(readonly host: HTMLElement, readonly name: MascotName, private readonly below = BELOW) {
    this.rest = { ...REST[name] };
    this.pose = { ...this.rest };
    this.before = { ...this.rest };
    this.lookX = new Spring(this.rest.lookX, 210, 22);
    this.lookY = new Spring(this.rest.lookY, 210, 22);
    this.turn = new Spring(1, 320, 26, 0.01);
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.className = "crew-canvas";
    host.appendChild(this.canvas);
    this.sizes = new ResizeObserver(() => this.measure());
    this.sizes.observe(host);
    this.recolor();
    this.measure();
    sight.observe(host);
    crew.set(host, this);
    if (napping) this.lid.x = 1; // Already asleep on the first frame.
    this.blinkAt = 1 + Math.random() * 3;
    this.fidgetAt = 3 + Math.random() * 4;
  }

  recolor() {
    const styles = getComputedStyle(this.host);
    this.pen.recolor(styles);
    this.blurPen.recolor(styles);
    this.dirty = true;
  }
  /** Drops whatever it was doing, for example because someone grabbed it. */
  halt() {
    this.run++;
    this.trip?.done();
    this.trip = undefined;
    this.flying = false;
    this.hold = {};
  }
  retire() {
    this.sizes.disconnect();
    sight.unobserve(this.host);
    this.clip?.done();
    this.trip?.done();
    crew.delete(this.host);
  }
  private measure() {
    const size = this.host.clientWidth || 100;
    if (size === this.size && this.canvas.width > 1 && this.canvas.style.width) return;
    this.size = size;
    const u = size / 100;
    this.canvas.width = Math.round(WIDE * u * PIXELS);
    this.canvas.height = Math.round((FEET_Y + this.below) * u * PIXELS);
    Object.assign(this.canvas.style, { width: WIDE * u + "px", height: (FEET_Y + this.below) * u + "px", left: (50 - FEET_X) * u + "px", top: (100 - FEET_Y) * u + "px" });
    this.dirty = true;
    wake();
  }

  /** Runs a move. Resolves when it ends or something else takes over. */
  play(move: Move | Clip): Promise<void> {
    if (napping) return Promise.resolve();
    const clip = typeof move === "string" ? MOVES[move](this.name) : move;
    // Keep whatever offset the last move left and let it melt away.
    for (const key of POSE_KEYS) {
      const now = this.offset(key);
      if (now) this.carry[key] = now;
      else delete this.carry[key];
    }
    if (this.carry.spin) this.carry.spin = ((this.carry.spin + 540) % 360) - 180;
    this.clip?.done();
    wake();
    return new Promise(done => { this.clip = { clip, at: 0, cue: 0, done }; });
  }
  get busy() { return !!this.clip || !!this.trip || !!this.drive; }
  private offset(key: keyof Pose) {
    let value = this.carry[key] ?? 0;
    const keys = this.clip?.clip.tracks[key];
    if (keys) value += sample(keys, this.clip!.at);
    return value;
  }

  /** Travels to a point in pixels from home. arc lifts the middle of the path. */
  go(to: Point, { time = 0.5, arc = 0, ease = smooth, via = [] as Point[] } = {}): Promise<void> {
    const from = { x: this.at.x, y: this.at.y }, stops = [from, ...via, to];
    this.trip?.done();
    this.trip = undefined;
    if (napping) { this.put(to.x, to.y); return Promise.resolve(); }
    wake();
    return new Promise(done => {
      this.trip = { time, at: 0, ease, done, place: u => {
        // Catmull-Rom through the stops keeps turns round.
        const f = u * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(f)), t = f - i;
        const p = (k: number) => stops[Math.max(0, Math.min(stops.length - 1, k))]!;
        const mix = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        return { x: mix(p(i - 1).x, p(i).x, p(i + 1).x, p(i + 2).x), y: mix(p(i - 1).y, p(i).y, p(i + 1).y, p(i + 2).y) - 4 * arc * u * (1 - u) };
      } };
    });
  }
  /** Throws a few bits from a point in stage units above the feet. */
  burst(kind: Bit["kind"], amount = 7, x = 0, y = 0) {
    for (let i = 0; i < amount; i++) {
      const side = kind === "puff" ? (i % 2 ? 1 : -1) : Math.random() * 2 - 1, power = 0.55 + Math.random() * 0.6;
      this.bits.push({
        kind, age: 0, turn: Math.random() * 360, color: kind === "paper" ? PAPER[i % PAPER.length]! : kind === "spark" ? "#ffe25c" : "#ffffff",
        x: x + side * (kind === "puff" ? 14 : 8), y: y - (kind === "puff" ? 1 : 0), vx: side * power * (kind === "puff" ? 92 : 130), vy: kind === "puff" ? -power * 26 : -power * 170,
        size: (kind === "puff" ? 5.5 : kind === "spark" ? 6.5 : 4.4) * (0.7 + Math.random() * 0.6), life: kind === "puff" ? 0.42 : 0.75,
      });
    }
    wake();
  }
  /** Falls in from above. Resolves on touchdown, before the wobble. */
  async drop(height: number, time = 0.46) {
    const run = ++this.run;
    this.put(this.at.x, -height);
    this.hold = AIRBORNE;
    await this.go({ x: this.at.x, y: 0 }, { time, ease: quadIn });
    if (run === this.run) this.touchdown();
  }
  /** Winds up, jumps to a point and lands on both feet. Resolves on touchdown. */
  async leap(to: Point, { arc = 0, time = 0, windup = 0.1 } = {}) {
    const run = ++this.run, far = Math.hypot(to.x - this.at.x, to.y - this.at.y);
    if (windup) await this.play({ time: windup, tracks: { squash: [[windup * 0.8, -0.24, quadOut], [windup, -0.1]] } });
    if (run !== this.run) return;
    this.hold = AIRBORNE;
    await this.go(to, { time: time || 0.3 + Math.sqrt(far / this.size) * 0.13, arc: arc || this.size * 0.42 + far * 0.13, ease: line });
    if (run === this.run) this.touchdown();
  }
  /** Flaps along a path and lands on the last stop. Resolves on touchdown. */
  async fly(stops: Point[], time = 1.6, ease: Ease = t => 1 - (1 - t) ** 1.45) {
    const run = ++this.run, to = stops[stops.length - 1]!;
    this.hold = {};
    this.flying = true;
    await this.go(to, { time, ease, via: stops.slice(0, -1) });
    if (run === this.run) this.touchdown();
  }
  private touchdown() {
    this.flying = false;
    this.hold = {};
    if (this.name !== "dove") this.burst("puff", 8);
    void this.play("thud");
  }
  put(x: number, y: number) { this.at.x = this.was.x = x; this.at.y = this.was.y = y; this.at.vx = this.at.vy = 0; this.dirty = true; wake(); }
  faceTo(direction: 1 | -1, now = false) {
    this.facing = direction;
    if (now) this.turn.x = direction;
    wake();
  }

  update(dt: number, now: number) {
    Object.assign(this.before, this.pose);
    this.was.x = this.at.x;
    this.was.y = this.at.y;
    const vx = this.at.vx, vy = this.at.vy;
    const near = this.sleepy && pointer.seen && this.reach() < this.size * 1.7;
    const awake = !tired() && (!this.sleepy || near || this.busy);

    // Travel and physics
    if (this.trip) {
      const trip = this.trip;
      trip.at = Math.min(trip.time, trip.at + dt);
      Object.assign(this.at, trip.place(trip.ease(trip.at / trip.time)));
      if (trip.at >= trip.time) { this.trip = undefined; trip.done(); }
    } else this.drive?.(dt, now);
    if (!this.drive || this.trip) {
      this.at.vx = (this.at.x - this.was.x) / dt;
      this.at.vy = (this.at.y - this.was.y) / dt;
    }
    const u = this.size / 100, ax = (this.at.vx - vx) / dt / u, ay = (this.at.vy - vy) / dt / u;

    // The move being played
    if (this.clip) {
      const playing = this.clip, { cues = [] } = playing.clip;
      playing.at += dt;
      while (playing.cue < cues.length && playing.at >= cues[playing.cue]![0]) this.onCue(cues[playing.cue++]![1]);
    }
    const pose = this.pose;
    const melt = Math.exp(-dt * 13);
    for (const key of POSE_KEYS) {
      if (this.carry[key]) { this.carry[key]! *= melt; if (Math.abs(this.carry[key]!) < 0.002) delete this.carry[key]; }
      pose[key] = this.rest[key] + this.offset(key) + (this.hold[key] ?? 0);
    }
    if (this.clip && this.clip.at >= this.clip.clip.time) {
      const { done } = this.clip;
      const turns = Math.round(pose.spin / 360) * 360;
      this.clip = undefined;
      pose.spin -= turns;
      this.before.spin -= turns;
      done();
    }

    if (this.flying) {
      const beat = Math.sin(now * 0.025);
      pose.wing += 44 + 50 * beat;
      pose.y -= 3 * beat;
      pose.legL += 44;
      pose.legR += 52;
      pose.open += 6;
    }

    // Everything that drags behind
    const hopping = (pose.y - this.before.y) / dt;
    const flop = this.flop.step(0, dt, Math.max(-5200, Math.min(5200, -ax * 0.42)) + (pose.lean - this.before.lean) / dt * -9);
    pose.flop += 36 * Math.tanh(flop / 36);
    pose.open += this.name === "snip" ? 0 : this.ears.step(0, dt, Math.max(-3600, Math.min(3600, -(ay * 0.05) - hopping * 3.2)));
    // Lean into the run-up, then swing back so the feet land first.
    const speed = Math.hypot(this.at.vx, this.at.vy) || 1, falling = Math.max(0, this.at.vy / speed);
    pose.lean += this.lean.step(Math.max(-22, Math.min(22, this.at.vx / u * 0.03)) * (1 - 1.7 * falling), dt);
    pose.face = this.rest.face * this.turn.step(this.facing, dt);
    if (this.cargo) this.swing.step(0, dt, Math.max(-4000, Math.min(4000, -ax * 0.8)));

    // Alive: breath, blinks, glances
    const t = now / 1000 + this.seed, close = awake ? 0 : 1;
    if (awake || this.sleepy) pose.squash += Math.sin(t * (awake ? 2.2 : 1.3)) * (awake ? 0.013 : 0.022) * (this.busy ? 0.3 : 1);
    let lid = close;
    if (awake) {
      this.blinkAt -= dt;
      if (this.blinkAt < 0) { lid = 1; if (this.blinkAt < -0.09) this.blinkAt = Math.random() < 0.2 ? 0.16 : 1.8 + Math.random() * 3.4; }
      this.attend(dt, now);
      if (this.name === "hope" && this.shy > 0) lid = 1;
    }
    if (pose.star > 0.3 || pose.dizzy > 0.3) lid = 0;
    const shut = this.lid.step(lid, dt);
    pose.lidL = Math.min(1, Math.max(0, pose.lidL + shut));
    pose.lidR = Math.min(1, Math.max(0, pose.lidR + shut));
    pose.lookX += this.lookX.x - this.rest.lookX;
    pose.lookY += this.lookY.x - this.rest.lookY;
    if (pose.dizzy > 0.3) pose.swirl += now * 0.6 % 360;

    this.bits = this.bits.filter(b => (b.age += dt) < b.life);
    for (const b of this.bits) {
      const drag = Math.exp(-dt * (b.kind === "puff" ? 5 : 2.2));
      b.vx *= drag;
      b.vy = b.vy * drag + (b.kind === "paper" ? 420 : b.kind === "spark" ? 120 : 0) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.turn += b.vx * dt * 6;
    }

    if (!this.busy && awake && !this.sleepy && this.fidgets.length) {
      this.fidgetAt -= dt;
      if (this.fidgetAt < 0) {
        this.fidgetAt = this.patience * (1 + Math.random() * 1.2);
        void this.play(this.fidgets[Math.floor(Math.random() * this.fidgets.length)]!);
      }
    }
    // Fully still once the eyes are shut, so nothing is drawn or computed.
    this.asleep = tired() && shut > 0.995 && !this.busy && this.flop.quiet && this.lean.quiet && this.turn.quiet;
    this.onFrame?.();
  }

  private reach() {
    const box = this.host.getBoundingClientRect();
    return Math.hypot(pointer.x - box.left - box.width / 2 - this.at.x, pointer.y - box.top - box.height / 2 - this.at.y);
  }
  // Eyes follow the pointer. Hope snaps back to praying when you get close.
  private attend(dt: number, now: number) {
    let x = this.rest.lookX, y = this.rest.lookY;
    const box = this.host.getBoundingClientRect();
    const target = this.gaze?.() ?? (pointer.seen && this.follow ? pointer : undefined);
    if (target) {
      const dx = target.x - (box.left + box.width / 2 + this.at.x), dy = target.y - (box.top + box.height * 0.45 + this.at.y), far = Math.hypot(dx, dy) || 1;
      const pull = Math.min(1, far / (this.size * 0.9));
      x = dx / far * pull * (this.facing < 0 ? -1 : 1);
      y = dy / far * pull;
      if (this.name === "hope") this.shy = far < this.size * 1.05 ? 0.7 : Math.max(0, this.shy - dt);
    } else if (now > this.lookUntil) this.shy = Math.max(0, this.shy - dt);
    this.lookX.step(x, dt);
    this.lookY.step(y, dt);
  }

  /** True while there is something new to draw. */
  get restless() { return this.dirty || !this.asleep || !tired() || this.busy || this.bits.length > 0; }

  render() {
    if (this.dirty) this.host.classList.add("alive"); // The still steps aside once there is a frame to show.
    this.dirty = false;
    const { canvas, ctx, pose, before, at, was } = this;
    const u = this.size / 100, W = canvas.width, H = canvas.height;
    canvas.style.transform = at.x || at.y ? `translate3d(${at.x.toFixed(2)}px, ${at.y.toFixed(2)}px, 0)` : "";
    // How far did any part of it move on screen since the last frame?
    const slide = Math.hypot(at.x - was.x + (pose.x - before.x) * u, at.y - was.y + (pose.y - before.y) * u);
    const swing = (Math.abs(pose.spin - before.spin) * 0.8 + Math.abs(pose.lean - before.lean) * 1.2 + Math.max(Math.abs(pose.open - before.open), Math.abs(pose.wing - before.wing) * 0.6, Math.abs(pose.flop - before.flop), Math.abs(pose.armR - before.armR) * 0.35) * 0.8 + Math.abs(pose.face - before.face) * 30 + Math.abs(pose.squash - before.squash) * 46) * u;
    const moved = (slide + swing) * SHUTTER;
    const samples = moved < 3 ? 1 : Math.min(quality, Math.ceil(moved / 2.2));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.scatter(ctx);
    if (samples === 1) return this.draw(this.pen, ctx, pose, 0, 0);
    const [buffer, sum] = spareCtx;
    for (const c of spare) if (c.width < W || c.height < H) { c.width = Math.max(c.width, W); c.height = Math.max(c.height, H); }
    sum.setTransform(1, 0, 0, 1, 0, 0);
    sum.globalCompositeOperation = "source-over";
    sum.clearRect(0, 0, W, H);
    sum.globalCompositeOperation = "lighter";
    sum.globalAlpha = 1 / samples;
    const between = { ...pose };
    for (let i = 0; i < samples; i++) {
      const back = i / (samples - 1) * SHUTTER;
      for (const key of POSE_KEYS) between[key] = pose[key] + (before[key] - pose[key]) * back;
      buffer.setTransform(1, 0, 0, 1, 0, 0);
      buffer.clearRect(0, 0, W, H);
      this.draw(this.blurPen, buffer, between, (was.x - at.x) * back, (was.y - at.y) * back);
      sum.drawImage(spare[0], 0, 0, W, H, 0, 0, W, H);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(spare[1], 0, 0, W, H, 0, 0, W, H);
  }
  private scatter(ctx: CanvasRenderingContext2D) {
    if (!this.bits.length) return;
    const u = this.size / 100 * PIXELS;
    for (const b of this.bits) {
      const t = b.age / b.life, size = b.size * (b.kind === "puff" ? 0.6 + t * 1.1 : b.kind === "spark" ? Math.sin(Math.min(1, t * 1.6 + 0.2) * Math.PI) : 1);
      ctx.setTransform(u, 0, 0, u, FEET_X * u, FEET_Y * u);
      ctx.translate(b.x, b.y);
      ctx.rotate(b.turn * Math.PI / 180);
      if (b.kind === "paper") ctx.scale(size, size * Math.cos(b.age * 14));
      else ctx.scale(size, size);
      if (b.kind === "puff") this.pen.oval(0, 0, 1, 1, b.color, 0.75 * (1 - t));
      else this.pen.fill(b.kind === "spark" ? SPARK : "M-1 -.62H1V.62H-1Z", b.color, Math.min(1, (1 - t) * 3));
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  private draw(pen: CanvasPen, ctx: CanvasRenderingContext2D, pose: Pose, dx: number, dy: number) {
    const u = this.size / 100 * PIXELS;
    ctx.setTransform(u, 0, 0, u, FEET_X * u + dx * PIXELS, FEET_Y * u + dy * PIXELS);
    ctx.lineCap = ctx.lineJoin = "round"; // Resizing a canvas forgets this.
    // Speed stretches the body along its path, like a drawn smear.
    const vx = this.at.vx / this.size, vy = this.at.vy / this.size, speed = Math.hypot(vx, vy);
    if (speed > 2.2) {
      const stretch = Math.min(0.34, (speed - 2.2) * 0.03), angle = Math.atan2(vy, vx);
      ctx.translate(0, -48);
      ctx.rotate(angle);
      ctx.scale(1 + stretch, 1 - stretch * 0.55);
      ctx.rotate(-angle);
      ctx.translate(0, 48);
    }
    if (this.cargo) { ctx.save(); ctx.translate(pose.x, pose.y); this.cargo(ctx, this.swing.x, pose.face); ctx.restore(); }
    drawCrew(pen, this.name, pose);
  }
}

// ── One loop for everyone ──────────────────────────────────────────────────
export const crew = new Map<Element, Actor>();
const sight = new IntersectionObserver(entries => {
  for (const e of entries) {
    const actor = crew.get(e.target);
    if (actor) actor.visible = e.isIntersecting;
  }
  wake();
}, { rootMargin: "160px" });
// Exactly one frame is ever queued. A wake() from inside a frame only asks for
// the next one, because queueing it there as well would double the work each time.
let running = 0, last = 0, slow = 0, inside = false, asked = false;
function frame(now: number) {
  running = 0;
  inside = true;
  asked = false;
  const dt = Math.min(0.034, Math.max(0.001, (now - last) / 1000));
  // Dropping frames looks worse than a rougher blur, so trade one for the other.
  slow = now - last > 24 ? slow + 1 : Math.max(0, slow - 0.25);
  if (slow > 5 && quality > 5) { quality = Math.max(5, Math.round(quality * 0.7)); slow = 0; }
  last = now;
  let again = false;
  for (const actor of [...crew.values()]) {
    if (!actor.host.isConnected) { actor.retire(); continue; }
    if ((!actor.visible && !actor.busy) || !actor.restless) continue;
    again = true;
    try {
      actor.update(dt, now);
      actor.render();
    } catch (error) {
      // One broken drawing must not stop the page. Its still picture comes back.
      console.error(error);
      actor.retire();
      actor.host.classList.remove("alive");
      actor.canvas.remove();
    }
  }
  inside = false;
  if ((again || asked) && !document.hidden) running = requestAnimationFrame(frame);
}
new MutationObserver(() => { for (const actor of crew.values()) actor.recolor(); wake(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
export function wake() {
  asked = true;
  if (inside || running || document.hidden) return;
  last = performance.now();
  running = requestAnimationFrame(frame);
}
document.addEventListener("visibilitychange", wake);

/** Brings a still to life, or returns nothing when the browser cannot draw. */
export function bringToLife(host: HTMLElement | null, { below, poke = true }: { below?: number; poke?: boolean } = {}): Actor | undefined {
  if (!host) return;
  const known = crew.get(host);
  if (known) return known;
  if (!spareCtx[0] || !spareCtx[1]) return; // No canvas here, so the still stays.
  const actor = new Actor(host, host.dataset.crew as MascotName, below);
  actor.sleepy = "sleepy" in host.dataset;
  // Everyone does something when poked.
  if (poke) host.addEventListener("click", () => { if (!actor.busy) void actor.play(Math.random() < 0.35 ? "flip" : "trick"); });
  return actor;
}
/** A new character for a script to place, as a still until it is brought to life. */
export function crewNode(name: MascotName, css = "", pose?: Extra) {
  const node = document.createElement("span");
  node.className = "crew " + css;
  node.dataset.crew = name;
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = crewSvg(name, pose);
  return node;
}
/** Wakes a still the first time it is on screen, so hidden screens cost nothing. */
export function whenSeen(host: HTMLElement | null, run?: (actor: Actor) => void) {
  onArrival(host, () => {
    const actor = bringToLife(host);
    if (actor) run?.(actor);
  }, 0.01);
}
/** Waits off stage and makes an entrance once its scene is on screen. A sleeping
 * character is simply there, and never vanishes just to come back. */
export function enter(actor: Actor, scene: Element | null, away: Point, run: () => void, amount = 0.35) {
  let due = true;
  const wait = () => { if (due) actor.put(napping ? 0 : away.x, napping ? 0 : away.y); };
  wait();
  document.addEventListener("crew-nap", wait);
  onArrival(scene, () => {
    due = false;
    if (!napping) run();
  }, amount);
}
/** Runs once when an element is first properly on screen. */
export function onArrival(target: Element | null, run: () => void, amount = 0.35) {
  if (!target) return;
  const watch = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting)) return;
    watch.disconnect();
    run();
  }, { threshold: amount });
  watch.observe(target);
}
