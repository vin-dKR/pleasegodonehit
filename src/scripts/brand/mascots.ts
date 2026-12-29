// The PleaseGodOneHit mascots, drawn on a 100 x 100 stage.
//
// All output is constant path data, so it is safe to inject as markup on the
// server and in the browser. Every drawing uses the same part names, which lets
// one stylesheet animate all of them:
//   .m-eye blinks, .m-look follows a target, .m-a and .m-b open and close,
//   .m-hands prays a little harder.
export const MASCOTS = {
  hope: { name: "Hope", idea: "A 1, praying, with one eye open to check the views." },
  one: { name: "One", idea: "The one hit itself, looking up." },
  snip: { name: "Snip", idea: "Living scissors. The finger loops are its eyes." },
  lucky: { name: "Lucky", idea: "A lucky rabbit with scissor blades for ears." },
  dove: { name: "Dove", idea: "A carrier dove whose beak makes the cut." },
} as const;
export type MascotName = keyof typeof MASCOTS;
export type Mood = "hope" | "wow" | "sleep" | "oops";
export interface MascotOptions {
  mood?: Mood;
  tile?: boolean;
  /** Drop fine lines that turn to noise below about 40px. */
  simple?: boolean;
}

interface Art { defs: string; outline: string; back: string; body: string; face: string }
type Stops = [offset: number, color: string, opacity?: number][];
const INK = "#10163a";
const LINE = "#dd9206";

let count = 0;
const uid = () => "pg" + (typeof window === "undefined" ? "s" : "c") + (++count).toString(36);
const n = (value: number) => String(+value.toFixed(2));
const circle = (x: number, y: number, r: number) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
const sparkle = (x: number, y: number, s: number) => {
  const k = s * 0.14;
  return `M${n(x)} ${n(y - s)}Q${n(x + k)} ${n(y - k)} ${n(x + s)} ${n(y)}Q${n(x + k)} ${n(y + k)} ${n(x)} ${n(y + s)}Q${n(x - k)} ${n(y + k)} ${n(x - s)} ${n(y)}Q${n(x - k)} ${n(y - k)} ${n(x)} ${n(y - s)}Z`;
};
const fade = (id: string, stops: Stops) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([at, color, opacity]) => `<stop offset="${at}" style="stop-color:${color}${opacity === undefined ? "" : ";stop-opacity:" + opacity}"/>`).join("")}</linearGradient>`;
const stroke = (d: string, width: number, color = INK) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const blush = (x: number, y: number, color: string) => `<ellipse cx="${x}" cy="${y}" rx="5.2" ry="3.1" fill="${color}" opacity=".6"/>`;

const GOLD: Stops = [[0, "#ffec86"], [0.45, "#ffd62e"], [1, "#ffb515"]];
const AMBER: Stops = [[0, "#fbc833"], [1, "#e89300"]];
const SHINE: Stops = [[0, "#fffbe0"], [1, "#ffe88a"]];
const IRIS: Stops = [[0, "#0b1030"], [0.5, "#14225f"], [1, "#2f55e0"]];
// White bodies take a cooler tint on pale surfaces so they never disappear.
const CLOUD: Stops = [[0, "var(--m-white-top, #fff)"], [0.55, "var(--m-white-mid, #eef3ff)"], [1, "var(--m-white-low, #c9d8ff)"]];

interface EyeOptions { mood: Mood; iris: string; simple: boolean; lx?: number; ly?: number; lid?: string }
function eye(x: number, y: number, R: number, { mood, iris, simple, lx = 0, ly = -R * 0.23, lid }: EyeOptions) {
  if (mood === "sleep") {
    return `<g class="m-eye">${lid ? `<path d="${circle(x, y, R)}" fill="${lid}"/>` : ""}${stroke(`M${n(x - R * 0.72)} ${n(y + 1)}q${n(R * 0.72)} ${n(R * 0.58)} ${n(R * 1.44)} 0`, 3.9)}</g>`;
  }
  const oops = mood === "oops", wow = mood === "wow";
  const r = R * (oops ? 0.5 : wow ? 0.82 : 0.71);
  const ix = x + (oops ? -R * 0.28 : wow ? 0 : lx), iy = y + (oops ? R * 0.3 : wow ? 0 : ly);
  const light = wow ? `<path d="${sparkle(ix, iy, r * 0.9)}" fill="#ffe25c"/>`
    : simple || oops ? `<path d="${circle(ix + r * 0.3, iy - r * 0.32, r * 0.27)}" fill="#fff"/>`
    : `<path d="${sparkle(ix + r * 0.3, iy - r * 0.34, r * 0.46)}" fill="#fff"/><path d="${circle(ix - r * 0.3, iy + r * 0.34, r * 0.13)}" fill="#fff" opacity=".85"/>`;
  return `<g class="m-eye"><path d="${circle(x, y, R)}" fill="#fff"/><g class="m-look"><path d="${circle(ix, iy, r)}" fill="url(#${iris})"/>${light}</g></g>`;
}

// Hands pressed together, white cuffs, drawn around x = 50.
function prayer(fill: string, simple: boolean, cx: number, dy: number) {
  const side = (k: number) => {
    const X = (v: number) => n(50 + k * v);
    const line = (d: string, color: string, width = 1.7) => `<path d="${d}" fill="${color}" stroke="${LINE}" stroke-width="${width}" stroke-linejoin="round"/>`;
    return {
      arm: line(`M${X(18.5)} 88.5L${X(9)} 98.5L${X(26)} 121L${X(46)} 112Z`, "#ffcb2a") + line(`M${X(15.8)} 83.2L${X(5.6)} 94.2L${X(10.6)} 98.8L${X(20.8)} 87.8Z`, "#fff"),
      palm: line(`M50 56C${X(3.6)} 56 ${X(6)} 58.4 ${X(6.9)} 62L${X(10)} 75.5C${X(10.8)} 79 ${X(12.6)} 82 ${X(14.8)} 84.3L${X(6.5)} 93.2C${X(4)} 91.5 ${X(2)} 90.8 50 90.8Z`, `url(#${fill})`)
        + (simple ? "" : stroke(`M${X(3.7)} 63.5L${X(5.6)} 73.5`, 1.3, LINE)),
    };
  };
  const left = side(-1), right = side(1);
  const thumbs = simple ? "" : `<path d="M46.2 88.5C45.3 83.5 46 78.5 50 78.5S54.7 83.5 53.8 88.5" fill="#fff2ab" stroke="${LINE}" stroke-width="1.5" stroke-linecap="round"/>${stroke("M50 78.5V90.5", 1.5, LINE)}`;
  return `<g transform="translate(${cx - 50} ${dy})"><g class="m-hands">${left.arm}${right.arm}${right.palm}${left.palm}${thumbs}</g></g>`;
}
const screw = (x: number, y: number, simple: boolean) => `<path d="${circle(x, y, 4.3)}" fill="${INK}"/>${simple ? "" : stroke(`M${x - 2.2} ${y}h4.4`, 1.3, "#8fa4ea")}`;

type Draw = (mood: Mood, simple: boolean) => Art;
const DRAW: Record<MascotName, Draw> = {
  hope(mood, simple) {
    const gold = uid(), iris = uid(), hand = uid(), clip = uid();
    const outline = "M27.5 122V59H19.5C12.5 59 8.5 55 8.5 48.5V42.5C8.5 37.5 10.5 34 14.5 31L37.5 13.5C42.5 9.8 47.5 8 54 8H68C81.5 8 91.5 18 91.5 31.5V122Z";
    const both = mood === "wow" || mood === "oops";
    const left = both ? eye(46, 38, 11.8, { mood, iris, simple }) : stroke("M33.5 41q8.5 6.8 17 0", 4);
    const brow = simple ? "" : mood === "oops" ? stroke("M37 23.5q6 -4.5 13 -4.5M67 19q7 0 13 4.5", 2.9) : mood === "sleep" ? "" : stroke("M65.5 21.5q7.5 -5 15 -1", 2.9);
    return {
      outline, back: "",
      defs: fade(gold, GOLD) + fade(iris, IRIS) + fade(hand, [[0, "#fff3b0"], [1, "#ffdb4d"]]) + `<clipPath id="${clip}"><path d="${outline}"/></clipPath>`,
      body: `<path d="${outline}" fill="url(#${gold})"/>`,
      face: left + eye(73.5, 38, 11.8, { mood, iris, simple, lx: 0.8, ly: -2.8 }) + brow
        + (simple ? "" : blush(35.5, 52.5, "#ff9a3d") + blush(83.5, 54, "#ff9a3d"))
        + `<g clip-path="url(#${clip})">${prayer(hand, simple, 59.5, -3)}</g>`,
    };
  },
  one(mood, simple) {
    const gold = uid(), iris = uid();
    const outline = "M34 122V60.5H23.5C16.5 60.5 12.5 56.5 12.5 50V44C12.5 39 14.5 35.5 18.5 32.5L41 16.5C46 13 51 11.5 57 11.5H67C78 11.5 85.5 19 85.5 30V122Z";
    const mouth = mood === "wow" ? `<path d="M53 62.5q6 9 12 0Z" fill="${INK}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>` : mood === "oops" ? stroke("M54.5 66.5q4.5 -4 9 0", 2.6) : stroke("M54.5 63.5q4.5 4.2 9 0", 2.6);
    return {
      outline, back: "", defs: fade(gold, GOLD) + fade(iris, IRIS), body: `<path d="${outline}" fill="url(#${gold})"/>`,
      face: eye(46.5, 44, 11.8, { mood, iris, simple }) + eye(71.5, 44, 11.8, { mood, iris, simple }) + (simple ? "" : mouth + blush(42, 62, "#ff9a3d") + blush(77, 62, "#ff9a3d")),
    };
  },
  snip(mood, simple) {
    const front = uid(), back = uid(), iris = uid();
    const cx = -20.5, cy = -30, R = 20.5;
    const limb = `M${n(cx + R * 0.98)} ${n(cy + R * 0.1)}C${n(cx + R)} ${n(cy + R * 0.85)} 6.5 -13 8.8 -4C11.2 6 11 24 5.8 43L3 53.5C2.3 56 -1.4 56 -2 53.4L-8.4 9C-9.4 1 -12.5 -7.5 ${n(cx + 1)} ${n(cy + R - 0.2)}L${cx} ${cy}Z`;
    const edge = "M-8.2 6L-2 53.4C-1.7 54.8 -.6 55.5 .6 55.4Z";
    const half = (fill: string, shine: string) => `<path d="${limb}" fill="url(#${fill})"/>${simple ? "" : `<path d="${edge}" fill="${shine}" opacity=".85"/>`}<path d="${circle(cx, cy, R)}" fill="url(#${fill})"/>`;
    const t = 13 * Math.PI / 180, ex = cx * Math.cos(t) + cy * Math.sin(t), ey = -cx * Math.sin(t) + cy * Math.cos(t);
    return {
      outline: `${circle(29, 39, 21)}${circle(71, 39, 21)}`,
      defs: fade(front, GOLD) + fade(back, AMBER) + fade(iris, IRIS),
      back: `<g class="m-b" style="transform-origin:50px 64px"><g transform="translate(50 64) scale(-1 1) rotate(-13)">${half(back, "#ffd968")}</g>${eye(50 - ex, 64 + ey, 15, { mood, iris, simple, lid: "#ffd968" })}</g>`,
      body: `<g class="m-a" style="transform-origin:50px 64px"><g transform="translate(50 64) rotate(-13)">${half(front, "#fff3b0")}</g>${eye(50 + ex, 64 + ey, 15, { mood, iris, simple, lid: "#fff0a0" })}</g>`,
      face: screw(50, 64.5, simple),
    };
  },
  lucky(mood, simple) {
    const cloud = uid(), front = uid(), back = uid(), iris = uid(), shine = uid();
    const ear = "M-8.5 10C-13.5 -8 -12.5 -30 -1.5 -48.5C-.6 -50 1.6 -49.6 1.9 -47.9C4.2 -33 6.6 -12 7 10Z";
    const edge = "M1.9 -47.9C4.2 -33 6.6 -12 7 10H2.2C2.4 -12 1.6 -32 .2 -48.8C1 -49.3 1.7 -48.9 1.9 -47.9Z";
    const outline = "M9 122C3 84 16 53.5 50 53.5S97 84 91 122Z";
    const mouth = mood === "wow" ? `<path d="M46 90q4 7 8 0Z" fill="${INK}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>` : mood === "oops" ? stroke("M46 93q4 -3 8 0", 1.8) : stroke("M45.2 91.5q2.5 2.6 4.8 0q2.3 2.6 4.8 0", 1.7);
    return {
      outline, defs: fade(cloud, CLOUD) + fade(front, GOLD) + fade(back, AMBER) + fade(iris, IRIS) + fade(shine, SHINE),
      back: `<g class="m-b" style="transform-origin:50px 50px"><g transform="translate(50 50) rotate(25) scale(-1 1)"><path d="${ear}" fill="url(#${back})"/>${simple ? "" : `<path d="${edge}" fill="#ffd968" opacity=".75"/>`}</g></g><g class="m-a" style="transform-origin:50px 50px"><g transform="translate(50 50) rotate(-25)"><path d="${ear}" fill="url(#${front})"/>${simple ? "" : `<path d="${edge}" fill="url(#${shine})"/>`}</g></g>`,
      body: `<path d="${outline}" fill="url(#${cloud})"/>${screw(50, 51.5, simple)}`,
      face: eye(33.5, 75, 12, { mood, iris, simple }) + eye(66.5, 75, 12, { mood, iris, simple })
        + (simple ? "" : `<path d="M46.9 85.2q3.1 -1.7 6.2 0q.6 .6 0 1.3l-2.2 2q-.9 .7 -1.8 0l-2.2 -2q-.6 -.7 0 -1.3Z" fill="#ff8f7a"/>${mouth}${blush(17.5, 88, "#ffb3c4")}${blush(82.5, 88, "#ffb3c4")}`),
    };
  },
  dove(mood, simple) {
    const cloud = uid(), front = uid(), back = uid(), iris = uid(), shine = uid();
    const outline = "M35 122C37 104 35 92 34.5 79C33.5 49 48 29 70 28.5C74.5 20.5 81.5 16.5 90 17C86.5 21 85 25 84.5 30.5C99 37 108 53 108 72V122Z";
    const blade = "M4 -8C-8 -11.2 -25 -9 -38.5 -1.7C-40.4 -.6 -40.2 1.3 -38.2 1.8C-26 4.5 -10 5.4 4 4.7Z", edge = "M-38.2 1.8C-26 4.5 -10 5.4 4 4.7Z";
    return {
      outline, defs: fade(cloud, CLOUD) + fade(front, GOLD) + fade(back, AMBER) + fade(iris, IRIS) + fade(shine, SHINE),
      back: `<g class="m-b" style="transform-origin:42px 66px"><g transform="translate(42 66) scale(1 -1) rotate(-4)"><path d="${blade}" fill="url(#${back})"/>${simple ? "" : `<path d="${edge}" fill="#ffd968" opacity=".8"/>`}</g></g><g class="m-a" style="transform-origin:42px 66px"><g transform="translate(42 66) rotate(31)"><path d="${blade}" fill="url(#${front})"/>${simple ? "" : `<path d="${edge}" fill="url(#${shine})"/>`}</g></g>`,
      body: `<path d="${outline}" fill="url(#${cloud})"/>`,
      face: screw(41.5, 66.5, simple) + eye(67, 57.5, 13.5, { mood, iris, simple, lx: -2, ly: -3 }) + (simple ? "" : blush(59.5, 80, "#ffb3c4") + (mood === "sleep" ? "" : stroke(mood === "oops" ? "M58 40q6 -4 13 -4" : "M74.5 37q7 -1 11 4", 2.8))),
    };
  },
};

// A continuous-corner square (superellipse), softer than a rounded rectangle.
const TILE = (() => {
  const points: string[] = [], e = 2 / 6.2;
  for (let k = 0; k < 72; k++) {
    const t = (k / 72) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t);
    points.push(`${n(50 + 50 * Math.sign(c) * Math.abs(c) ** e)} ${n(50 + 50 * Math.sign(s) * Math.abs(s) ** e)}`);
  }
  return "M" + points.join("L") + "Z";
})();

export function mascotSvg(name: MascotName, { mood = "hope", tile = false, simple = false }: MascotOptions = {}) {
  const art = DRAW[name](mood, simple), clip = uid();
  if (!tile) return `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><defs>${art.defs}<clipPath id="${clip}"><path d="M-30 -30H130V100H-30Z"/></clipPath></defs><g clip-path="url(#${clip})"><g class="m-all">${art.back}${art.body}${art.face}</g></g></svg>`;
  const field = uid(), rim = uid();
  // Rings echo outward from the character: one clip, many feeds.
  const rings = simple ? "" : `<g fill="none" stroke="#fff" stroke-linejoin="round"><path d="${art.outline}" stroke-width="38" stroke-opacity=".05"/><path d="${art.outline}" stroke-width="20" stroke-opacity=".07"/></g>`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><defs>${art.defs}${fade(field, [[0, "#4a7dff"], [0.5, "#1f56e4"], [1, "#0f37ae"]])}${fade(rim, [[0, "#fff", 0.6], [0.35, "#fff", 0.08], [1, "#fff", 0.2]])}<clipPath id="${clip}"><path d="${TILE}"/></clipPath></defs><g clip-path="url(#${clip})"><path d="${TILE}" fill="url(#${field})"/>${rings}<g class="m-all">${art.back}${art.body}${art.face}</g></g>${simple ? "" : `<path d="${TILE}" fill="none" stroke="url(#${rim})" transform="translate(.5 .5) scale(.99)"/>`}</svg>`;
}
