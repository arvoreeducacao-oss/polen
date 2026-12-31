import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { desktopDownloadUrl, desktopGatewayDownloadPrefix, desktopInstallers } from "@polen/shared";

export type InstallerLookup = { kind: "found"; location: string } | { kind: "missing" } | { kind: "failed" };

export type DesktopDownloadsDeps = {
  storedInstaller: ((file: string) => Promise<InstallerLookup>) | null;
  signedIn: (request: IncomingMessage) => Promise<boolean>;
  signInRedirect: (request: IncomingMessage, response: ServerResponse, next: string) => void;
  unavailable: (request: IncomingMessage, response: ServerResponse, status: number) => void;
  securityHeaders: () => OutgoingHttpHeaders;
  json: (response: ServerResponse, status: number, body: unknown) => void;
};

const installerFiles = new Set(desktopInstallers.map((installer) => installer.file));

function requestedFile(pathname: string): string | null {
  try {
    const file = decodeURIComponent(pathname.slice(desktopGatewayDownloadPrefix.length));
    return installerFiles.has(file) ? file : null;
  } catch {
    return null;
  }
}

export function httpsLocation(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function createDesktopDownloads(deps: DesktopDownloadsDeps) {
  return async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (!url.pathname.startsWith(desktopGatewayDownloadPrefix)) return false;
    if (request.method !== "GET" && request.method !== "HEAD") {
      deps.json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    const file = requestedFile(url.pathname);
    if (!file) {
      deps.json(response, 404, { error: "not_found" });
      return true;
    }
    if (!(await deps.signedIn(request))) {
      deps.signInRedirect(request, response, url.pathname);
      return true;
    }
    const lookup: InstallerLookup = deps.storedInstaller
      ? await deps.storedInstaller(file).catch((): InstallerLookup => ({ kind: "failed" }))
      : { kind: "found", location: desktopDownloadUrl(file) };
    if (lookup.kind !== "found") {
      deps.unavailable(request, response, lookup.kind === "missing" ? 404 : 502);
      return true;
    }
    response.writeHead(302, {
      ...deps.securityHeaders(),
      location: lookup.location,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    response.end();
    return true;
  };
}
