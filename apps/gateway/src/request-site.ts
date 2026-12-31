import type { IncomingMessage } from "node:http";

export function fromAnotherSite(request: IncomingMessage, publicOrigin: string): boolean {
  const site = request.headers["sec-fetch-site"];
  if (site) return site !== "same-origin" && site !== "none";
  const { origin } = request.headers;
  return Boolean(origin) && origin !== publicOrigin;
}
