import { createHash } from "node:crypto";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { answeredByGateway, answeredByHeader } from "@polen/shared";
import { deckFrameDocument, deckFrameHeaders, deckFramePath, deckFrameRuntime } from "@polen/shared/deck-frame";

export function slideFrameRoute(securityHeaders: () => OutgoingHttpHeaders) {
  const body = Buffer.from(deckFrameDocument());
  const frameHeaders = deckFrameHeaders(createHash("sha256").update(deckFrameRuntime).digest("base64"));
  return (request: IncomingMessage, response: ServerResponse, url: URL): boolean => {
    if (request.method !== "GET" || url.pathname !== deckFramePath) return false;
    response.writeHead(200, {
      ...securityHeaders(),
      ...frameHeaders,
      "content-length": body.length,
      [answeredByHeader]: answeredByGateway,
    });
    response.end(body);
    return true;
  };
}
