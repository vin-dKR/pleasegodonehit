// Writes the static brand files: the browser tab and home screen icons, the logo
// and the whole crew. Run after changing a drawing: npx tsx scripts/brand-assets.ts
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { CAST, lineSvg, MASCOTS, mascotSvg, stackSvg, type MascotName } from "../src/scripts/brand";
import { crewSvg } from "../src/scripts/brand/cast";

const out = new URL("../public/", import.meta.url);
mkdirSync(new URL("brand/", out), { recursive: true });
// Design tools do not understand CSS variables or currentColor.
const plain = (svg: string, ink = "#121417") => svg
  .replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"').replace(' aria-hidden="true" focusable="false"', "")
  .replace(/var\(--[\w-]+, ?([^)]+)\)/g, "$1").replaceAll("currentColor", ink) + "\n";
const files: Record<string, string> = {
  "favicon.svg": plain(mascotSvg(CAST.icon, { tile: true, simple: true })),
  "brand/logo.svg": plain(mascotSvg(CAST.logo, { tile: true })),
  "brand/icon.svg": plain(mascotSvg(CAST.icon, { tile: true })),
  "brand/name-on-dark.svg": plain(lineSvg(), "#ffffff"),
  "brand/name-on-light.svg": plain(lineSvg()),
  "brand/name-stacked-on-dark.svg": plain(stackSvg(), "#ffffff"),
  "brand/name-stacked-on-light.svg": plain(stackSvg()),
};
// Room for ears and tails that reach past the 100 unit stage.
for (const name of Object.keys(MASCOTS) as MascotName[]) files[`brand/crew-${name}.svg`] = plain(crewSvg(name)).replace('viewBox="0 0 100 100"', 'viewBox="-15 -15 130 120"');
for (const [name, svg] of Object.entries(files)) writeFileSync(new URL(name, out), svg);

const browser = await chromium.launch(existsSync("/Applications/Google Chrome.app") ? { channel: "chrome" } : {});
const page = await browser.newPage({ viewport: { width: 180, height: 180 } });
// iOS rounds the corners itself, so the field fills the square.
await page.setContent(`<body style="margin:0;background:linear-gradient(#4a7dff,#1f56e4 50%,#0f37ae)"><div style="width:180px">${mascotSvg(CAST.icon, { simple: true })}</div>`);
await page.screenshot({ path: new URL("apple-touch-icon.png", out).pathname });
await browser.close();
console.log("Wrote " + Object.keys(files).length + " SVG files and apple-touch-icon.png.");
