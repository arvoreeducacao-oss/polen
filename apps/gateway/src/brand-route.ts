import { readFileSync } from "node:fs";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { brandAssets } from "@polen/shared/brand-files";

type ServedAsset = { type: string; body: Buffer };

const brandCacheSeconds = 3600;

export const gatewayFontPath = "/fonts/figtree.woff2";

const gatewayFontFile = fileURLToPath(
  import.meta.resolve("@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2"),
);

export function brandRoute(securityHeaders: () => OutgoingHttpHeaders) {
  const assets = new Map<string, ServedAsset>([
    ...brandAssets().map((asset): [string, ServedAsset] => [
      asset.path,
      { type: asset.type, body: "text" in asset ? Buffer.from(asset.text) : readFileSync(asset.file) },
    ]),
    [gatewayFontPath, { type: "font/woff2", body: readFileSync(gatewayFontFile) }],
  ]);
  return (request: IncomingMessage, response: ServerResponse, url: URL): boolean => {
    if (request.method !== "GET" && request.method !== "HEAD") return false;
    const asset = assets.get(url.pathname);
    if (!asset) return false;
    response.writeHead(200, {
      ...securityHeaders(),
      "content-type": asset.type,
      "content-length": asset.body.length,
      "cache-control": `public, max-age=${brandCacheSeconds}`,
      "x-content-type-options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : asset.body);
    return true;
  };
}
