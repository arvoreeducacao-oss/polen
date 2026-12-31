import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { appContentSecurityPolicy, appFileTypes } from "@polen/shared/app-security";

const enginePrefixes = ["/api/", "/screens-viewer", "/mcp", "/relay/", "/executor-mcp/", "/window/"];

export type AppShell = (
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  navigation: boolean,
) => Promise<boolean>;

export function appShell(webDir: string | null, securityHeaders: () => OutgoingHttpHeaders): AppShell {
  if (!webDir) return async () => false;
  const root = normalize(webDir);
  const index = join(root, "index.html");

  const fileFor = async (pathname: string): Promise<string | null> => {
    let requested: string;
    try {
      requested = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    const candidate = normalize(join(root, requested));
    if (!candidate.startsWith(root + sep) || candidate === index) return null;
    const info = await stat(candidate).catch(() => null);
    return info?.isFile() ? candidate : null;
  };

  const send = async (request: IncomingMessage, response: ServerResponse, path: string): Promise<boolean> => {
    const body = await readFile(path).catch(() => null);
    if (!body) return false;
    const extension = extname(path);
    const html = extension === ".html";
    response.writeHead(200, {
      ...securityHeaders(),
      "content-type": appFileTypes[extension] ?? "application/octet-stream",
      "content-length": body.length,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": html
        ? "no-store"
        : path.includes(`${sep}assets${sep}`)
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      ...(html ? { "content-security-policy": appContentSecurityPolicy } : {}),
    });
    response.end(request.method === "HEAD" ? undefined : body);
    return true;
  };

  return async (request, response, url, navigation) => {
    if (request.method !== "GET" && request.method !== "HEAD") return false;
    if (enginePrefixes.some((prefix) => url.pathname.startsWith(prefix))) return false;
    const file = await fileFor(url.pathname);
    if (file) return send(request, response, file);
    if (!navigation) return false;
    return send(request, response, index);
  };
}
