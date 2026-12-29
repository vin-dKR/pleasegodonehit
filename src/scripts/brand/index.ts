// The live brand choice. Change the defaults here once a direction is picked,
// then delete the unused drawings and the lab (components/BrandLab.astro).
import { MASCOTS, mascotSvg, type MascotName, type MascotOptions, type Mood } from "./mascots";
import { LETTERING, lineSvg, stackSvg, type LetteringName } from "./letters";
export { MASCOTS, LETTERING, mascotSvg, lineSvg, stackSvg };
export type { LetteringName, MascotName, MascotOptions, Mood };

export const BRAND: { mascot: MascotName; lettering: LetteringName; tile: boolean } = { mascot: "hope", lettering: "block", tile: true };

// In the browser the lab may have switched the mascot for this preview.
export function currentMascot(): MascotName {
  const name = typeof document === "undefined" ? undefined : document.documentElement.dataset.mascot;
  return name && name in MASCOTS ? name as MascotName : BRAND.mascot;
}
export function mascotNode(options: MascotOptions = {}, css = "") {
  const node = document.createElement("span");
  node.className = "masc " + css;
  node.setAttribute("aria-hidden", "true");
  node.dataset.masc = options.tile ? "tile" : "free";
  node.dataset.mood = options.mood ?? "hope";
  if (options.simple) node.dataset.simple = "";
  node.innerHTML = mascotSvg(currentMascot(), options);
  return node;
}
