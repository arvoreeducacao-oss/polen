import { describe, expect, it } from "vitest";
import { brandAssets } from "./brand-files.ts";
import {
  brand,
  brandHeadTags,
  brandIconSvg,
  brandImages,
  brandLockupSvg,
  brandMarkShapes,
  brandMarkSvg,
  brandTabSvg,
  desktopIcons,
  rastroGrain,
  rastroStroke,
  rastroTrail,
  sealMaskableScale,
  tabIconPath,
  webManifest,
  webManifestPath,
} from "./brand.ts";

type Circle = { cx: number; cy: number; r: number };

function circles(svg: string): Circle[] {
  return [...svg.matchAll(/cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)].map(([, cx, cy, r]) => ({
    cx: Number(cx),
    cy: Number(cy),
    r: Number(r),
  }));
}

type ManifestIcon = { src: string; sizes: string; type: string; purpose: string };

describe("brand", () => {
  it("installs as an app with its name, colors and icons of every size", () => {
    const manifest = webManifest();
    expect(manifest).toMatchObject({
      name: brand.name,
      short_name: brand.shortName,
      display: "standalone",
      background_color: brand.darkBackground,
      theme_color: brand.darkBackground,
    });
    const icons = manifest.icons as ManifestIcon[];
    expect(icons.filter((icon) => icon.purpose === "any").map((icon) => icon.sizes)).toEqual([
      "192x192",
      "512x512",
      "any",
    ]);
    expect(icons.filter((icon) => icon.purpose === "maskable").map((icon) => icon.sizes)).toEqual([
      "192x192",
      "512x512",
    ]);
  });

  it("lists a file for every icon the manifest names", () => {
    const assets = new Map(brandAssets().map((asset) => [asset.path, asset]));
    for (const icon of webManifest().icons as ManifestIcon[]) {
      expect(assets.get(icon.src)?.type).toBe(icon.type);
    }
    for (const image of brandImages) {
      expect(assets.get(image.path)).toMatchObject({ type: "image/png", file: expect.any(URL) });
    }
    expect(assets.get(webManifestPath)?.type).toBe("application/manifest+json");
  });

  it("keeps the maskable Rastro inside the safe circle", () => {
    const offset = (100 * (1 - sealMaskableScale)) / 2;
    const place = (value: number) => offset + value * sealMaskableScale;
    const coordinates = [...rastroTrail.matchAll(/-?[\d.]+/g)].map(([value]) => Number(value));
    for (let index = 0; index + 1 < coordinates.length; index += 2) {
      const x = place(coordinates[index] ?? 0);
      const y = place(coordinates[index + 1] ?? 0);
      expect(Math.hypot(x - 50, y - 50) + (rastroStroke / 2) * sealMaskableScale).toBeLessThanOrEqual(40);
    }
    const grainReach =
      Math.hypot(place(rastroGrain.cx) - 50, place(rastroGrain.cy) - 50) + rastroGrain.r * sealMaskableScale;
    expect(grainReach).toBeLessThanOrEqual(40);
  });

  it("draws the flower as six petals around an open center with a dot", () => {
    const [dot, ...petals] = circles(brandMarkShapes("ink")).reverse();
    expect(petals).toHaveLength(6);
    expect(dot).toMatchObject({ cx: 50, cy: 50 });
    const rings = petals.map((petal) => Math.hypot(petal.cx - 50, petal.cy - 50));
    for (const ring of rings) expect(ring).toBeCloseTo(rings[0] ?? 0, 1);
    const petalRadius = petals[0]?.r ?? 0;
    expect((rings[0] ?? 0) - petalRadius).toBeGreaterThan((dot?.r ?? 0) * 1.5);
  });

  it("draws the desktop app icons as the Rastro seal, inside the macOS icon grid", () => {
    expect(brandMarkSvg()).toContain(brand.accent);
    expect(Object.values(desktopIcons).map((icon) => icon.look)).toEqual(["seal", "sealMac", "seal"]);
    expect(brandIconSvg("seal", 1024)).toContain(`fill="${brand.seal}"`);
    expect(brandIconSvg("sealMac", 1024)).toContain("scale(0.8047)");
    expect(brandIconSvg("sealMac", 1024)).toContain(rastroTrail);
  });

  it("draws the browser tab icon as the loose Rastro, in the ink of each color scheme", () => {
    const icon = brandTabSvg();
    expect(icon).not.toContain("<rect");
    expect(icon).toContain(rastroTrail);
    expect(icon).toContain(`path{stroke:${brand.seal}}`);
    expect(icon).toContain(`@media (prefers-color-scheme:dark){path{stroke:${brand.sealInk}}}`);
    expect(brandHeadTags()).toContain(`<link rel="icon" href="${tabIconPath}" type="image/svg+xml" />`);
    expect(brandAssets().find((asset) => asset.path === tabIconPath)).toMatchObject({ text: icon });
  });

  it("writes the lockups with the symbol and the wordmark in each theme's colors", () => {
    const light = brandLockupSvg("light");
    const dark = brandLockupSvg("dark");
    expect(light).toContain(`fill="${brand.symbolLight}"`);
    expect(light).toContain(`fill="${brand.wordmarkLight}"`);
    expect(dark).toContain(`fill="${brand.symbolDark}"`);
    expect(dark).toContain(`fill="${brand.wordmarkDark}"`);
    expect(light.match(/<path /g)).toHaveLength(1);
  });

  it("gives the page its title, icons and the phone app tags", () => {
    const tags = brandHeadTags();
    for (const expected of [
      `<title>${brand.name}</title>`,
      'rel="manifest"',
      'rel="apple-touch-icon"',
      'type="image/svg+xml"',
      'type="image/png"',
      `name="apple-mobile-web-app-title" content="${brand.shortName}"`,
      'name="apple-mobile-web-app-capable" content="yes"',
      'name="apple-mobile-web-app-status-bar-style"',
      `data-theme="dark" media="(prefers-color-scheme: dark)" content="${brand.darkBackground}"`,
    ]) {
      expect(tags).toContain(expected);
    }
  });
});
