// Custom lettering for the name. Three styles to choose from, each drawn letter
// by letter. Constant path data only.
export const LETTERING = {
  block: { name: "Block", idea: "Solid slabs, opened with thin slits." },
  cut: { name: "Paper cut", idea: "Straight scissor snips, no two alike." },
  prayer: { name: "Lowercase", idea: "The way you type it at 2 a.m." },
} as const;
export type LetteringName = keyof typeof LETTERING;
interface Word { width: number; top: number; height: number; body: string }

const n = (value: number) => String(+value.toFixed(2));
const box = (x: number, y: number, w: number, h: number, [a, b, c, d]: [number, number, number, number]) =>
  `M${x + a} ${y}H${x + w - b}a${b} ${b} 0 0 1 ${b} ${b}V${y + h - c}a${c} ${c} 0 0 1 ${-c} ${c}H${x + d}a${d} ${d} 0 0 1 ${-d} ${-d}V${y + a}a${a} ${a} 0 0 1 ${a} ${-a}Z`;

// ── Block ──────────────────────────────────────────────────────────────────
const SLIT = 3.2, CAP = SLIT / 2;
const hole = (x: number, y: number, w: number, h: number) => { const r = Math.min(w, h) / 2; return box(x, y, w, h, [r, r, r, r]); };
const fromRight = (x: number, y: number, w: number) => `M${w} ${y}V${y + SLIT}H${x + CAP}a${CAP} ${CAP} 0 0 1 0 ${-SLIT}Z`;
const fromLeft = (x: number, y: number) => `M0 ${y}V${y + SLIT}H${x - CAP}a${CAP} ${CAP} 0 0 0 0 ${-SLIT}Z`;
const fromTop = (x: number, y: number) => `M${x} 0H${x + SLIT}V${y - CAP}a${CAP} ${CAP} 0 0 1 ${-SLIT} 0Z`;
const fromBottom = (x: number, y: number) => `M${x} 40H${x + SLIT}V${y + CAP}a${CAP} ${CAP} 0 0 0 ${-SLIT} 0Z`;
const BLOCK: Record<string, [width: number, path: string]> = {
  p: [28, "M4 0H15a13.3 13.3 0 0 1 0 26.6H14.5V36a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4Z" + hole(11.5, 11.6, 7, SLIT)],
  l: [23, "M4 0H10.5a4 4 0 0 1 4 4V27H19a4 4 0 0 1 4 4V36a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4Z"],
  e: [24, box(0, 0, 24, 40, [4, 4, 4, 4]) + fromRight(12, 11.8, 24) + fromRight(12, 25, 24)],
  a: [30, box(0, 0, 30, 40, [14, 14, 4, 4]) + hole(13.4, 11, SLIT, 9) + fromBottom(13.4, 28)],
  s: [26, box(0, 0, 26, 40, [12, 4, 12, 4]) + fromRight(12, 11.8, 26) + fromLeft(14, 25)],
  g: [29, box(0, 0, 29, 40, [14, 4, 4, 14]) + "M29 11.8V15H16.2V25.4a1.6 1.6 0 0 1-3.2 0V13.4a1.6 1.6 0 0 1 1.6-1.6Z"],
  o: [31, box(0, 0, 31, 40, [15, 15, 15, 15]) + hole(13.9, 11.5, SLIT, 17)],
  d: [29, box(0, 0, 29, 40, [4, 14, 14, 4]) + hole(12.9, 11.5, SLIT, 17)],
  n: [29, box(0, 0, 29, 40, [4, 4, 4, 4]) + fromBottom(9.6, 15) + fromTop(16.6, 25)],
  h: [29, box(0, 0, 29, 40, [4, 4, 4, 4]) + fromTop(12.9, 14.5) + fromBottom(12.9, 25.5)],
  i: [15, box(0, 0, 15, 40, [4, 4, 4, 4])],
  t: [26, "M4 0H22a4 4 0 0 1 4 4V10a4 4 0 0 1-4 4H20V36a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V14H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4Z"],
};

// ── Paper cut ──────────────────────────────────────────────────────────────
type Shape = string; // "x y x y ..." corner list
const CUT: Record<string, [width: number, outer: Shape, inner?: Shape]> = {
  p: [29.5, "0 1.2 19.5 0 28.6 6.4 29.4 18.6 22 26.6 13.6 27.2 14.2 40 1.4 39.2", "13 9.2 17.6 8.6 18.2 17 13.4 17.4"],
  l: [24.6, ".4 0 13.2 1.2 13 27.6 23.8 26.4 24.6 39 1.2 40"],
  e: [24.6, "1 .4 24 0 23.4 11.4 13.4 12.2 13.6 15.2 21.8 14.4 21.2 25 13.4 25.2 13.6 28.2 24.6 27.6 24 40 0 39.2"],
  a: [32.6, "9.8 .6 22.2 0 32.6 39.4 19.6 40 18.6 33.4 13.6 33.6 12.6 39.4 0 40", "15.8 12.6 18.2 24.6 13.6 24.8"],
  s: [27, "7.4 0 25.4 1 24.6 12 13.6 11.6 13.8 14.4 20.6 13.8 27 20.4 26.2 34 19.6 40 .8 39 1.6 27.6 13.8 28.4 13.4 25.4 6.2 26 0 19.6 .8 6.4"],
  g: [29.4, "8.4 .6 27.6 0 26.8 12.2 13.8 11.8 13.2 28 17.8 28.4 17.6 25.6 14.8 25.4 15.4 17.4 29.4 17 28.6 39 8 40 .6 32 0 8.4"],
  o: [31, "9.4 0 22.4 .8 31 9.4 30.2 31.4 21.4 40 8.4 39.2 0 30.2 .8 8.4", "13.6 11.6 17.8 12.2 17.2 28.6 13 28"],
  d: [29.2, "0 0 18.2 .8 29.2 10.4 28.4 30.2 17.6 40 1.2 39.2", "13.2 11.8 16.8 12.4 16.4 27.8 13.6 28.2"],
  n: [31.4, "0 .8 12.6 0 19.4 18 18.6 .8 31.4 0 30.6 39.4 19.2 40 12.4 22.6 13.2 39.2 .8 40"],
  h: [31, "0 0 13 .8 12.8 14 18.2 13.4 17.8 0 30.4 .8 31 39.2 18.2 40 18.4 26 13 26.6 13.4 40 .8 39.2"],
  i: [14, ".6 .6 14 0 13.2 40 0 39.2"],
  t: [28.4, "0 1 28.4 0 27.8 12.6 20.6 12 20.2 39.2 7.2 40 7.8 12.4 .6 13.2"],
};
const CUT_KERN: Record<string, number> = { le: -1, ea: -2.5, as: -2.5 };

// ── Lowercase ──────────────────────────────────────────────────────────────
const WEIGHT = 8.6, HALF = WEIGHT / 2, D = 23.2;
const BOWL = `M0 13A11.6 13 0 1 0 ${D} 13A11.6 13 0 1 0 0 13Z`;
const ARCH = "M0 11.6C0 4.2 4.6 0 10.8 0S21.6 4.2 21.6 11.6V26";
const ROUND: Record<string, [width: number, path: string]> = {
  p: [D, "M0 0V37.5" + BOWL], l: [0, "M0 -13.5V26"], e: [D, `M.5 14.2H${D}A11.6 13 0 1 0 19.6 22.2`], a: [D, `${BOWL}M${D} 0V26`],
  s: [17.2, "M16.4 3.5C14.3 1.1 11.7 0 8.7 0C4.2 0 1 2.4 1 6.3C1 14.7 16.8 10.7 16.8 19.2C16.8 23.5 13.4 26 8.7 26C5.2 26 2.2 24.7 .2 22"],
  g: [D, `${BOWL}M${D} 0V26.5C${D} 34 18 37.5 11.5 37.5C8 37.5 4.8 36.6 2.2 34.7`], o: [D, BOWL], d: [D, `${BOWL}M${D} -13.5V26`],
  n: [21.6, "M0 0V26" + ARCH], h: [21.6, "M0 -13.5V26" + ARCH], i: [0, "M0 0V26"], t: [11.5, "M4.5 -9V18C4.5 23.6 7 26 11.5 26M-1.8 0H11.5"],
};

// Ink follows the text color. The dot on the lowercase i takes the brand yellow.
const HOT = "var(--logo-hot, #ffd93b)";
const WORDS: Record<LetteringName, (text: string) => Word> = {
  block(text) {
    let x = 0, body = "";
    for (const ch of text) {
      if (ch === " ") { x += 6.8; continue; }
      const [width, path] = BLOCK[ch]!;
      body += `<path transform="translate(${n(x)} 0)" d="${path}"/>`;
      x += width + 2.2;
    }
    return { width: x - 2.2, top: 0, height: 40, body: `<g fill="currentColor" fill-rule="evenodd">${body}</g>` };
  },
  cut(text) {
    let x = 0, body = "", previous = "";
    for (const ch of text) {
      if (ch === " ") { x += 7.4; previous = ""; continue; }
      const [width, outer, inner] = CUT[ch]!;
      x += CUT_KERN[previous + ch] ?? 0;
      body += `<path transform="translate(${n(x)} 0)" d="M${outer}Z${inner ? `M${inner}Z` : ""}"/>`;
      x += width + 2.6;
      previous = ch;
    }
    return { width: x - 2.6, top: 0, height: 40, body: `<g fill="currentColor" fill-rule="evenodd">${body}</g>` };
  },
  prayer(text) {
    let x = HALF, body = "", dot = "";
    for (const ch of text) {
      if (ch === " ") { x += 8.5; continue; }
      const [width, path] = ROUND[ch]!, nudge = ch === "t" ? 1.5 : 0;
      body += `<path transform="translate(${n(x + nudge)} 0)" d="${path}"/>`;
      if (ch === "i") dot = `<circle cx="${n(x)}" cy="-11.8" r="5.7" fill="${HOT}"/>`;
      x += width + WEIGHT + 2.2;
    }
    return { width: x - WEIGHT - 2.2 + HALF, top: -13.5 - HALF, height: 51 + WEIGHT, body: `<g fill="none" stroke="currentColor" stroke-width="${WEIGHT}" stroke-linecap="round" stroke-linejoin="round">${body}</g>${dot}` };
  },
};

const wrap = (word: Word) => `<svg viewBox="0 ${n(word.top)} ${n(word.width)} ${n(word.height)}" aria-hidden="true" focusable="false">${word.body}</svg>`;
/** One line, for wide spaces. */
export const lineSvg = (style: LetteringName) => wrap(WORDS[style]("pleasegodonehit"));
/** Two lines, for navigation and compact spaces. */
export function stackSvg(style: LetteringName) {
  const top = WORDS[style]("please god"), bottom = WORDS[style]("one hit"), low = style === "prayer";
  const scale = low ? 1.08 : top.width / bottom.width, y = low ? 51.5 : 43.4;
  return wrap({ width: top.width, top: top.top, height: y + (low ? 26 + HALF : 40) * scale - top.top, body: `${top.body}<g transform="translate(0 ${y}) scale(${n(scale)})">${bottom.body}</g>` });
}
