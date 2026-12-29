// Custom lettering for the name: solid slabs, opened with thin slits. Drawn
// letter by letter, constant path data only. Ink follows the text color.
interface Word { width: number; body: string }

const n = (value: number) => String(+value.toFixed(2));
const box = (x: number, y: number, w: number, h: number, [a, b, c, d]: [number, number, number, number]) =>
  `M${x + a} ${y}H${x + w - b}a${b} ${b} 0 0 1 ${b} ${b}V${y + h - c}a${c} ${c} 0 0 1 ${-c} ${c}H${x + d}a${d} ${d} 0 0 1 ${-d} ${-d}V${y + a}a${a} ${a} 0 0 1 ${a} ${-a}Z`;

const SLIT = 3.2, CAP = SLIT / 2;
const hole = (x: number, y: number, w: number, h: number) => { const r = Math.min(w, h) / 2; return box(x, y, w, h, [r, r, r, r]); };
const fromRight = (x: number, y: number, w: number) => `M${w} ${y}V${y + SLIT}H${x + CAP}a${CAP} ${CAP} 0 0 1 0 ${-SLIT}Z`;
const fromLeft = (x: number, y: number) => `M0 ${y}V${y + SLIT}H${x - CAP}a${CAP} ${CAP} 0 0 0 0 ${-SLIT}Z`;
const fromTop = (x: number, y: number) => `M${x} 0H${x + SLIT}V${y - CAP}a${CAP} ${CAP} 0 0 1 ${-SLIT} 0Z`;
const fromBottom = (x: number, y: number) => `M${x} 40H${x + SLIT}V${y + CAP}a${CAP} ${CAP} 0 0 0 ${-SLIT} 0Z`;
const LETTERS: Record<string, [width: number, path: string]> = {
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

function write(text: string): Word {
  let x = 0, body = "";
  for (const ch of text) {
    if (ch === " ") { x += 6.8; continue; }
    const [width, path] = LETTERS[ch]!;
    body += `<path transform="translate(${n(x)} 0)" d="${path}"/>`;
    x += width + 2.2;
  }
  return { width: x - 2.2, body };
}
const wrap = (width: number, height: number, body: string) => `<svg viewBox="0 0 ${n(width)} ${n(height)}" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false">${body}</svg>`;
/** One line, for wide spaces. Lowercase letters of the name only. */
export function lineSvg(text = "pleasegodonehit") {
  const { width, body } = write(text);
  return wrap(width, 40, body);
}
/** Two lines, for navigation and compact spaces. */
export function stackSvg() {
  const top = write("please god"), bottom = write("one hit"), scale = top.width / bottom.width, y = 43.4;
  return wrap(top.width, y + 40 * scale, `${top.body}<g transform="translate(0 ${y}) scale(${n(scale)})">${bottom.body}</g>`);
}
