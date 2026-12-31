import { describe, expect, it } from "vitest";
import { brand, brandDrawings, brandHeadTags, brandImages, webManifest, webManifestPath } from "@polen/shared/brand";
import page from "../index.html?raw";
import worker from "../public/sw.js?raw";

type ManifestIcon = { src: string; sizes: string; type: string; purpose: string };
type Manifest = { name: string; start_url: string; scope: string; display: string; icons: ManifestIcon[] };

const brandFolder = "../../../packages/shared/brand/";
const pngFiles = import.meta.glob<string>("../../../packages/shared/brand/*.png", {
  query: "?inline",
  import: "default",
  eager: true,
});

const svgFiles = import.meta.glob<string>("../../../packages/shared/brand/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
});

function pngAt(path: string): string {
  const image = brandImages.find((candidate) => candidate.path === path);
  return pngFiles[`${brandFolder}${image?.file ?? ""}`] ?? "";
}

function pngSize(dataUrl: string): string {
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1] ?? ""), (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  expect(String.fromCharCode(...bytes.subarray(1, 4))).toBe("PNG");
  return `${view.getUint32(16)}x${view.getUint32(20)}`;
}

describe("installable web app", () => {
  const manifest = webManifest() as Manifest;

  it("opens standalone at the root", () => {
    expect(manifest).toMatchObject({ name: brand.name, start_url: "/", scope: "/", display: "standalone" });
  });

  it("has every icon an installed app needs, at its stated size", () => {
    const pngs = manifest.icons.filter((icon) => icon.type === "image/png");
    expect(pngs.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(pngs.some((icon) => icon.purpose === "maskable")).toBe(true);
    for (const icon of pngs) expect(pngSize(pngAt(icon.src))).toBe(icon.sizes);
    expect(pngSize(pngAt("/icons/apple-touch-icon.png"))).toBe("180x180");
  });

  it("ships the logo files the brand module draws, as they are drawn today", () => {
    const drawings = brandDrawings();
    expect(drawings.map((drawing) => drawing.file).sort()).toEqual(
      Object.keys(svgFiles)
        .map((path) => path.slice(brandFolder.length))
        .sort(),
    );
    for (const drawing of drawings) expect(svgFiles[`${brandFolder}${drawing.file}`]).toBe(`${drawing.svg}\n`);
  });

  it("links the manifest and the home screen icon, and ships a service worker", () => {
    expect(page).toContain("<!-- polen:brand -->");
    expect(brandHeadTags()).toContain(`rel="manifest" href="${webManifestPath}"`);
    expect(brandHeadTags()).toContain('rel="apple-touch-icon" href="/icons/apple-touch-icon.png"');
    expect(worker).toContain("notificationclick");
  });
});
