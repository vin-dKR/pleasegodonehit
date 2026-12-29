// The crew, full body. Each character is a function of a Pose, so one drawing
// covers standing still, hopping, flying, napping and being thrown.
//
// Stage units: 100 is standing height, feet on y = 100, centred on x = 50.
import type { MascotName } from "./mascots";
import { SvgPen, type Fade, type Paint, type Pen } from "./pen";

export interface Pose {
  /** Offset from the standing spot. Negative y is up. */
  x: number; y: number;
  /** Tilt around the feet, and around the middle, in degrees. */
  lean: number; spin: number;
  /** Below zero squashes, above zero stretches. Volume is kept. */
  squash: number;
  /** 1 faces the way it is drawn, -1 is mirrored. Passing 0 is a turn. */
  face: number;
  /** Blades, ears or beak, in degrees from rest. */
  open: number;
  /** Lag of loose parts: ears, crest, tail. */
  flop: number;
  armL: number; bendL: number; armR: number; bendR: number;
  legL: number; legR: number;
  wing: number;
  /** 1 is hands together. */
  pray: number;
  lookX: number; lookY: number;
  /** 0 open, 1 closed. */
  lidL: number; lidR: number;
  pupil: number; star: number; dizzy: number; swirl: number;
  brow: number;
  /** -1 worried, 0 content, 1 wide open. */
  mouth: number;
}
const STILL: Pose = {
  x: 0, y: 0, lean: 0, spin: 0, squash: 0, face: 1, open: 0, flop: 0, armL: 14, bendL: 16, armR: -14, bendR: -16, legL: 0, legR: 0, wing: 0, pray: 0,
  lookX: 0, lookY: -0.9, lidL: 0, lidR: 0, pupil: 1, star: 0, dizzy: 0, swirl: 0, brow: 0, mouth: 0,
};
export const REST: Record<MascotName, Pose> = {
  hope: { ...STILL, pray: 1, lidL: 1, brow: 0.5, lookX: 0.25 },
  one: { ...STILL },
  snip: { ...STILL, open: 12 },
  lucky: { ...STILL, open: 0, armL: -58, bendL: -26, armR: 58, bendR: 26 },
  dove: { ...STILL, open: 0, lookX: -0.4 },
};
export const POSE_KEYS = Object.keys(STILL) as (keyof Pose)[];

// ── Paint ──────────────────────────────────────────────────────────────────
const INK = "#10163a", CORAL = "#ff5f52", SOLE = "#ffffff", LINE = "#dd9206", PEACH = "#ff9a3d", PINK = "#ffb3c4", ORANGE = "#ff9d1c";
const fade = (y0: number, y1: number, ...stops: [number, string, string?][]): Fade => ({ y0, y1, stops });
const GOLD = fade(8, 94, [0, "#ffec86"], [0.45, "#ffd62e"], [1, "#ffb515"]);
const LIMB = fade(50, 100, [0, "#ffcf2b"], [1, "#ffae10"]);
const LOOP = fade(-54, 54, [0, "#ffec86"], [0.45, "#ffd62e"], [1, "#ffb515"]);
const LOOP_BACK = fade(-54, 54, [0, "#fbc833"], [1, "#e89300"]);
const EAR = fade(-50, 10, [0, "#ffec86"], [0.5, "#ffd62e"], [1, "#ffb515"]);
const EAR_BACK = fade(-50, 10, [0, "#fbc833"], [1, "#e89300"]);
const SHINE = fade(-50, 10, [0, "#fffbe0"], [1, "#ffe88a"]);
const BEAK = fade(-9, 6, [0, "#ffe97a"], [1, "#ffc21c"]);
const BEAK_BACK = fade(-9, 6, [0, "#f9b81f"], [1, "#e48c00"]);
const CLOUD = fade(12, 96, [0, "#ffffff", "--fur-top"], [0.55, "#eef3ff", "--fur-mid"], [1, "#bfd0ff", "--fur-low"]);
const WING = fade(-12, 34, [0, "#ffffff", "--fur-top"], [0.5, "#dfe8ff", "--wing-mid"], [1, "#a9c0ff", "--wing-low"]);
const TAIL = fade(-10, 14, [0, "#dbe5ff", "--wing-mid"], [1, "#9fb8ff", "--wing-low"]);
const IRIS = fade(-9, 9, [0, "#0b1030"], [0.5, "#14225f"], [1, "#2f55e0"]);
const EDGE = "#e89c0c", FUR_EDGE = "#a9beff";
const HAND = fade(56, 96, [0, "#fff3b0"], [1, "#ffdb4d"]);

// ── Shared parts ───────────────────────────────────────────────────────────
const SPARK = "M0 -1Q.14 -.14 1 0Q.14 .14 0 1Q-.14 .14 -1 0Q-.14 -.14 0 -1Z";
const SWIRL = "M0 0C.12 -.16 .34 -.1 .34 .1C.34 .36 .02 .44 -.2 .32C-.5 .16 -.5 -.3 -.2 -.48C.16 -.7 .66 -.46 .7 0C.74 .5 .3 .82 -.12 .82";
const GRIN = "M-1 0C-.6 .16 .6 .16 1 0C.96 .78 .52 1.16 0 1.16S-.96 .78 -1 0Z";
const TONGUE = "M-.5 .84C-.26 .5 .26 .5 .5 .84C.34 1.06 .18 1.16 0 1.16S-.34 1.06 -.5 .84Z";
const SHOE = "M-9 3.4C-10 -2 -6.4 -5 -1.4 -5H2.6C6.6 -5 9 -2.6 9 1.2V3.4Z";
const SHOE_SOLE = "M-9.4 2.8H9.4V3.6A1.9 1.9 0 0 1 7.5 5.5H-7.5A1.9 1.9 0 0 1 -9.4 3.6Z";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function eye(pen: Pen, x: number, y: number, R: number, lid: number, p: Pose, lash = 3.6) {
  if (lid > 0.86) {
    // Closed: a calm curve, the same one Hope prays with.
    pen.limb(x - R * 0.72, y + 1, x, y + 1 + R * 1.16, x + R * 0.72, y + 1, lash, INK);
    return;
  }
  pen.save();
  pen.move(x, y + R * 0.2 * lid);
  pen.scale(1 + lid * 0.12, 1 - lid * 0.92);
  pen.oval(0, 0, R, R, "#fff");
  if (p.dizzy > 0.5) {
    pen.turn(p.swirl);
    pen.scale(R * 0.92, R * 0.92);
    pen.line(SWIRL, INK, 0.2);
  } else {
    const r = R * (0.71 + 0.11 * p.star) * p.pupil, reach = R - r + R * 0.03;
    const far = Math.hypot(p.lookX, p.lookY) || 1, pull = Math.min(1, far) / far * reach * (1 - p.star);
    pen.move(p.lookX * pull, p.lookY * pull);
    pen.save();
    pen.scale(r / 9, r / 9);
    pen.oval(0, 0, 9, 9, IRIS);
    pen.restore();
    if (p.star > 0.05) {
      pen.save();
      pen.scale(r * 0.9 * p.star, r * 0.9 * p.star);
      pen.fill(SPARK, "#ffe25c");
      pen.restore();
    }
    if (p.star < 0.95) {
      pen.save();
      pen.move(r * 0.3, -r * 0.34);
      pen.scale(r * 0.46 * (1 - p.star), r * 0.46 * (1 - p.star));
      pen.fill(SPARK, "#fff");
      pen.restore();
      pen.oval(-r * 0.3, r * 0.34, r * 0.13, r * 0.13, "#fff", 0.85 * (1 - p.star));
    }
  }
  pen.restore();
}

function mouth(pen: Pen, x: number, y: number, w: number, value: number) {
  if (value > 0.25) {
    pen.save();
    pen.move(x, y - 1);
    pen.scale(w * (0.86 + value * 0.2), w * (0.35 + value * 0.75));
    pen.fill(GRIN, INK);
    pen.fill(TONGUE, "#ff7d6e");
    pen.restore();
  } else pen.limb(x - w * 0.86, y - value * 0.5, x, y + w * 0.92 * (value < 0 ? value * 0.9 : 1), x + w * 0.86, y - value * 0.5, 2.5, INK);
}
const brow = (pen: Pen, x: number, y: number, w: number, side: number, value: number) =>
  pen.limb(x - w, y - side * Math.min(0, value) * 3.4 - Math.max(0, value) * 2.4, x, y - 3.2 - Math.max(0, value) * 4, x + w, y + side * Math.min(0, value) * 3.4 - Math.max(0, value) * 2.4, 2.8, INK);

function arm(pen: Pen, x: number, y: number, angle: number, bend: number, paint: Paint, hand: Paint, edge: string, size = 1) {
  const a = angle * Math.PI / 180, b = (angle + bend) * Math.PI / 180, L = 11.5 * size;
  const ex = x + Math.sin(a) * -L, ey = y + Math.cos(a) * L, hx = ex - Math.sin(b) * L * 0.92, hy = ey + Math.cos(b) * L * 0.92;
  const cx = ex - (hx - x) * 0.08, cy = ey - (hy - y) * 0.02;
  pen.limb(x, y, cx, cy, hx, hy, 6.6 * size + 2.4, edge);
  pen.oval(hx, hy, 5.4 * size + 1.2, 5.4 * size + 1.2, edge);
  pen.limb(x, y, cx, cy, hx, hy, 6.6 * size, paint);
  pen.oval(hx, hy, 5.4 * size, 5.4 * size, hand);
}

function shoe(pen: Pen, x: number, y: number, hip: number, swing: number) {
  // Feet stay flat on the ground and dangle in the air.
  const a = swing * Math.PI / 180, fx = x - Math.sin(a) * 10, fy = y + (Math.cos(a) - 1) * 8;
  pen.limb(x, hip, x, (hip + fy) / 2, fx, fy - 2, 5.4, LIMB);
  pen.save();
  pen.move(fx - 1.4, fy);
  pen.turn(swing * 0.7);
  pen.fill(SHOE, CORAL);
  pen.fill(SHOE_SOLE, SOLE);
  pen.restore();
}

function prayer(pen: Pen, cx: number, dy: number, size: number, beg: number) {
  pen.save();
  pen.move(cx, dy + 76 - beg);
  pen.scale(size, size);
  pen.move(-50, -76);
  for (const k of [-1, 1]) {
    pen.save();
    if (k < 0) { pen.move(100, 0); pen.scale(-1, 1); }
    pen.limb(82, 58, 88, 92, 66, 91, 10.6, EDGE);
    pen.limb(82, 58, 88, 92, 66, 91, 7.8, LIMB);
    pen.fill("M65.8 83.2L55.6 94.2L60.6 98.8L70.8 87.8Z", "#fff");
    pen.line("M65.8 83.2L55.6 94.2L60.6 98.8L70.8 87.8Z", LINE, 1.7);
    pen.restore();
  }
  for (const k of [1, -1]) {
    pen.save();
    if (k < 0) { pen.move(100, 0); pen.scale(-1, 1); }
    pen.fill("M50 56C53.6 56 56 58.4 56.9 62L60 75.5C60.8 79 62.6 82 64.8 84.3L56.5 93.2C54 91.5 52 90.8 50 90.8Z", HAND);
    pen.line("M50 56C53.6 56 56 58.4 56.9 62L60 75.5C60.8 79 62.6 82 64.8 84.3L56.5 93.2C54 91.5 52 90.8 50 90.8Z", LINE, 1.7);
    pen.line("M53.7 63.5L55.6 73.5", LINE, 1.3);
    pen.restore();
  }
  pen.fill("M46.2 88.5C45.3 83.5 46 78.5 50 78.5S54.7 83.5 53.8 88.5Z", "#fff2ab");
  pen.line("M46.2 88.5C45.3 83.5 46 78.5 50 78.5S54.7 83.5 53.8 88.5M50 78.5V90.5", LINE, 1.5);
  pen.restore();
}
function screw(pen: Pen, x: number, y: number, turn: number) {
  pen.oval(x, y, 4.3, 4.3, INK);
  pen.save();
  pen.move(x, y);
  pen.turn(turn);
  pen.line("M-2.2 0H2.2", "#8fa4ea", 1.3);
  pen.restore();
}

// ── Bodies ─────────────────────────────────────────────────────────────────
const ONE_BODY = "M34 60.5H23.5C16.5 60.5 12.5 56.5 12.5 50V44C12.5 39 14.5 35.5 18.5 32.5L41 16.5C46 13 51 11.5 57 11.5H67C78 11.5 85.5 19 85.5 30V79C85.5 87.5 80 92.5 72 92.5H47.5C39.5 92.5 34 87.5 34 79Z";
const BLADE = "M-.4 -28C0 -12.6 6.5 -13 8.8 -4C11.2 6 11 24 5.8 43L3 53.5C2.3 56 -1.4 56 -2 53.4L-8.4 9C-9.4 1 -12.5 -7.5 -19.5 -9.7L-20.5 -30Z";
const BLADE_EDGE = "M-8.2 6L-2 53.4C-1.7 54.8 -.6 55.5 .6 55.4Z";
const HARE_BODY = "M13 74C11 53.5 26.5 42.5 50 42.5S89 53.5 87 74C86 89.5 71 94.5 50 94.5S14 89.5 13 74Z";
const HARE_EAR = "M-8.5 10C-13.5 -8 -12.5 -30 -1.5 -48.5C-.6 -50 1.6 -49.6 1.9 -47.9C4.2 -33 6.6 -12 7 10Z";
const HARE_EDGE = "M1.9 -47.9C4.2 -33 6.6 -12 7 10H2.2C2.4 -12 1.6 -32 .2 -48.8C1 -49.3 1.7 -48.9 1.9 -47.9Z";
const HARE_NOSE = "M46.9 74.2q3.1 -1.7 6.2 0q.6 .6 0 1.3l-2.2 2q-.9 .7 -1.8 0l-2.2 -2q-.6 -.7 0 -1.3Z";
const HARE_FOOT = "M-12 3C-12.5 -2 -8 -5.5 0 -5.5S12.5 -2 12 3C11.8 5.2 9 5.8 0 5.8S-11.8 5.2 -12 3Z";
const BIRD_BODY = "M29.5 61C27.5 38 42 20 61 19.5C65.5 11 73 7 82 7.5C78 11.5 76.2 15.5 75.6 21C89 27 97 40.5 97 57C97 79 82 93 61.5 93C43 93 31 80 29.5 61Z";
const BIRD_WING = "M-9 -5C-3 -13 12 -13.5 23 -6C32 .5 38.5 11 41 24C36 25.5 31 25 27.5 22.5C27 27 24 30 19 31C17 27.5 13.5 26.5 9.5 27C-1 24.5 -13 9 -9 -5Z";
const BIRD_FEATHER = "M4 12C12 15 20 17 27.5 22.5M1 4C12 6 24 9 33 15";
const BIRD_TAIL = "M-6 -9C6 -10 17 -6 25 1L17.5 3.5L22.5 9L13 9.5L14.5 15.5C6 14.5 -3 10 -8 3Z";
const BIRD_BEAK = "M4 -8C-8 -11.2 -25 -9 -38.5 -1.7C-40.4 -.6 -40.2 1.3 -38.2 1.8C-26 4.5 -10 5.4 4 4.7Z";
const BIRD_BEAK_EDGE = "M-38.2 1.8C-26 4.5 -10 5.4 4 4.7Z";
const BIRD_FOOT = "M0 0L-6.5 4.5M0 0L-.5 5M0 0L5.5 4.5";

function numeral(pen: Pen, p: Pose, hope: boolean) {
  const praying = p.pray > 0.5;
  shoe(pen, 47.5, 95, 88, p.legL);
  shoe(pen, 73, 95, 88, p.legR);
  pen.save();
  squash(pen, p, 93);
  if (!praying) arm(pen, 82, 64, p.armR, p.bendR, LIMB, "#ffdc55", EDGE);
  pen.fill(ONE_BODY, GOLD);
  pen.oval(42, 61, 5.2, 3.1, PEACH, 0.6);
  pen.oval(78, 61, 5.2, 3.1, PEACH, 0.6);
  eye(pen, 46.5, 43.5, 11.8, p.lidL, p);
  eye(pen, 71.5, 43.5, 11.8, p.lidR, p);
  if (hope || Math.abs(p.brow) > 0.3) {
    if (p.lidL < 0.86) brow(pen, 46, 27, 6.5, 1, p.brow);
    if (p.lidR < 0.86) brow(pen, 71.5, 27, 6.5, -1, p.brow);
  }
  if (praying) prayer(pen, 59.7, 0, 0.8, (p.pray - 1) * 10);
  else {
    mouth(pen, 59, 63, 5.4, p.mouth);
    arm(pen, 38, 66, p.armL, p.bendL, LIMB, "#ffdc55", EDGE);
  }
  pen.restore();
}
function squash(pen: Pen, p: Pose, base: number) {
  const sy = clamp(1 + p.squash, 0.45, 1.7), sx = 1 / Math.pow(sy, 0.72);
  pen.move(50, base);
  pen.scale(sx, sy);
  pen.move(-50, -base);
}

const DRAW: Record<MascotName, (pen: Pen, p: Pose) => void> = {
  one: (pen, p) => numeral(pen, p, false),
  hope: (pen, p) => numeral(pen, p, true),
  snip(pen, p) {
    pen.save();
    squash(pen, p, 100);
    const blade = (side: number) => {
      // Each half is a loop, a shank and the opposite leg, turning on the screw.
      pen.save();
      pen.move(50, 45);
      if (side < 0) pen.scale(-1, 1);
      pen.turn(-(p.open + (side > 0 ? p.legL : p.legR)));
      const front = side > 0;
      pen.fill(BLADE, front ? LOOP : LOOP_BACK);
      pen.fill(BLADE_EDGE, front ? "#fff3b0" : "#ffd968", 0.9);
      pen.oval(-20.5, -30, 20.5, 20.5, front ? LOOP : LOOP_BACK);
      pen.restore();
      const t = (p.open + (front ? p.legL : p.legR)) * Math.PI / 180;
      const ex = -20.5 * Math.cos(t) - 30 * Math.sin(t), ey = 20.5 * Math.sin(t) - 30 * Math.cos(t);
      eye(pen, 50 + side * ex, 45 + ey, 15, front ? p.lidL : p.lidR, p, 4.2);
    };
    blade(-1);
    blade(1);
    if (Math.abs(p.brow) > 0.3) { brow(pen, 24, -2, 7, 1, p.brow); brow(pen, 76, -2, 7, -1, p.brow); }
    screw(pen, 50, 45.5, p.open * 3);
    pen.restore();
  },
  lucky(pen, p) {
    pen.save();
    squash(pen, p, 95);
    pen.oval(87 + p.flop * 0.05, 80, 8, 8, CLOUD);
    const ear = (side: number) => {
      pen.save();
      pen.move(50, 40);
      pen.turn(side * (-24 - p.open) + p.flop);
      if (side < 0) pen.scale(-1, 1);
      pen.fill(HARE_EAR, side > 0 ? EAR : EAR_BACK);
      pen.fill(HARE_EDGE, side > 0 ? SHINE : "#ffd968", side > 0 ? 1 : 0.75);
      pen.restore();
    };
    ear(-1);
    ear(1);
        pen.fill(HARE_BODY, CLOUD);
    screw(pen, 50, 41, p.open * 3);
    pen.oval(20.5, 73, 5, 3.1, PINK, 0.85);
    pen.oval(79.5, 73, 5, 3.1, PINK, 0.85);
    eye(pen, 35, 63, 12, p.lidL, p);
    eye(pen, 65, 63, 12, p.lidR, p);
    if (Math.abs(p.brow) > 0.3) { brow(pen, 35, 48, 6, 1, p.brow); brow(pen, 65, 48, 6, -1, p.brow); }
    pen.fill(HARE_NOSE, "#ff8f7a");
    if (p.mouth > 0.25 || p.mouth < -0.2) mouth(pen, 50, 80, 4.6, p.mouth);
    else pen.line("M45.2 80q2.5 2.6 4.8 0q2.3 2.6 4.8 0", INK, 1.7);
    arm(pen, 25, 82.5, p.armL, p.bendL, "#f6f8ff", "#fff", FUR_EDGE, 0.78);
    arm(pen, 75, 82.5, p.armR, p.bendR, "#f6f8ff", "#fff", FUR_EDGE, 0.78);
    pen.restore();
    for (const [x, swing] of [[32, p.legL], [68, p.legR]] as const) {
      const a = swing * Math.PI / 180;
      pen.save();
      pen.move(x - Math.sin(a) * 9, 94.5 + (1 - Math.cos(a)) * -5);
      pen.turn(swing * 0.7);
      pen.fill(HARE_FOOT, CLOUD);
      pen.line("M-4 1.5V4.5M1.5 1.5V4.5", "#9db4f5", 1.4);
      pen.restore();
    }
  },
  dove(pen, p) {
    for (const [x, swing] of [[55, p.legL], [70, p.legR]] as const) {
      const a = swing * Math.PI / 180, fx = x - Math.sin(a) * 9, fy = 95 - (1 - Math.cos(a)) * 8;
      pen.limb(x, 86, x, 91, fx, fy, 3, ORANGE);
      pen.save();
      pen.move(fx, fy);
      pen.turn(swing * 0.9);
      pen.line(BIRD_FOOT, ORANGE, 2.8);
      pen.restore();
    }
    pen.save();
    squash(pen, p, 94);
    pen.save();
    pen.move(90, 72);
    pen.turn(p.flop * 0.6 - 6);
    pen.fill(BIRD_TAIL, TAIL);
    pen.restore();
    // Far wing peeks out while flying.
    if (Math.abs(p.wing) > 8) { pen.save(); pen.move(66, 52); pen.turn(-p.wing * 0.92 - 12); pen.scale(0.84, 0.84); pen.fill(BIRD_WING, TAIL); pen.restore(); }
    const beak = (under: boolean) => {
      pen.save();
      pen.move(37, 55);
      pen.turn(under ? -4 - p.open * 0.7 : 26 + p.open);
      if (under) pen.scale(0.92, -0.92);
      else pen.scale(0.92, 0.92);
      pen.fill(BIRD_BEAK, under ? BEAK_BACK : BEAK);
      pen.fill(BIRD_BEAK_EDGE, under ? "#ffd968" : "#fff3b0", 0.9);
      pen.restore();
    };
    beak(true);
    beak(false);
    pen.fill(BIRD_BODY, CLOUD);
    screw(pen, 36.5, 55.5, p.open * 3);
    pen.oval(50, 67.5, 5.6, 3.4, PINK, 0.85);
    eye(pen, 57, 46, 13.2, p.lidL, p);
    if (p.lidL < 0.86) brow(pen, 64, 25.5, 6, -1, p.brow || 0.35);
    pen.save();
    pen.move(73, 63);
    pen.turn(-p.wing + p.flop * 0.4);
    pen.scale(0.86, 0.9);
    pen.fill(BIRD_WING, WING);
    pen.line(BIRD_FEATHER, "#8fabff", 1.5, 0.8);
    pen.restore();
    pen.restore();
  },
};

/** Draws a character with its feet at the pen's origin. One unit is 1/100 of its height. */
export function drawCrew(pen: Pen, name: MascotName, p: Pose) {
  pen.save();
  pen.move(p.x, p.y);
  pen.turn(p.lean);
  pen.move(0, -48);
  pen.turn(p.spin);
  pen.scale(Math.abs(p.face) < 0.04 ? 0.04 : p.face, 1);
  pen.move(-50, -52);
  DRAW[name](pen, p);
  pen.restore();
}

let count = 0;
/** A still for the server, for no-motion visitors and for the first paint. */
export function crewSvg(name: MascotName, change: Partial<Pose> = {}) {
  const pen = new SvgPen("cr" + (typeof window === "undefined" ? "s" : "c") + (++count).toString(36) + "-");
  pen.move(50, 100);
  drawCrew(pen, name, { ...REST[name], ...change });
  pen.restore();
  return `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">${pen}</svg>`;
}
