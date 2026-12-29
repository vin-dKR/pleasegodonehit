// Writes the static brand files for the direction set in src/scripts/brand/index.ts.
// Run after changing it: npx tsx scripts/brand-assets.ts
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { BRAND, lineSvg, mascotSvg, stackSvg } from "../src/scripts/brand";

const out = new URL("../public/", import.meta.url);
mkdirSync(new URL("brand/", out), { recursive: true });
// Design tools do not understand CSS variables or currentColor.
const plain = (svg: string, ink = "#121417", hot = "#ffd93b") => svg
  .replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"').replace(' aria-hidden="true" focusable="false"', "")
  .replaceAll("var(--logo-hot, #ffd93b)", hot).replace(/var\(--[\w-]+, ?([^)]+)\)/g, "$1").replaceAll("currentColor", ink) + "\n";
const { mascot, lettering } = BRAND;
const files: Record<string, string> = {
  "favicon.svg": plain(mascotSvg(mascot, { tile: true, simple: true })),
  "brand/icon.svg": plain(mascotSvg(mascot, { tile: true })),
  "brand/mascot.svg": plain(mascotSvg(mascot)),
  "brand/name-on-dark.svg": plain(lineSvg(lettering), "#ffffff"),
  "brand/name-on-light.svg": plain(lineSvg(lettering), "#121417", "#f0ae00"),
  "brand/name-stacked-on-dark.svg": plain(stackSvg(lettering), "#ffffff"),
  "brand/name-stacked-on-light.svg": plain(stackSvg(lettering), "#121417", "#f0ae00"),
};
for (const [name, svg] of Object.entries(files)) writeFileSync(new URL(name, out), svg);

const browser = await chromium.launch(existsSync("/Applications/Google Chrome.app") ? { channel: "chrome" } : {});
const page = await browser.newPage({ viewport: { width: 180, height: 180 } });
// iOS rounds the corners itself, so the field fills the square.
await page.setContent(`<body style="margin:0;background:linear-gradient(#4a7dff,#1f56e4 50%,#0f37ae)"><div style="width:180px">${mascotSvg(mascot)}</div>`);
await page.screenshot({ path: new URL("apple-touch-icon.png", out).pathname });
await browser.close();
console.log("Wrote " + Object.keys(files).length + " SVG files and apple-touch-icon.png for " + mascot + " with " + lettering + " lettering.");
