import {
  brandImages,
  brandMarkSvg,
  brandTabSvg,
  faviconPath,
  tabIconPath,
  webManifest,
  webManifestPath,
} from "./brand.ts";

export type BrandAsset = { path: string; type: string } & ({ text: string } | { file: URL });

export const brandImageFolder = new URL("../brand/", import.meta.url);

export function brandAssets(): BrandAsset[] {
  return [
    { path: faviconPath, type: "image/svg+xml", text: brandMarkSvg() },
    { path: tabIconPath, type: "image/svg+xml", text: brandTabSvg() },
    { path: webManifestPath, type: "application/manifest+json", text: JSON.stringify(webManifest()) },
    ...brandImages.map((image) => ({
      path: image.path,
      type: "image/png",
      file: new URL(image.file, brandImageFolder),
    })),
  ];
}
