import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type ComputerChange,
  computerChangePath,
  computerUpdatePath,
  type ComputerVersion,
  computerVersionPath,
  hasRequestMarker,
} from "@polen/shared";
import type { Computers } from "./computers.ts";

type CurrentSession = { computer: string };

const paths = new Set([computerVersionPath, computerUpdatePath, computerChangePath]);
const upToDate: ComputerVersion = { outdated: false, inPlace: false };

export function createComputerVersionRoute(options: {
  publicOrigin: string;
  computers: Pick<Computers, "version" | "changing" | "update">;
  sessionOf: (request: IncomingMessage) => Promise<CurrentSession | null>;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json, computers } = options;
  const fromBrowser = (request: IncomingMessage) =>
    request.headers.origin === options.publicOrigin && hasRequestMarker((name) => request.headers[name]);

  return async (request, response, url) => {
    if (!paths.has(url.pathname)) return false;
    const current = await options.sessionOf(request);
    if (!current) {
      json(response, 401, { error: "signed_out" });
      return true;
    }
    if (url.pathname === computerVersionPath && request.method === "GET") {
      const body = (await computers.version?.(current.computer).catch(() => null)) ?? upToDate;
      json(response, 200, body);
      return true;
    }
    if (url.pathname === computerChangePath && request.method === "GET") {
      const changing = (await computers.changing?.(current.computer).catch(() => false)) ?? false;
      const body: ComputerChange = { changing };
      json(response, 200, body);
      return true;
    }
    if (url.pathname === computerUpdatePath && request.method === "POST") {
      if (!fromBrowser(request)) {
        json(response, 403, { error: "forbidden" });
        return true;
      }
      const updating = computers.update ? await computers.update(current.computer).catch(() => false) : false;
      json(response, 200, { updating });
      return true;
    }
    json(response, 405, { error: "method_not_allowed" });
    return true;
  };
}
