import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { brandHeadTags } from "@polen/shared/brand";
import { brandAssets } from "@polen/shared/brand-files";

const engine = process.env.POLEN_ENGINE_URL ?? "http://127.0.0.1:4310";
const port = Number(process.env.POLEN_WEB_PORT ?? "5173");
if (process.env.NODE_ENV !== "test") process.env.VITE_POLEN_BUILD ??= Date.now().toString(36);

const excalidrawFontsUrl = "/assets/excalidraw/fonts/";
const skippedExcalidrawFonts = new Set(["Xiaolai"]);

function excalidrawFonts(): Plugin {
  const root = join(dirname(createRequire(import.meta.url).resolve("@excalidraw/excalidraw")), "fonts");
  const families = readdirSync(root).filter((family) => !skippedExcalidrawFonts.has(family));
  const fontFile = (family: string, file: string): string | null => {
    if (!families.includes(family) || !/^[\w.-]+\.woff2$/.test(file)) return null;
    const path = join(root, family, file);
    try {
      return statSync(path).isFile() ? path : null;
    } catch {
      return null;
    }
  };
  return {
    name: "polen-excalidraw-fonts",
    configureServer(server) {
      server.middlewares.use(excalidrawFontsUrl, (request, response, next) => {
        const [family = "", file = ""] = decodeURIComponent((request.url ?? "").split("?")[0] ?? "")
          .replace(/^\/+/, "")
          .split("/");
        const path = fontFile(family, file);
        if (!path) {
          next();
          return;
        }
        response.setHeader("content-type", "font/woff2");
        createReadStream(path).pipe(response);
      });
    },
    generateBundle() {
      for (const family of families) {
        for (const file of readdirSync(join(root, family))) {
          const path = fontFile(family, file);
          if (!path) continue;
          this.emitFile({
            type: "asset",
            fileName: `${excalidrawFontsUrl.slice(1)}${family}/${file}`,
            source: readFileSync(path),
          });
        }
      }
    },
  };
}

const brandHeadMarker = "<!-- polen:brand -->";

function polenBrand(): Plugin {
  const assets = new Map(
    brandAssets().map((asset) => [
      asset.path,
      { type: asset.type, body: "text" in asset ? Buffer.from(asset.text) : readFileSync(asset.file) },
    ]),
  );
  return {
    name: "polen-brand",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const asset = assets.get((request.url ?? "").split("?")[0] ?? "");
        if (!asset || (request.method !== "GET" && request.method !== "HEAD")) {
          next();
          return;
        }
        response.setHeader("content-type", asset.type);
        response.end(request.method === "HEAD" ? undefined : asset.body);
      });
    },
    transformIndexHtml(html) {
      if (!html.includes(brandHeadMarker)) throw new Error(`index.html needs ${brandHeadMarker}`);
      return html.replace(brandHeadMarker, brandHeadTags());
    },
    generateBundle() {
      for (const [path, asset] of assets) {
        this.emitFile({ type: "asset", fileName: path.slice(1), source: asset.body });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), excalidrawFonts(), polenBrand()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    proxy: {
      "/api": { target: engine, changeOrigin: true, ws: true },
      "/auth": { target: engine, changeOrigin: true },
      "/screens-viewer/": { target: engine, changeOrigin: true },
    },
  },
  worker: {
    format: "es",
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
});
