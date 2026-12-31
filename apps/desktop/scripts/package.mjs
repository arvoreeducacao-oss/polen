import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "electron-builder";
import { brand } from "../../../packages/shared/src/brand.ts";
import { macBundleInfo } from "./mac-bundle.mjs";
import { macSigningOptions } from "./mac-signing.mjs";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(desktop, "package.json"));
const electronVersion = JSON.parse(readFileSync(require.resolve("electron/package.json"), "utf8")).version;

await build({
  publish: "never",
  config: {
    appId: "app.polen.desktop",
    productName: brand.name,
    executableName: brand.slug,
    artifactName: `${brand.slug}-\${os}-\${arch}.\${ext}`,
    electronVersion,
    protocols: [{ name: brand.name, schemes: [brand.slug] }],
    directories: {
      app: join(desktop, "stage"),
      output: join(desktop, "release"),
      buildResources: join(desktop, "build"),
    },
    files: ["**/*"],
    asar: true,
    asarUnpack: [
      "node_modules/libsql/**",
      "node_modules/@libsql/**",
      "node_modules/node-pty/**",
      "node_modules/playwright-core/**",
      "node_modules/@arvoretech/canopy/**",
      "node_modules/ws/**",
    ],
    mac: {
      category: "public.app-category.productivity",
      target: [{ target: "dmg" }, { target: "zip" }],
      icon: join(desktop, "build", "icon.icns"),
      ...macSigningOptions({
        platform: process.platform,
        env: process.env,
        entitlements: join(desktop, "build", "entitlements.mac.plist"),
      }),
      executableName: brand.name,
      extendInfo: macBundleInfo(brand.name),
    },
    dmg: {
      background: join(desktop, "build", "dmg-background.png"),
      window: { width: 540, height: 380 },
      iconSize: 128,
      contents: [
        { x: 140, y: 195, type: "file" },
        { x: 400, y: 195, type: "link", path: "/Applications" },
      ],
    },
    win: { target: [{ target: "nsis" }], icon: join(desktop, "build", "icon.ico") },
    linux: {
      target: [{ target: "AppImage" }, { target: "deb" }],
      category: "Utility",
      executableName: brand.slug,
      icon: join(desktop, "build", "icon.png"),
      maintainer: `${brand.name} contributors <noreply@github.com>`,
      desktop: { entry: { StartupWMClass: brand.name } },
    },
    nsis: { oneClick: true, perMachine: false },
  },
});
