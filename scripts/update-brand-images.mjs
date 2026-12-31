import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cropPng, icnsEntries, icnsFile, icoFile, icoSizes } from "../apps/desktop/scripts/icon-files.mjs";
import { brandDrawings, brandIconSvg, brandImages, desktopIcons } from "../packages/shared/src/brand.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const imageFolder = join(root, "packages", "shared", "brand");
const desktopFolder = join(root, "apps", "desktop", "build");
const canvasSize = 1400;

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary.");
  return found;
}

function draw(chrome, work, look, size) {
  const name = `${look}-${size}`;
  const page = join(work, `${name}.html`);
  const shot = join(work, `${name}.png`);
  writeFileSync(
    page,
    `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{position:absolute;top:0;left:0;display:block}</style></head><body>${brandIconSvg(look, size)}</body></html>`,
  );
  const result = spawnSync(
    chrome,
    [
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--default-background-color=00000000",
      `--window-size=${canvasSize},${canvasSize}`,
      `--screenshot=${shot}`,
      `file://${page}`,
    ],
    { stdio: "pipe" },
  );
  if (result.status !== 0 || !existsSync(shot)) throw new Error(`Chrome could not draw the ${look} icon at ${size}.`);
  return cropPng(readFileSync(shot), size);
}

const chrome = chromePath();
const work = mkdtempSync(join(tmpdir(), "brand-"));
try {
  mkdirSync(imageFolder, { recursive: true });
  for (const image of brandImages)
    writeFileSync(join(imageFolder, image.file), draw(chrome, work, image.look, image.size));
  for (const drawing of brandDrawings()) writeFileSync(join(imageFolder, drawing.file), `${drawing.svg}\n`);
  const { png, icns, ico } = desktopIcons;
  writeFileSync(join(desktopFolder, png.file), draw(chrome, work, png.look, png.size));
  writeFileSync(
    join(desktopFolder, icns.file),
    icnsFile(icnsEntries.map(({ type, size }) => ({ type, png: draw(chrome, work, icns.look, size) }))),
  );
  writeFileSync(
    join(desktopFolder, ico.file),
    icoFile(icoSizes.map((size) => ({ size, png: draw(chrome, work, ico.look, size) }))),
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(
  `Drew ${brandImages.length} web icons, ${brandDrawings().length} logo files and the desktop icons for macOS, Windows and Linux.`,
);
