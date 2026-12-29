// One drawing interface, two outputs. The same character code renders to an SVG
// string on the server (and for anyone who prefers no motion) and to a canvas in
// the browser, where poses change every frame.
// A stop may name a CSS variable. White bodies use that to cool down on pale
// surfaces, where pure white would disappear.
export interface Fade { y0: number; y1: number; stops: readonly (readonly [at: number, color: string, variable?: string])[] }
export type Paint = string | Fade;

export interface Pen {
  save(): void;
  restore(): void;
  move(x: number, y: number): void;
  turn(degrees: number): void;
  scale(x: number, y: number): void;
  /** Fixed shapes. The string is a cache key, so never build it per frame. */
  fill(path: string, paint: Paint, alpha?: number): void;
  line(path: string, paint: Paint, width: number, alpha?: number): void;
  /** Moving shapes, given as numbers. */
  oval(x: number, y: number, rx: number, ry: number, paint: Paint, alpha?: number): void;
  limb(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, width: number, paint: Paint): void;
}

const n = (value: number) => String(+value.toFixed(2));

export class SvgPen implements Pen {
  private body = "";
  private defs = "";
  private depth: number[] = [0];
  private fades = new Map<Fade, string>();
  constructor(private readonly prefix: string) {}

  private paint(paint: Paint) {
    if (typeof paint === "string") return paint;
    let id = this.fades.get(paint);
    if (!id) {
      id = this.prefix + this.fades.size;
      this.fades.set(paint, id);
      this.defs += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${n(paint.y0)}" x2="0" y2="${n(paint.y1)}">${paint.stops.map(([at, color, name]) => `<stop offset="${at}" ${name ? `style="stop-color:var(${name},${color})"` : `stop-color="${color}"`}/>`).join("")}</linearGradient>`;
    }
    return `url(#${id})`;
  }
  private open(transform: string) { this.body += `<g transform="${transform}">`; this.depth[this.depth.length - 1]!++; }
  save() { this.depth.push(0); }
  restore() { this.body += "</g>".repeat(this.depth.pop() ?? 0); }
  move(x: number, y: number) { if (x || y) this.open(`translate(${n(x)} ${n(y)})`); }
  turn(degrees: number) { if (degrees) this.open(`rotate(${n(degrees)})`); }
  scale(x: number, y: number) { if (x !== 1 || y !== 1) this.open(`scale(${+x.toFixed(4)} ${+y.toFixed(4)})`); }
  fill(path: string, paint: Paint, alpha = 1) { this.body += `<path d="${path}" fill="${this.paint(paint)}"${alpha < 1 ? ` opacity="${n(alpha)}"` : ""}/>`; }
  line(path: string, paint: Paint, width: number, alpha = 1) { this.body += `<path d="${path}" fill="none" stroke="${this.paint(paint)}" stroke-width="${n(width)}" stroke-linecap="round" stroke-linejoin="round"${alpha < 1 ? ` opacity="${n(alpha)}"` : ""}/>`; }
  oval(x: number, y: number, rx: number, ry: number, paint: Paint, alpha = 1) { this.body += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(Math.abs(rx))}" ry="${n(Math.abs(ry))}" fill="${this.paint(paint)}"${alpha < 1 ? ` opacity="${n(alpha)}"` : ""}/>`; }
  limb(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, width: number, paint: Paint) { this.line(`M${n(x0)} ${n(y0)}Q${n(cx)} ${n(cy)} ${n(x1)} ${n(y1)}`, paint, width); }
  toString() { return `<defs>${this.defs}</defs>${this.body}`; }
}

export class CanvasPen implements Pen {
  private static paths = new Map<string, Path2D>();
  private fades = new Map<Fade, CanvasGradient>();
  private styles?: CSSStyleDeclaration;
  constructor(readonly ctx: CanvasRenderingContext2D) { ctx.lineCap = ctx.lineJoin = "round"; }

  /** Re-reads named colors, after a theme change or for another element. */
  recolor(styles: CSSStyleDeclaration) { this.styles = styles; this.fades.clear(); }
  private path(d: string) {
    let path = CanvasPen.paths.get(d);
    if (!path) CanvasPen.paths.set(d, path = new Path2D(d));
    return path;
  }
  private paint(paint: Paint) {
    if (typeof paint === "string") return paint;
    let fade = this.fades.get(paint);
    if (!fade) {
      fade = this.ctx.createLinearGradient(0, paint.y0, 0, paint.y1);
      for (const [at, color, name] of paint.stops) fade.addColorStop(at, (name && this.styles?.getPropertyValue(name).trim()) || color);
      this.fades.set(paint, fade);
    }
    return fade;
  }
  private with(alpha: number, draw: () => void) {
    if (alpha >= 1) return draw();
    const before = this.ctx.globalAlpha;
    this.ctx.globalAlpha = before * Math.max(0, alpha);
    draw();
    this.ctx.globalAlpha = before;
  }
  save() { this.ctx.save(); }
  restore() { this.ctx.restore(); }
  move(x: number, y: number) { this.ctx.translate(x, y); }
  turn(degrees: number) { this.ctx.rotate(degrees * Math.PI / 180); }
  scale(x: number, y: number) { this.ctx.scale(x, y); }
  fill(path: string, paint: Paint, alpha = 1) { this.with(alpha, () => { this.ctx.fillStyle = this.paint(paint); this.ctx.fill(this.path(path)); }); }
  line(path: string, paint: Paint, width: number, alpha = 1) { this.with(alpha, () => { this.ctx.strokeStyle = this.paint(paint); this.ctx.lineWidth = width; this.ctx.stroke(this.path(path)); }); }
  oval(x: number, y: number, rx: number, ry: number, paint: Paint, alpha = 1) {
    this.with(alpha, () => { this.ctx.fillStyle = this.paint(paint); this.ctx.beginPath(); this.ctx.ellipse(x, y, Math.abs(rx), Math.abs(ry), 0, 0, 2 * Math.PI); this.ctx.fill(); });
  }
  limb(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, width: number, paint: Paint) {
    const { ctx } = this;
    ctx.strokeStyle = this.paint(paint);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }
}
