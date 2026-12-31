import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { appGlyphSvg, appIconSvg, type AppIcon } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { nativeImage, type NativeImage } from "electron";
import { icoFile, icoSizes } from "./ico-file.ts";
import { paintSvg, pngAt } from "./svg-painter.ts";

const run = promisify(execFile);
const menuBarPoints = 16;

export const iconsetEntries = [
  { file: "icon_16x16.png", size: 16 },
  { file: "icon_16x16@2x.png", size: 32 },
  { file: "icon_32x32.png", size: 32 },
  { file: "icon_32x32@2x.png", size: 64 },
  { file: "icon_128x128.png", size: 128 },
  { file: "icon_128x128@2x.png", size: 256 },
  { file: "icon_256x256.png", size: 256 },
  { file: "icon_256x256@2x.png", size: 512 },
  { file: "icon_512x512.png", size: 512 },
  { file: "icon_512x512@2x.png", size: 1024 },
] as const;

export async function menuBarImage(icon: AppIcon): Promise<NativeImage> {
  const mac = process.platform === "darwin";
  const painted = await paintSvg(mac ? appGlyphSvg(icon.glyph, "#000000") : appIconSvg(icon, "tile"));
  const image = nativeImage.createEmpty();
  image.addRepresentation({ scaleFactor: 1, buffer: pngAt(painted, menuBarPoints) });
  image.addRepresentation({ scaleFactor: 2, buffer: pngAt(painted, menuBarPoints * 2) });
  image.setTemplateImage(mac);
  return image;
}

export async function writeMacIcon(icon: AppIcon, file: string): Promise<void> {
  const painted = await paintSvg(appIconSvg(icon, "mac"));
  const work = await mkdtemp(join(tmpdir(), `${brand.slug}-icon-`));
  try {
    const iconset = join(work, "icon.iconset");
    await mkdir(iconset);
    for (const entry of iconsetEntries) await writeFile(join(iconset, entry.file), pngAt(painted, entry.size));
    await run("/usr/bin/iconutil", ["-c", "icns", "-o", file, iconset], { timeout: 30_000 });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function writeWindowsIcon(icon: AppIcon, file: string): Promise<void> {
  const painted = await paintSvg(appIconSvg(icon, "tile"));
  await writeFile(file, icoFile(icoSizes.map((size) => ({ size, png: pngAt(painted, size) }))));
}

export async function writeLinuxIcon(icon: AppIcon, file: string): Promise<void> {
  const painted = await paintSvg(appIconSvg(icon, "tile"));
  await writeFile(file, pngAt(painted, 512));
}
