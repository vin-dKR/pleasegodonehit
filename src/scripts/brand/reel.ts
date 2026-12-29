// The menu logo is a one-window slot machine. It rolls through the crew with
// real motion blur and always lands on the same face. Hovering spins it again.
import { CAST } from ".";
import { line, quadIn, quadOut, sample, swift, type Clip } from "./clips";
import { FIELD, MASCOTS, mascotSvg, TILE, type MascotName } from "./mascots";
import { isNapping } from "./motion";

const strip = [CAST.logo, ...(Object.keys(MASCOTS) as MascotName[]).filter(name => name !== CAST.logo)];
const COUNT = strip.length, SAMPLES = 14;
const roll = (turns: number): Clip["tracks"]["y"] => {
  const end = turns * COUNT;
  return [[0.13, -0.16, quadOut], [0.29, 1.1, quadIn], [0.29 + turns * 0.3, end - 1.5, line], [0.6 + turns * 0.3, end + 0.12, swift], [0.76 + turns * 0.3, end]];
};

let faces: Promise<HTMLImageElement[]> | undefined;
const picture = (svg: string) => new Promise<HTMLImageElement>((done, fail) => {
  const image = new Image();
  image.onload = () => done(image);
  image.onerror = fail;
  image.src = "data:image/svg+xml," + encodeURIComponent(svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"'));
});
const spinning = new WeakSet<Element>();

/** Hops letters one after another, starting nearest to a point (0 to 1 across). */
export function ripple(letters: Element | null, from = 0, height = 7) {
  if (!letters || isNapping()) return;
  const all = Array.from(letters.querySelectorAll("path")), box = letters.getBoundingClientRect();
  for (const letter of all) {
    const at = letter.getBoundingClientRect(), far = Math.abs((at.left + at.width / 2 - box.left) / box.width - from);
    letter.animate([{ translate: "0 0" }, { translate: `0 ${-height * Math.max(0.25, 1 - far)}px`, offset: 0.35, easing: "cubic-bezier(.4,0,.6,1)" }, { translate: `0 ${height * 0.18}px`, offset: 0.7 }, { translate: "0 0" }], { duration: 460, delay: far * 420, easing: "cubic-bezier(.2,.8,.3,1)" });
  }
}

async function spin(logo: HTMLElement, turns: number) {
  const tile = logo.querySelector<HTMLElement>("[data-reel]")!;
  if (spinning.has(tile) || isNapping() || !tile.clientWidth) return;
  spinning.add(tile);
  try {
    const images = await (faces ??= Promise.all(strip.map(name => picture(mascotSvg(name)))));
    const S = Math.round(tile.clientWidth * Math.min(3, devicePixelRatio || 1)), canvas = document.createElement("canvas");
    const film = document.createElement("canvas"), mix = document.createElement("canvas");
    canvas.width = canvas.height = film.width = mix.width = mix.height = S;
    film.height = S * (COUNT + 1);
    const reel = film.getContext("2d")!, sum = mix.getContext("2d")!, ctx = canvas.getContext("2d")!;
    for (let i = 0; i <= COUNT; i++) reel.drawImage(images[i % COUNT]!, 0, i * S, S, S);
    const shape = new Path2D(TILE), field = ctx.createLinearGradient(0, 0, 0, 100);
    for (const [at, color] of FIELD) field.addColorStop(at, color);
    const keys = roll(turns)!, end = keys[keys.length - 1]![0], landing = keys[keys.length - 2]![0];
    const start = performance.now();
    let before = 0, landed = false;
    await new Promise<void>(done => {
      const frame = () => {
        const t = (performance.now() - start) / 1000, at = sample(keys, Math.min(t, end));
        const samples = Math.max(1, Math.min(SAMPLES, Math.ceil(Math.abs(at - before) * tile.clientWidth / 1.6)));
        sum.globalCompositeOperation = "source-over";
        sum.clearRect(0, 0, S, S);
        sum.globalCompositeOperation = "lighter";
        sum.globalAlpha = 1 / samples;
        for (let i = 0; i < samples; i++) {
          const p = at + (before - at) * (samples > 1 ? i / (samples - 1) : 0);
          sum.drawImage(film, 0, (COUNT - ((p % COUNT) + COUNT) % COUNT) * S, S, S, 0, 0, S, S);
        }
        before = at;
        ctx.setTransform(S / 100, 0, 0, S / 100, 0, 0);
        ctx.clearRect(0, 0, 100, 100);
        ctx.save();
        ctx.clip(shape);
        ctx.fillStyle = field;
        ctx.fillRect(0, 0, 100, 100);
        ctx.drawImage(mix, 0, 0, 100, 100);
        ctx.restore();
        if (!canvas.parentNode) tile.appendChild(canvas);
        if (!landed && t >= landing) {
          landed = true;
          tile.animate([{ transform: "none" }, { transform: "translateY(7%) scale(1.06, .9)", offset: 0.25 }, { transform: "translateY(-3%) scale(.98, 1.04)", offset: 0.6 }, { transform: "none" }], { duration: 380, easing: "ease-out" });
          ripple(logo.querySelector(".letters"));
        }
        if (t < end) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });
    // Jackpot: both eyes open for a moment, then back to praying.
    const calm = tile.querySelector("svg")!, simple = "simple" in tile.dataset;
    const holder = document.createElement("template");
    holder.innerHTML = mascotSvg(CAST.logo, { tile: true, mood: "wow", simple });
    const wow = holder.content.firstElementChild!;
    calm.replaceWith(wow);
    canvas.remove();
    window.setTimeout(() => {
      wow.replaceWith(calm);
      tile.classList.add("act");
      window.setTimeout(() => tile.classList.remove("act"), 700);
    }, 850);
  } catch { /* The still logo is already there. */ } finally {
    window.setTimeout(() => spinning.delete(tile), 1600);
  }
}

const logos = Array.from(document.querySelectorAll<HTMLElement>(".logo:has([data-reel])"));
/** Spins every visible logo once. */
export const spinLogo = (turns = 1) => { for (const logo of logos) void spin(logo, turns); };
for (const logo of logos) {
  const link = logo.closest("a, button") ?? logo;
  link.addEventListener("pointerenter", e => { if ((e as PointerEvent).pointerType === "mouse") void spin(logo, 1); });
  link.addEventListener("focus", () => { if (link.matches(":focus-visible")) void spin(logo, 1); });
}
window.setTimeout(() => spinLogo(2), 350);
document.addEventListener("crew-nap", () => spinLogo(2)); // Does nothing while asleep.
