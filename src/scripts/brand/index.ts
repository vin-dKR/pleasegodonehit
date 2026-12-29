// Who works where. Every place on the site gets the character that fits it.
// Swap a name here and the drawing follows; the entrances live in the scripts
// that own each page.
import type { MascotName } from "./mascots";
export { MASCOTS, mascotSvg } from "./mascots";
export { lineSvg, stackSvg } from "./letters";
export type { MascotName } from "./mascots";

export const CAST = {
  logo: "hope", // the face the menu reel always lands on
  icon: "dove", // browser tab and home screen
  hero: "one",
  pricing: "lucky",
  close: "lucky",
  footer: "dove",
  upload: "snip",
  delivery: "dove", // carries a drop away once the server accepts it
  accounts: "dove",
  library: "hope",
  calendar: "lucky",
  nothing: "hope", // a search with no matches
  setup: "hope",
  lost: "dove", // page not found
} as const satisfies Record<string, MascotName>;
export type Place = keyof typeof CAST;
