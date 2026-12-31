import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { Context } from "hono";
import { agentVoiceSocketOrigin, appContentSecurityPolicy, appFileTypes } from "@polen/shared/app-security";

export { appContentSecurityPolicy };

export const bundledPythonFolder = "pyodide";

export const screensViewerSecurityPolicy = appContentSecurityPolicy
  .replace("frame-ancestors 'none'", "frame-ancestors 'self'")
  .replace(` ${agentVoiceSocketOrigin}`, "");

export function staticHandler(root: string) {
  const resolvedRoot = normalize(root);
  return async (c: Context) => {
    const requested = decodeURIComponent(new URL(c.req.url).pathname);
    const candidate = normalize(join(resolvedRoot, requested));
    const inside = candidate === resolvedRoot || candidate.startsWith(resolvedRoot + sep);
    const python = inside && candidate.startsWith(join(resolvedRoot, bundledPythonFolder) + sep);
    let path = inside ? candidate : join(resolvedRoot, "index.html");
    let info = await stat(path).catch(() => null);
    if (python && (!info || info.isDirectory())) return c.text("Not found", 404);
    if (!info || info.isDirectory()) {
      path = join(resolvedRoot, "index.html");
      info = await stat(path).catch(() => null);
      if (!info) return c.text("The interface is not built yet.", 404);
    }
    const extension = extname(path);
    const isHtml = extension === ".html";
    return new Response(new Uint8Array(await readFile(path)), {
      headers: {
        "content-type": appFileTypes[extension] ?? "application/octet-stream",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": isHtml
          ? "no-store"
          : path.includes(`${sep}assets${sep}`)
            ? "public, max-age=31536000, immutable"
            : "no-cache",
        ...(isHtml ? { "content-security-policy": appContentSecurityPolicy } : {}),
        ...(python ? { "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" } : {}),
      },
    });
  };
}
