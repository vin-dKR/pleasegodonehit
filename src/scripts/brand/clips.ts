// Moves. Values are added to the character's resting pose, times are seconds.
// Every move follows the same grammar: wind up, go, overshoot, settle.
import { REST, type Pose } from "./cast";
import type { MascotName } from "./mascots";

export type Ease = (t: number) => number;
export const line: Ease = t => t;
export const quadIn: Ease = t => t * t;
export const quadOut: Ease = t => t * (2 - t);
export const smooth: Ease = t => t * t * (3 - 2 * t);
export const swift: Ease = t => 1 - (1 - t) ** 3;
export const backOut: Ease = t => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

type Key = readonly [at: number, value: number, ease?: Ease];
type Tracks = Partial<Record<keyof Pose, readonly Key[]>>;
export interface Clip {
  time: number;
  tracks: Tracks;
  /** Moments other things can react to, such as touching down. */
  cues?: readonly (readonly [at: number, name: string])[];
}

export function sample(keys: readonly Key[], t: number) {
  let from = 0, value = 0;
  for (const [at, to, ease = smooth] of keys) {
    if (t < at) return value + (to - value) * ease(at === from ? 1 : (t - from) / (at - from));
    from = at;
    value = to;
  }
  return value;
}

/** Up and down once. The arc is ballistic, so it reads as weight. */
export function hop(height = 34, extra: Tracks = {}): Clip {
  const air = 0.16 + Math.sqrt(height) * 0.052, up = 0.17, top = up + air / 2, down = up + air;
  return {
    time: down + 0.42,
    cues: [[up, "off"], [down, "land"]],
    tracks: {
      squash: [[0.12, -0.23, quadOut], [up, -0.2], [up + 0.05, 0.2, quadOut], [top, 0.02], [down - 0.03, 0.15, quadIn], [down + 0.05, -0.25, quadOut], [down + 0.17, 0.08], [down + 0.28, -0.03], [down + 0.4, 0]],
      y: [[up, 0], [top, -height, quadOut], [down, 0, quadIn]],
      legL: [[up, 0], [top, 24], [down, 4], [down + 0.1, 0]], legR: [[up, 0], [top, -20], [down, -4], [down + 0.1, 0]],
      wing: [[up, -6], [up + 0.12, 74], [top + 0.04, 6], [down - 0.05, 52], [down + 0.14, 0]],
      open: [[up, -4], [top, 9], [down + 0.05, -6], [down + 0.2, 0]],
      ...extra,
    },
  };
}
const ARMS_UP: Tracks = {
  armL: [[0.12, 22], [0.36, 112, swift], [0.62, 104], [0.86, -8], [1, 0]], armR: [[0.12, -22], [0.36, -112, swift], [0.62, -104], [0.86, 8], [1, 0]],
};
const LUCKY_ARMS_UP: Tracks = {
  armL: [[0.12, 0], [0.36, 186, swift], [0.62, 176], [0.9, 0]], bendL: [[0.36, 26], [0.9, 0]], armR: [[0.12, 0], [0.36, -186, swift], [0.62, -176], [0.9, 0]], bendR: [[0.36, -26], [0.9, 0]],
};
const JOY: Tracks = { star: [[0.12, 0], [0.24, 1, swift], [0.9, 1], [1.05, 0]], mouth: [[0.1, 0], [0.22, 1, swift], [0.86, 0.9], [1.05, 0]] };

const chain = (...clips: Clip[]): Clip => {
  let offset = 0;
  const tracks: Record<string, Key[]> = {}, cues: [number, string][] = [];
  for (const clip of clips) {
    for (const [name, keys] of Object.entries(clip.tracks)) for (const [at, value, ease] of keys) (tracks[name] ??= []).push([at + offset, value, ease]);
    for (const [at, name] of clip.cues ?? []) cues.push([at + offset, name]);
    offset += clip.time;
  }
  return { time: offset, tracks: tracks as Tracks, cues };
};

const up = (name: MascotName) => name === "lucky" ? LUCKY_ARMS_UP : ARMS_UP;
// Hope has to let go of the prayer to celebrate, and opens both eyes.
const letGo = (name: MascotName, time: number): Tracks => name !== "hope" ? {} : { pray: [[0.1, 0], [0.11, -1, line], [time - 0.12, -1], [time - 0.11, 0, line]], lidL: [[0.08, 0], [0.18, -1], [time - 0.2, -1], [time, 0]] };

const waves = (times: number, size: number, base: number, start = 0.18, beat = 0.15): Key[] =>
  [[start, base, backOut], ...Array.from({ length: times * 2 }, (_, i): Key => [start + beat * (i + 1), base + (i % 2 ? 0 : size)]), [start + beat * (times * 2 + 1.6), 0]];

/** No, not that one. */
const shake = (size: number, start = 0.1, beat = 0.09): Key[] => [[start, -size], [start + beat, size], [start + beat * 2, -size], [start + beat * 3, size * 0.6], [start + beat * 4.4, 0]];

export const MOVES = {
  hop: (_: MascotName) => hop(30, { mouth: [[0.1, 0], [0.2, 0.8, swift], [0.7, 0]] }),
  cheer: (name: MascotName): Clip => {
    const one = hop(42, { ...up(name), ...JOY });
    const both = chain(one, hop(26, { ...up(name), ...JOY }));
    return { ...both, tracks: { ...both.tracks, ...letGo(name, both.time) } };
  },
  flip: (name: MascotName): Clip => {
    const clip = hop(66, { ...up(name), ...JOY }), down = clip.cues![1]![0];
    return { ...clip, tracks: { ...clip.tracks, spin: [[0.16, 0], [0.24, -20, quadIn], [down - 0.03, -352, line], [down + 0.08, -360, quadOut]], ...letGo(name, clip.time) } };
  },
  wave: (name: MascotName): Clip => name === "snip"
    ? { time: 1.1, tracks: { lean: [[0.2, -7, backOut], [0.8, -7], [1.05, 0]], open: waves(3, 15, -4, 0.12, 0.1), mouth: [[0.2, 1], [1, 0]] } }
    : name === "dove"
    ? { time: 1.35, tracks: { wing: waves(3, 34, 62, 0.16, 0.13), lean: [[0.2, -5, backOut], [1, -5], [1.3, 0]], open: [[0.2, 12], [1, 6], [1.3, 0]] } }
    : name === "lucky"
    ? { time: 1.4, tracks: { armR: waves(3, -22, -170, 0.2, 0.14), flop: waves(3, 12, -5, 0.2, 0.14), lean: [[0.2, 5, backOut], [1.05, 5], [1.35, 0]], mouth: [[0.2, 0.7], [1.1, 0.6], [1.35, 0]] } }
    : name === "hope"
    ? { time: 1.15, tracks: { pray: waves(4, 0.55, 0, 0.06, 0.1), squash: waves(4, -0.05, 0, 0.06, 0.1), brow: [[0.15, -1.2], [0.95, -1.2], [1.12, 0]] } }
    : { time: 1.4, tracks: { armR: waves(3, -26, -128, 0.2, 0.14), lean: [[0.2, 5, backOut], [1.05, 5], [1.35, 0]], squash: [[0.12, -0.08], [0.26, 0.05], [0.5, 0]], mouth: [[0.2, 0.8], [1.1, 0.7], [1.35, 0]] } },
  /** The signature move, different for everyone. */
  trick: (name: MascotName): Clip => {
    if (name === "one") return { ...hop(38, { armR: [[0.14, 18], [0.34, -92, backOut], [1.05, -92], [1.3, 0]], bendR: [[0.14, 0], [0.34, -62, backOut], [1.05, -62], [1.3, 0]], armL: [[0.3, 34], [1.05, 34], [1.3, 0]], bendL: [[0.3, -96], [1.05, -96], [1.3, 0]], star: [[0.3, 0], [0.42, 1, swift], [1.05, 1], [1.25, 0]], mouth: [[0.2, 0], [0.32, 1, swift], [1.05, 0.9], [1.25, 0]] }), time: 1.35, cues: [[0.17, "off"], [0.36, "shine"], [0.65, "land"]] };
    if (name === "hope") return { time: 1.7, cues: [[0.5, "shine"]], tracks: { pray: waves(3, 0.7, 0, 0.05, 0.09), lidL: [[0.6, 0], [0.74, -1, swift], [1.3, -1], [1.46, 0]], brow: [[0.6, 0], [0.74, 1], [1.3, 1], [1.5, 0]], squash: [[0.6, 0], [0.7, -0.08], [0.8, 0.09], [1.3, 0.03], [1.5, 0]], lookY: [[0.74, 0], [0.85, -0.4], [1.4, 0]] } };
    if (name === "snip") return { ...hop(20), time: 1.25, cues: [[0.24, "snip"], [0.44, "snip"], [0.64, "snip"], [0.84, "land"]], tracks: { open: [[0.12, 26, swift], [0.24, -12, quadIn], [0.33, 26, swift], [0.44, -12, quadIn], [0.53, 26, swift], [0.64, -12, quadIn], [0.8, 8], [1.1, 0]], y: [[0.12, 0], [0.24, -9, quadOut], [0.33, 0, quadIn], [0.44, -12, quadOut], [0.53, 0, quadIn], [0.64, -16, quadOut], [0.82, 0, quadIn]], squash: [[0.12, -0.14], [0.24, 0.1], [0.33, -0.12], [0.44, 0.1], [0.53, -0.12], [0.64, 0.12], [0.84, -0.18], [0.98, 0.05], [1.15, 0]] } };
    if (name === "lucky") return { ...hop(44, { open: [[0.12, 16, swift], [0.24, -20, quadIn], [0.36, 18, swift], [0.48, -20, quadIn], [0.6, 14], [0.95, 0]], ...JOY }), cues: [[0.17, "off"], [0.24, "snip"], [0.48, "snip"], [0.67, "land"]] };
    return { ...hop(40, { wing: [[0.1, -10], [0.22, 92], [0.32, -20], [0.43, 92], [0.53, -20], [0.64, 80], [0.8, 0]], open: [[0.2, 0], [0.3, 22], [0.4, 0], [0.5, 22], [0.62, 0]], ...JOY }), cues: [[0.17, "off"], [0.3, "feather"], [0.67, "land"]] };
  },
  nope: (_: MascotName): Clip => ({ time: 0.62, tracks: { face: shake(0.34).map(([at, v]): Key => [at, -Math.abs(v)]), lean: shake(5), lookX: shake(0.9), brow: [[0.1, -0.8], [0.45, -0.8], [0.6, 0]] } }),
  dizzy: (_: MascotName): Clip => ({ time: 1.9, tracks: { dizzy: [[0.01, 1, line], [1.55, 1], [1.56, 0, line]], pray: [[0.01, 0], [1.89, 0]], lidL: [[0.01, 0], [1.89, 0]], lean: [[0.2, 9], [0.55, -9], [0.9, 7], [1.25, -6], [1.55, 3], [1.85, 0]], mouth: [[0.1, 0.55], [1.5, 0.55], [1.7, 0]], armL: [[0.2, 40], [1.4, 40], [1.8, 0]], armR: [[0.2, -40], [1.4, -40], [1.8, 0]] } }),
  nod: (_: MascotName): Clip => ({ time: 0.7, tracks: { squash: [[0.12, -0.12], [0.26, 0.06], [0.42, -0.05], [0.6, 0]], lean: [[0.14, 3], [0.36, -1], [0.6, 0]], brow: [[0.12, 1], [0.6, 0]] } }),
  look: (name: MascotName): Clip => ({ time: 1.7, tracks: { lookX: [[0.16, -1.1 - REST[name].lookX, swift], [0.7, -1.1 - REST[name].lookX], [0.88, 1.1 - REST[name].lookX, swift], [1.4, 1.1 - REST[name].lookX], [1.6, 0]], lookY: [[0.16, 0.9], [1.4, 0.9], [1.6, 0]], lean: [[0.2, -3], [0.7, -3], [0.92, 3], [1.4, 3], [1.65, 0]] } }),
  /** Touching down from a height. */
  thud: (_: MascotName): Clip => ({ time: 0.62, cues: [[0, "land"]], tracks: { squash: [[0.05, -0.36, quadOut], [0.17, 0.13], [0.3, -0.07], [0.44, 0.02], [0.58, 0]], armL: [[0.05, 62, quadOut], [0.4, 0]], armR: [[0.05, -62, quadOut], [0.4, 0]], wing: [[0.05, 46, quadOut], [0.4, 0]], open: [[0.05, 14, quadOut], [0.2, -6], [0.45, 0]] } }),
  oops: (_: MascotName): Clip => ({ time: 1.9, tracks: { brow: [[0.12, -1.4], [1.6, -1.4], [1.85, 0]], mouth: [[0.12, -1], [1.6, -1], [1.85, 0]], lookY: [[0.15, 1.7], [1.5, 1.7], [1.8, 0]], lookX: [[0.15, 0.6], [0.7, -0.6], [1.2, 0.6], [1.7, 0]], squash: [[0.1, 0.1, swift], [0.3, -0.06], [1.6, -0.06], [1.85, 0]] } }),
} satisfies Record<string, (name: MascotName) => Clip>;
export type Move = keyof typeof MOVES;
