import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { isDesktopReturnState } from "@polen/identity/device";
import { connectorSignInCallbackPath } from "@polen/shared";
import type { DesktopCalls } from "./desktop-calls.ts";

const returnedParameters = ["state", "code", "error"] as const;

export function createDesktopSignInReturn(options: {
  desktops: Pick<DesktopCalls, "returnPort">;
  securityHeaders: () => OutgoingHttpHeaders;
  refuse: (request: IncomingMessage, response: ServerResponse) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  return async (request, response, url) => {
    if (url.pathname !== connectorSignInCallbackPath || request.method !== "GET") return false;
    const state = url.searchParams.get("state");
    if (!state || !isDesktopReturnState(state)) return false;
    const port = await options.desktops.returnPort(state);
    if (port === null) {
      options.refuse(request, response);
      return true;
    }
    const target = new URL(connectorSignInCallbackPath, `http://127.0.0.1:${port}`);
    for (const name of returnedParameters) {
      const value = url.searchParams.get(name);
      if (value !== null) target.searchParams.set(name, value);
    }
    response.writeHead(303, {
      location: target.toString(),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      ...options.securityHeaders(),
    });
    response.end();
    return true;
  };
}
